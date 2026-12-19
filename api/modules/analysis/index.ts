import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import type { Scope } from "../../../shared/schemas/consent.schema";
import { normalizeScopes } from "../../../shared/schemas/consent.schema";
import type {
	ClaimedJob,
	Job,
	JobDetail,
	JobStatus,
	Language,
	StageStatus,
} from "../../../shared/schemas/job.schema";
import {
	type StageResult,
	stageResultSchema,
} from "../../../shared/schemas/stage-result.schema";
import { planStages, type StageName } from "../../../shared/schemas/stages";
import type { AppEnv } from "../../app/env";
import { HttpError } from "../../app/http-error";
import type { AppDatabase, AppDatabaseClient } from "../../db";
import {
	analysisJobs,
	artifacts,
	consents,
	jobStages,
	videos,
} from "../../db/schema";
import { sliceFile } from "../../lib/files";
import { requireOwnedJob, requireOwnedVideo } from "../../lib/ownership";
import { createStorage } from "../../lib/storage";
import type { ConsentService } from "../consent/types";
import { resolveArtifactFile } from "./artifact-files";
import { createJobHub } from "./hub";
import {
	type CloseMode,
	closedStage,
	type JobRow,
	type StageRow,
	toJob,
	toJobDetail,
} from "./mappers";
import { type JobEvent, nextJobStatus } from "./transitions";
import type { AnalysisService } from "./types";

export type AnalysisServiceDeps = {
	db: AppDatabaseClient;
	env: AppEnv;
	consent: ConsentService;
};

export type AnalysisServiceOptions = {
	/** 現在時刻。貸し出し期限の試験で時計を進めるために差し替える。 */
	now?: () => Date;
	newId?: () => string;
};

/** 貸し出し期限（取得と生存通知のたびに「現在 + 60 秒」）。 */
export const LEASE_MS = 60_000;

type Reader = Pick<AppDatabase, "select">;
type Writer = Pick<AppDatabase, "select" | "insert" | "update" | "delete">;

const loadJob = (reader: Reader, jobId: string): JobRow => {
	const row = reader
		.select()
		.from(analysisJobs)
		.where(eq(analysisJobs.id, jobId))
		.get();
	if (!row) throw new HttpError(404, "Not found");
	return row;
};

const loadStages = (reader: Reader, jobId: string): StageRow[] =>
	reader
		.select()
		.from(jobStages)
		.where(eq(jobStages.jobId, jobId))
		.orderBy(asc(jobStages.position))
		.all();

const detailOf = (reader: Reader, jobId: string): JobDetail =>
	toJobDetail(loadJob(reader, jobId), loadStages(reader, jobId));

/** 内部 API の呼び出し元の確認。担当の workerId で、状態遷移が許される場合だけ通す。 */
function authorize(job: JobRow, workerId: string, event: JobEvent) {
	const next =
		job.workerId === workerId
			? nextJobStatus(job.status as JobStatus, event)
			: null;
	if (next === null) throw new HttpError(409, "not_owner");
	return next;
}

/** 実行されなかった・途中で止まった段階を閉じる。 */
function closeOpenStages(tx: Writer, jobId: string, mode: CloseMode, at: Date) {
	for (const row of loadStages(tx, jobId)) {
		if (row.status !== "pending" && row.status !== "running") continue;
		const closed = closedStage(
			mode,
			row.stage as StageName,
			row.status as StageStatus,
			row.startedAt,
			at,
		);
		tx.update(jobStages)
			.set({
				status: closed.status,
				result: closed.result,
				startedAt: row.startedAt,
				finishedAt: at,
			})
			.where(and(eq(jobStages.jobId, jobId), eq(jobStages.stage, row.stage)))
			.run();
	}
}

/** 終了状態にして、貸し出しを外す。 */
function finishJob(
	tx: Writer,
	jobId: string,
	status: JobStatus,
	error: string | null,
	closeMode: CloseMode,
	at: Date,
) {
	tx.update(analysisJobs)
		.set({ status, error, finishedAt: at, leaseExpiresAt: null })
		.where(eq(analysisJobs.id, jobId))
		.run();
	closeOpenStages(tx, jobId, closeMode, at);
}

/** 期限が切れた running のジョブを failed（worker_lost）にする。変わったジョブの ID を返す。 */
function expireLeases(tx: Writer, at: Date): string[] {
	const expired = tx
		.select({ id: analysisJobs.id })
		.from(analysisJobs)
		.where(
			and(
				eq(analysisJobs.status, "running"),
				lt(analysisJobs.leaseExpiresAt, at),
			),
		)
		.all();
	for (const { id } of expired) {
		finishJob(tx, id, "failed", "worker_lost", "worker_lost", at);
	}
	return expired.map(({ id }) => id);
}

