// A3 の試験の道具（本番のコードは読まない）。本物の SQLite（メモリ上）と一時ディレクトリを使う。
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import type {
	Consent,
	ConsentMethod,
	Scope,
	SubjectHint,
} from "../../../shared/schemas/consent.schema";
import type { StageResult } from "../../../shared/schemas/stage-result.schema";
import type { StageName } from "../../../shared/schemas/stages";
import { consents, videos } from "../../db/schema";
import { createStorage } from "../../lib/storage";
import {
	createTestDb,
	insertTestUser,
	OTHER_OWNER_ID,
	TEST_OWNER_ID,
} from "../../test/test-db";
import { createTestEnv } from "../../test/test-env";
import type { ConsentService } from "../consent/types";
import { createAnalysisService } from "./index";

export function stageResult(
	stage: StageName,
	overrides: Partial<StageResult> = {},
): StageResult {
	return {
		schemaVersion: 1,
		stage,
		status: "ok",
		reason: null,
		message: null,
		startedAt: "2026-12-16T00:00:00.000Z",
		finishedAt: "2026-12-16T00:00:01.000Z",
		models: [],
		metrics: [],
		segments: [],
		artifacts: [],
		...overrides,
	};
}

export const pulseArtifact = {
	kind: "timeseries",
	name: "vitals.pulse_wave",
	path: "pulse.json",
	mediaType: "application/json",
	description: "脈波",
} as const;

export async function createHarness() {
	const testDb = createTestDb();
	const { env, cleanup } = createTestEnv();
	await insertTestUser(testDb, TEST_OWNER_ID);
	await insertTestUser(testDb, OTHER_OWNER_ID);
	const storage = createStorage(env.dataDir);

	let current = new Date("2026-12-16T00:00:00.000Z");
	const clock = {
		now: () => new Date(current),
		advance: (ms: number) => {
			current = new Date(current.getTime() + ms);
		},
	};

	// 同意の記録は本物の DB の行を読む（ConsentService の実装は A2 の担当）。
	const consent = {
		get: async (_ownerId: string, videoId: string): Promise<Consent | null> => {
			const row = testDb.db
				.select()
				.from(consents)
				.where(eq(consents.videoId, videoId))
				.get();
			if (!row) return null;
			return {
				id: row.id,
				videoId: row.videoId,
				policyVersion: row.policyVersion,
				scopes: row.scopes,
				method: row.method as ConsentMethod,
				subjectName: row.subjectName,
				subjectHint: row.subjectHint,
				hasEvidence: row.evidenceExt !== null,
				grantedAt: row.grantedAt.toISOString(),
			};
		},
	} as unknown as ConsentService;

	const service = createAnalysisService(
		{ db: testDb.client, env, consent },
		{ now: clock.now },
	);

	async function seedVideo(ownerId: string = TEST_OWNER_ID): Promise<string> {
		const id = randomUUID();
		await testDb.db.insert(videos).values({
			id,
			ownerId,
			originalName: "sample.mp4",
			ext: "mp4",
			mediaType: "video/mp4",
			sizeBytes: 10,
			sha256: "0".repeat(64),
			durationSec: 5,
			fps: 30,
			width: 640,
			height: 480,
			hasAudio: true,
			createdAt: clock.now(),
		});
		return id;
	}

	async function seedConsent(
		videoId: string,
		options: {
			scopes?: Scope[];
			method?: ConsentMethod;
			evidence?: boolean;
			subjectHint?: SubjectHint | null;
			ownerId?: string;
		} = {},
	): Promise<string> {
		const id = randomUUID();
		await testDb.db.insert(consents).values({
			id,
			videoId,
			ownerId: options.ownerId ?? TEST_OWNER_ID,
			policyVersion: "test",
			scopes: options.scopes ?? ["vitals"],
			method: options.method ?? "self",
			subjectName: null,
			subjectHint: options.subjectHint ?? null,
			evidenceExt: options.evidence ? "pdf" : null,
			grantedAt: clock.now(),
		});
		return id;
	}

	/** 同意つきの動画を作る。 */
	async function seedConsentedVideo(
		scopes: Scope[] = ["vitals"],
		options: { subjectHint?: SubjectHint | null } = {},
	): Promise<string> {
		const videoId = await seedVideo();
		await seedConsent(videoId, { scopes, ...options });
		return videoId;
	}

	/** 動画を作り、ジョブを作って、ワーカーが取得した状態にする。 */
	async function startJob(scopes: Scope[] = ["vitals"], workerId = "w1") {
		const videoId = await seedConsentedVideo(scopes);
		const created = await service.create(TEST_OWNER_ID, videoId, {});
		const claimed = await service.claim(workerId);
		if (!claimed) throw new Error("job was not claimed");
		return { videoId, jobId: created.id, workerId, claimed };
	}

	async function writeStageFile(
		videoId: string,
		jobId: string,
		stage: StageName,
		relativePath: string,
		content = "{}",
	): Promise<string> {
		const file = path.join(
			storage.stageDir(videoId, jobId, stage),
			relativePath,
		);
		await fs.mkdir(path.dirname(file), { recursive: true });
		await fs.writeFile(file, content);
		return file;
	}

	return {
		testDb,
		env,
		storage,
		clock,
		service,
		seedVideo,
		seedConsent,
		seedConsentedVideo,
		startJob,
		writeStageFile,
		close: () => {
			testDb.close();
			cleanup();
		},
	};
}

export type Harness = Awaited<ReturnType<typeof createHarness>>;
