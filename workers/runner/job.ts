import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
	type ClaimedJob,
	type Manifest,
	manifestSchema,
} from "../../shared/schemas/job.schema";
import {
	type StageResult,
	stageResultSchema,
} from "../../shared/schemas/stage-result.schema";
import {
	missingScopes,
	STAGE_DEFINITIONS,
	type StageName,
	stageCommand,
} from "../../shared/schemas/stages";
import { isLeaseLost, isRejectedResult, type RunnerApi } from "./api-client";
import { makeLocalResult } from "./local-result";
import {
	type StageProcessExit,
	type StageProcessHandle,
	type StageProgress,
	startStageProcess,
} from "./stage-process";

// 1ジョブの実行（契約 §4、§6、§8）。

export type JobOutcome = "succeeded" | "failed" | "canceled" | "abandoned";

export type JobRunnerOptions = {
	api: RunnerApi;
	workerId: string;
	/** 段階の作業ディレクトリ（リポジトリの直下）。 */
	repoRoot: string;
	/** ランナー自身の停止（SIGINT / SIGTERM）。 */
	shutdown: AbortSignal;
	log?: (message: string) => void;
	now?: () => Date;
	commandFor?: (stage: StageName, jobDir: string) => string[];
	timeoutSecFor?: (stage: StageName) => number;
	heartbeatIntervalMs?: number;
	killGraceMs?: number;
};

export const HEARTBEAT_INTERVAL_MS = 5000;
export const KILL_GRACE_MS = 5000;
const ERROR_MAX_LENGTH = 2000;

type StageEnd =
	| { kind: "result"; result: StageResult }
	| { kind: "canceled" | "abandoned" | "stopped" };

/** 1 階層だけ作る（親が無ければ ENOENT のまま失敗させる）。 */
async function mkdirIfAbsent(dir: string): Promise<void> {
	try {
		await mkdir(dir);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
	}
}