function resolveScopes(granted: Scope[], requested: Scope[] | undefined) {
	if (requested === undefined) return normalizeScopes(granted);
	if (requested.length === 0) throw new HttpError(422, "scopes_required");
	if (requested.some((scope) => !granted.includes(scope))) {
		throw new HttpError(422, "scope_not_consented");
	}
	return normalizeScopes(requested);
}

export function createAnalysisService(
	deps: AnalysisServiceDeps,
	options: AnalysisServiceOptions = {},
): AnalysisService {
	const { db: client, env, consent } = deps;
	const now = options.now ?? (() => new Date());
	const newId = options.newId ?? randomUUID;
	const storage = createStorage(env.dataDir);
	const hub = createJobHub();

	/** 書き換えたジョブの最新の状態を購読者に渡す（購読者がいなければ読まない）。 */
	async function notify(jobIds: string[]): Promise<void> {
		for (const jobId of new Set(jobIds)) {
			if (hub.has(jobId)) hub.publish(jobId, detailOf(client.read, jobId));
		}
	}

	/** 書き込みの中で期限切れを片付けてから処理し、片付けたジョブにも通知する。 */
	async function writeWithSweep<T>(
		operation: (tx: Writer, at: Date) => { value: T; touched: string[] },
	): Promise<T> {
		const at = now();
		const outcome = await client.write.execute((db) =>
			db.transaction((tx) => {
				const swept = expireLeases(tx, at);
				const result = operation(tx, at);
				return { value: result.value, touched: [...swept, ...result.touched] };
			}),
		);
		await notify(outcome.touched);
		return outcome.value;
	}

	async function sweep(): Promise<void> {
		await writeWithSweep(() => ({ value: undefined, touched: [] }));
	}

	return {
		async create(ownerId, videoId, input) {
			await requireOwnedVideo(client, ownerId, videoId);
			const granted = await consent.get(ownerId, videoId);
			if (!granted) throw new HttpError(409, "no_consent");
			if (granted.method === "written" && !granted.hasEvidence) {
				throw new HttpError(409, "evidence_required");
			}
			const scopes = resolveScopes(granted.scopes, input.scopes);
			const hasSpeech = scopes.includes("speech");
			if (hasSpeech && !input.singleSpeakerConfirmed) {
				throw new HttpError(422, "single_speaker_confirmation_required");
			}
			// 同意項目と段階の対応は planStages だけが持つ。
			const stages = planStages(scopes);
			if (stages.length === 0) throw new HttpError(422, "no_analysis_scope");
			const jobId = newId();
			const language: Language = input.language ?? "auto";
			await writeWithSweep((tx, at) => {
				const active = tx
					.select({ id: analysisJobs.id })
					.from(analysisJobs)
					.where(
						and(
							eq(analysisJobs.videoId, videoId),
							inArray(analysisJobs.status, ["queued", "running"]),
						),
					)
					.get();
				if (active) throw new HttpError(409, "job_active");
				tx.insert(analysisJobs)
					.values({
						id: jobId,
						videoId,
						ownerId,
						consentId: granted.id,
						singleSpeakerConfirmedAt: hasSpeech ? at : null,
						scopes,
						language,
						status: "queued",
						cancelRequested: false,
						createdAt: at,
					})
					.run();
				tx.insert(jobStages)
					.values(
						stages.map((stage, position) => ({
							jobId,
							stage,
							position,
							status: "pending",
							progress: 0,
						})),
					)
					.run();
				return { value: undefined, touched: [] };
			});
			return detailOf(client.read, jobId);
		},

		async listForVideo(ownerId, videoId): Promise<Job[]> {
			await requireOwnedVideo(client, ownerId, videoId);
			const rows = await client.read
				.select()
				.from(analysisJobs)
				.where(eq(analysisJobs.videoId, videoId))
				.orderBy(desc(analysisJobs.createdAt), desc(analysisJobs.id));
			return rows.map(toJob);
		},

		async get(ownerId, jobId) {
			await requireOwnedJob(client, ownerId, jobId);
			await sweep();
			return detailOf(client.read, jobId);
		},

		async cancel(ownerId, jobId) {
			await requireOwnedJob(client, ownerId, jobId);
			await writeWithSweep((tx, at) => {
				const job = loadJob(tx, jobId);
				const next = nextJobStatus(job.status as JobStatus, "request_cancel");
				if (next === null) throw new HttpError(409, "already_finished");
				if (next === "canceled") {
					tx.update(analysisJobs)
						.set({ status: next, finishedAt: at })
						.where(eq(analysisJobs.id, jobId))
						.run();
				} else {
					tx.update(analysisJobs)
						.set({ cancelRequested: true })
						.where(eq(analysisJobs.id, jobId))
						.run();
				}
				return { value: undefined, touched: [jobId] };
			});
			return detailOf(client.read, jobId);
		},

		async results(ownerId, jobId): Promise<StageResult[]> {
			await requireOwnedJob(client, ownerId, jobId);
			return loadStages(client.read, jobId).flatMap((row) =>
				row.result ? [row.result] : [],
			);
		},

		async openArtifact(ownerId, jobId, stage, relativePath, range) {
			const job = await requireOwnedJob(client, ownerId, jobId);
			const registered = await client.read
				.select()
				.from(artifacts)
				.where(
					and(
						eq(artifacts.jobId, jobId),
						eq(artifacts.stage, stage),
						eq(artifacts.path, relativePath),
					),
				)
				.limit(1);
			const artifact = registered[0];
			if (!artifact) throw new HttpError(404, "Not found");
			const file = await resolveArtifactFile(
				storage.stageDir(job.videoId, jobId, stage),
				artifact.path,
			);
			if (!file) throw new HttpError(404, "Not found");
			return sliceFile(file.path, file.size, artifact.mediaType, range);
		},

		async subscribe(ownerId, jobId, listener) {
			await requireOwnedJob(client, ownerId, jobId);
			await sweep();
			const unsubscribe = hub.subscribe(jobId, listener);
			try {
				listener(detailOf(client.read, jobId));
			} catch (error) {
				unsubscribe();
				throw error;
			}
			return unsubscribe;
		},

		async claim(workerId): Promise<ClaimedJob | null> {
			return writeWithSweep((tx, at) => {
				const touched: string[] = [];
				for (;;) {
					const candidate = tx
						.select()
						.from(analysisJobs)
						.where(eq(analysisJobs.status, "queued"))
						.orderBy(asc(analysisJobs.createdAt), asc(analysisJobs.id))
						.limit(1)
						.get();
					if (!candidate) return { value: null, touched };
					touched.push(candidate.id);
					const source = tx
						.select({ subjectHint: consents.subjectHint, ext: videos.ext })
						.from(consents)
						.innerJoin(videos, eq(videos.id, consents.videoId))
						.where(
							and(
								eq(consents.id, candidate.consentId),
								eq(consents.videoId, candidate.videoId),
							),
						)
						.get();
					const needsConfirmation =
						candidate.scopes.includes("speech") &&
						candidate.singleSpeakerConfirmedAt === null;
					if (!source || needsConfirmation) {
						const status = nextJobStatus("queued", "reject_before_claim");
						if (status === null) throw new Error("Cannot reject a queued job");
						finishJob(
							tx,
							candidate.id,
							status,
							source
								? "single_speaker_confirmation_required"
								: "consent_missing",
							"dependency_failed",
							at,
						);
						continue;
					}
					tx.update(analysisJobs)
						.set({
							status: "running",
							workerId,
							startedAt: at,
							leaseExpiresAt: new Date(at.getTime() + LEASE_MS),
						})
						.where(eq(analysisJobs.id, candidate.id))
						.run();
					return {
						value: {
							id: candidate.id,
							videoId: candidate.videoId,
							videoPath: storage.sourcePath(candidate.videoId, source.ext),
							jobDir: storage.jobDir(candidate.videoId, candidate.id),
							dataDir: storage.dataDir,
							modelsDir: storage.modelsDir,
							scopes: candidate.scopes,
							stages: loadStages(tx, candidate.id).map(
								(row) => row.stage as StageName,
							),
							subjectHint: source.subjectHint,
							language: candidate.language as Language,
						},
						touched,
					};
				}
			});
		},

		async heartbeat(jobId, workerId, input) {
			const at = now();
			const cancelRequested = await client.write.execute((db) =>
				db.transaction((tx) => {
					const job = loadJob(tx, jobId);
					authorize(job, workerId, "heartbeat");
					tx.update(analysisJobs)
						.set({ leaseExpiresAt: new Date(at.getTime() + LEASE_MS) })
						.where(eq(analysisJobs.id, jobId))
						.run();
					if (input.stage !== undefined) {
						const row = loadStages(tx, jobId).find(
							(candidate) => candidate.stage === input.stage,
						);
						if (!row) throw new HttpError(422, "stage_not_planned");
						if (row.status === "pending" || row.status === "running") {
							tx.update(jobStages)
								.set({
									status: "running",
									startedAt: row.startedAt ?? at,
									progress: input.progress ?? row.progress,
									note:
										input.note ?? (row.status === "pending" ? null : row.note),
								})
								.where(
									and(
										eq(jobStages.jobId, jobId),
										eq(jobStages.stage, row.stage),
									),
								)
								.run();
						}
					}
					return job.cancelRequested;
				}),
			);
			await notify([jobId]);
			return { cancelRequested };
		},

		async submitStageResult(jobId, workerId, stage, result) {
			const before = loadJob(client.read, jobId);
			authorize(before, workerId, "heartbeat");
			const parsed = stageResultSchema.safeParse(result);
			if (!parsed.success) throw new HttpError(422, "invalid_result");
			if (parsed.data.stage !== stage) {
				throw new HttpError(422, "stage_mismatch");
			}
			if (!loadStages(client.read, jobId).some((row) => row.stage === stage)) {
				throw new HttpError(422, "stage_not_planned");
			}
			const stageDir = storage.stageDir(before.videoId, jobId, stage);
			const files: { size: number }[] = [];
			for (const artifact of parsed.data.artifacts) {
				const file = await resolveArtifactFile(stageDir, artifact.path);
				if (!file) throw new HttpError(422, "artifact_missing");
				files.push(file);
			}
			const at = now();
			await client.write.execute((db) =>
				db.transaction((tx) => {
					authorize(loadJob(tx, jobId), workerId, "heartbeat");
					tx.update(jobStages)
						.set({
							status: parsed.data.status,
							progress: 1,
							result: parsed.data,
							startedAt: sql`coalesce(${jobStages.startedAt}, ${at.getTime()})`,
							finishedAt: at,
						})
						.where(and(eq(jobStages.jobId, jobId), eq(jobStages.stage, stage)))
						.run();
					// 再送されても重複しないよう、この段階の成果物は入れ直す。
					tx.delete(artifacts)
						.where(and(eq(artifacts.jobId, jobId), eq(artifacts.stage, stage)))
						.run();
					if (parsed.data.artifacts.length > 0) {
						tx.insert(artifacts)
							.values(
								parsed.data.artifacts.map((artifact, index) => ({
									id: newId(),
									jobId,
									stage,
									kind: artifact.kind,
									name: artifact.name,
									path: artifact.path,
									mediaType: artifact.mediaType,
									sizeBytes: files[index].size,
									description: artifact.description,
								})),
							)
							.run();
					}
				}),
			);
			await notify([jobId]);
		},

		async complete(jobId, workerId, input) {
			const at = now();
			await client.write.execute((db) =>
				db.transaction((tx) => {
					const job = loadJob(tx, jobId);
					let status = authorize(job, workerId, `finish_${input.status}`);
					let error = input.error ?? null;
					const prepareOk = loadStages(tx, jobId).some(
						(row) => row.stage === "prepare" && row.status === "ok",
					);
					if (status === "succeeded" && !prepareOk) {
						status = "failed";
						error = "prepare_failed";
					}
					finishJob(
						tx,
						jobId,
						status,
						error,
						status === "canceled" ? "canceled" : "dependency_failed",
						at,
					);
				}),
			);
			await notify([jobId]);
		},

		async cancelAllForVideo(videoId) {
			await writeWithSweep((tx, at) => {
				const open = tx
					.select()
					.from(analysisJobs)
					.where(
						and(
							eq(analysisJobs.videoId, videoId),
							inArray(analysisJobs.status, ["queued", "running"]),
						),
					)
					.all();
				for (const job of open) {
					if (job.status === "queued") {
						tx.update(analysisJobs)
							.set({ status: "canceled", finishedAt: at })
							.where(eq(analysisJobs.id, job.id))
							.run();
					} else {
						tx.update(analysisJobs)
							.set({ cancelRequested: true })
							.where(eq(analysisJobs.id, job.id))
							.run();
					}
				}
				const ids = open.map((job) => job.id);
				return { value: ids, touched: ids };
			});
		},

		async hasRunningForVideo(videoId) {
			await sweep();
			const rows = await client.read
				.select({ id: analysisJobs.id })
				.from(analysisJobs)
				.where(
					and(
						eq(analysisJobs.videoId, videoId),
						eq(analysisJobs.status, "running"),
					),
				)
				.limit(1);
			return rows.length > 0;
		},
	};
}