export function createJobRunner(options: JobRunnerOptions) {
	const settings = {
		log: () => {},
		now: () => new Date(),
		commandFor: stageCommand,
		timeoutSecFor: (stage: StageName) => STAGE_DEFINITIONS[stage].timeoutSec,
		heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS,
		killGraceMs: KILL_GRACE_MS,
		...options,
	};
	const { api, workerId, shutdown } = settings;

	/** 1ジョブを最後まで実行し、完了を送る。例外は投げない。 */
	async function runJob(job: ClaimedJob): Promise<JobOutcome> {
		const state = { canceled: false, abandoned: false };
		let end: StageEnd["kind"] | "done";
		try {
			end = await executeStages(job, state);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			settings.log(`job ${job.id}: error: ${message}`);
			return finish(job, "failed", message);
		}
		if (end === "abandoned" || state.abandoned) return "abandoned";
		if (end === "canceled") return finish(job, "canceled");
		if (end === "stopped") return finish(job, "failed", "runner_stopped");
		return finish(job, "succeeded");
	}

	async function finish(
		job: ClaimedJob,
		status: "succeeded" | "failed" | "canceled",
		error?: string,
	): Promise<JobOutcome> {
		try {
			await api.complete(
				job.id,
				workerId,
				status,
				error?.slice(0, ERROR_MAX_LENGTH),
			);
		} catch (cause) {
			if (isLeaseLost(cause)) return "abandoned";
			settings.log(
				`job ${job.id}: complete failed: ${cause instanceof Error ? cause.message : String(cause)}`,
			);
		}
		return status;
	}

	async function executeStages(
		job: ClaimedJob,
		state: { canceled: boolean; abandoned: boolean },
	): Promise<StageEnd["kind"] | "done"> {
		// 動画のディレクトリは作らない。消去された後に、消した場所を作り直さないため
		// （動画が無ければ ENOENT でジョブは失敗する）。
		await mkdirIfAbsent(path.dirname(job.jobDir));
		await mkdirIfAbsent(job.jobDir);
		await mkdirIfAbsent(path.join(job.jobDir, "stages"));
		const manifest: Manifest = manifestSchema.parse({
			version: 1,
			jobId: job.id,
			videoId: job.videoId,
			videoPath: job.videoPath,
			jobDir: job.jobDir,
			dataDir: job.dataDir,
			modelsDir: job.modelsDir,
			scopes: job.scopes,
			stages: job.stages,
			subjectHint: job.subjectHint,
			language: job.language,
		});
		await writeFile(
			path.join(job.jobDir, "manifest.json"),
			`${JSON.stringify(manifest, null, 2)}\n`,
		);

		const statuses = new Map<StageName, StageResult["status"]>();
		for (const stage of job.stages) {
			if (shutdown.aborted) return "stopped";
			const stageDir = path.join(job.jobDir, "stages", stage);
			await mkdirIfAbsent(stageDir);
			const end = await runStage(job, stage, statuses, state);
			if (end.kind !== "result") return end.kind;
			let result = end.result;
			try {
				try {
					await api.submitResult(job.id, workerId, stage, result);
				} catch (error) {
					if (!isRejectedResult(error)) throw error;
					// 結果の中身（例: 登録した成果物のファイルが無い）をサーバーが受け付けなかった。
					// この段階だけを失敗にして、残りの段階を続ける。
					settings.log(
						`job ${job.id}: ${stage} result rejected: ${error.message}`,
					);
					const now = new Date();
					result = makeLocalResult({
						stage,
						status: "failed",
						reason: "invalid_result",
						message: `結果を登録できませんでした（${error.message}）`,
						startedAt: now,
						finishedAt: now,
					});
					await api.submitResult(job.id, workerId, stage, result);
				}
			} catch (error) {
				if (!isLeaseLost(error)) throw error;
				return "abandoned";
			}
			// 後続の Python 段階が読むファイルも、API が受理した内容に確定してから進む。
			// 422・異常終了・スキップ時に古い成功結果を残さない。書き込み失敗時はジョブを止める。
			const pending = path.join(stageDir, "accepted.json.tmp");
			await writeFile(pending, JSON.stringify(result), { flag: "wx" });
			await rename(pending, path.join(stageDir, "result.json"));
			statuses.set(stage, result.status);
		}
		return "done";
	}

	async function runStage(
		job: ClaimedJob,
		stage: StageName,
		statuses: ReadonlyMap<StageName, StageResult["status"]>,
		state: { canceled: boolean; abandoned: boolean },
	): Promise<StageEnd> {
		const startedAt = settings.now();
		const skip = (
			reason: "scope_missing" | "dependency_failed",
			text: string,
		) =>
			({
				kind: "result",
				result: makeLocalResult({
					stage,
					status: "skipped",
					reason,
					message: text,
					startedAt,
					finishedAt: settings.now(),
				}),
			}) satisfies StageEnd;

		// 同意の再確認（ランナーは最後の関門）。
		const missing = missingScopes(stage, job.scopes);
		if (missing.length > 0) {
			return skip(
				"scope_missing",
				`必要な同意項目（${missing.join("、")}）が揃っていないため、実行しませんでした。`,
			);
		}
		const unmet = STAGE_DEFINITIONS[stage].dependsOn.filter(
			(dependency) => statuses.get(dependency) !== "ok",
		);
		if (unmet.length > 0) {
			return skip(
				"dependency_failed",
				`前提の段階（${unmet.join("、")}）が完了していないため、実行しませんでした。`,
			);
		}

		const stageDir = path.join(job.jobDir, "stages", stage);

		let latest: StageProgress = { progress: 0, note: null };
		let proc: StageProcessHandle | undefined;
		let inFlight = false;
		const beat = async () => {
			if (inFlight) return;
			inFlight = true;
			try {
				const reply = await api.heartbeat(job.id, workerId, {
					stage,
					progress: latest.progress,
					...(latest.note === null ? {} : { note: latest.note }),
				});
				if (reply.cancelRequested) {
					state.canceled = true;
					proc?.stop("cancel");
				}
			} catch (error) {
				if (isLeaseLost(error)) {
					state.abandoned = true;
					proc?.stop("abandon");
				} else {
					settings.log(
						`job ${job.id}: heartbeat failed: ${error instanceof Error ? error.message : String(error)}`,
					);
				}
			} finally {
				inFlight = false;
			}
		};

		await beat();
		if (state.abandoned) return { kind: "abandoned" };
		if (state.canceled) return { kind: "canceled" };
		if (shutdown.aborted) return { kind: "stopped" };

		proc = startStageProcess({
			command: settings.commandFor(stage, job.jobDir),
			cwd: settings.repoRoot,
			logPath: path.join(stageDir, "log.txt"),
			timeoutMs: settings.timeoutSecFor(stage) * 1000,
			killGraceMs: settings.killGraceMs,
			onProgress: (progress) => {
				latest = progress;
			},
		});
		const onShutdown = () => proc?.stop("shutdown");
		shutdown.addEventListener("abort", onShutdown, { once: true });
		const timer = setInterval(() => void beat(), settings.heartbeatIntervalMs);
		const exit = await proc.done;
		clearInterval(timer);
		shutdown.removeEventListener("abort", onShutdown);

		if (state.abandoned) return { kind: "abandoned" };
		if (state.canceled) return { kind: "canceled" };
		if (exit.stopReason === "shutdown") return { kind: "stopped" };
		return {
			kind: "result",
			result: await interpretExit(stage, stageDir, exit, startedAt),
		};
	}

	/** 終了の様子から、段階の結果を決める。 */
	async function interpretExit(
		stage: StageName,
		stageDir: string,
		exit: StageProcessExit,
		startedAt: Date,
	): Promise<StageResult> {
		const failed = (
			reason: "crashed" | "timeout" | "invalid_result",
			text: string,
		) =>
			makeLocalResult({
				stage,
				status: "failed",
				reason,
				message: text,
				startedAt,
				finishedAt: settings.now(),
			});

		if (exit.stopReason === "timeout") {
			return failed(
				"timeout",
				`制限時間（${settings.timeoutSecFor(stage)}秒）を超えたため、処理を停止しました。`,
			);
		}
		if (exit.spawnError !== null) {
			return failed(
				"crashed",
				`段階を起動できませんでした: ${exit.spawnError}`,
			);
		}
		if (exit.exitCode !== 0) {
			const how =
				exit.exitCode === null
					? `シグナル ${exit.signal} で終了`
					: `終了コード ${exit.exitCode} で終了`;
			const tail = exit.stderrTail.join("\n");
			return failed(
				"crashed",
				tail === ""
					? `段階が異常終了しました（${how}）。`
					: `段階が異常終了しました（${how}）。標準エラーの末尾:\n${tail}`,
			);
		}
		try {
			const raw = await readFile(path.join(stageDir, "result.json"), "utf8");
			const parsed = stageResultSchema.safeParse(JSON.parse(raw));
			if (!parsed.success) {
				return failed(
					"invalid_result",
					`result.json が契約の形式ではありません: ${parsed.error.issues
						.slice(0, 3)
						.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
						.join("; ")}`,
				);
			}
			if (parsed.data.stage !== stage) {
				return failed(
					"invalid_result",
					`result.json の stage（${parsed.data.stage}）が段階（${stage}）と一致しません。`,
				);
			}
			return parsed.data;
		} catch (error) {
			return failed(
				"invalid_result",
				`result.json を読み取れませんでした: ${String(error)}`,
			);
		}
	}

	return { runJob };
}
