import { randomUUID } from "node:crypto";
import {
	index,
	integer,
	primaryKey,
	real,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type { Scope, SubjectHint } from "../../shared/schemas/consent.schema";
import type { StageResult } from "../../shared/schemas/stage-result.schema";

export const users = sqliteTable(
	"users",
	{
		id: text("id")
			.primaryKey()
			.$defaultFn(() => randomUUID()),
		email: text("email").notNull().unique(),
		passwordHash: text("password_hash").notNull(),
		displayName: text("display_name").notNull(),
		role: text("role").notNull().default("member"),
		isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
		lastLoginAt: integer("last_login_at", { mode: "timestamp" }),
		createdAt: integer("created_at", { mode: "timestamp" })
			.$defaultFn(() => new Date())
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp" })
			.$defaultFn(() => new Date())
			.notNull(),
	},
	(table) => ({
		roleIdx: index("users_role_idx").on(table.role),
		isActiveIdx: index("users_is_active_idx").on(table.isActive),
	}),
);

export const refreshTokens = sqliteTable(
	"refresh_tokens",
	{
		id: text("id")
			.primaryKey()
			.$defaultFn(() => randomUUID()),
		token: text("token").notNull().unique(),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
		familyId: text("family_id"),
		consumedAt: integer("consumed_at", { mode: "timestamp" }),
		revokedAt: integer("revoked_at", { mode: "timestamp" }),
		createdAt: integer("created_at", { mode: "timestamp" })
			.$defaultFn(() => new Date())
			.notNull(),
	},
	(table) => ({
		userIdIdx: index("refresh_tokens_user_id_idx").on(table.userId),
		expiresAtIdx: index("refresh_tokens_expires_at_idx").on(table.expiresAt),
		familyIdIdx: index("refresh_tokens_family_id_idx").on(table.familyId),
	}),
);

// 解析の対象（契約 §7）。1本の動画に関する行は、videos の削除で連鎖して消える。

export const videos = sqliteTable(
	"videos",
	{
		id: text("id").primaryKey(),
		ownerId: text("owner_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		originalName: text("original_name").notNull(),
		ext: text("ext").notNull(),
		mediaType: text("media_type").notNull(),
		sizeBytes: integer("size_bytes").notNull(),
		sha256: text("sha256").notNull(),
		durationSec: real("duration_sec").notNull(),
		fps: real("fps").notNull(),
		width: integer("width").notNull(),
		height: integer("height").notNull(),
		hasAudio: integer("has_audio", { mode: "boolean" }).notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => ({
		ownerIdx: index("videos_owner_id_idx").on(table.ownerId),
	}),
);

export const consents = sqliteTable(
	"consents",
	{
		id: text("id").primaryKey(),
		videoId: text("video_id")
			.notNull()
			.references(() => videos.id, { onDelete: "cascade" }),
		ownerId: text("owner_id").notNull(),
		policyVersion: text("policy_version").notNull(),
		scopes: text("scopes", { mode: "json" }).$type<Scope[]>().notNull(),
		method: text("method").notNull(),
		subjectName: text("subject_name"),
		subjectHint: text("subject_hint", { mode: "json" }).$type<SubjectHint>(),
		evidenceExt: text("evidence_ext"),
		grantedAt: integer("granted_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => ({
		videoUnique: uniqueIndex("consents_video_id_unique").on(table.videoId),
	}),
);

export const analysisJobs = sqliteTable(
	"analysis_jobs",
	{
		id: text("id").primaryKey(),
		videoId: text("video_id")
			.notNull()
			.references(() => videos.id, { onDelete: "cascade" }),
		ownerId: text("owner_id").notNull(),
		consentId: text("consent_id").notNull(),
		singleSpeakerConfirmedAt: integer("single_speaker_confirmed_at", {
			mode: "timestamp_ms",
		}),
		scopes: text("scopes", { mode: "json" }).$type<Scope[]>().notNull(),
		language: text("language").notNull(),
		status: text("status").notNull(),
		error: text("error"),
		workerId: text("worker_id"),
		leaseExpiresAt: integer("lease_expires_at", { mode: "timestamp_ms" }),
		cancelRequested: integer("cancel_requested", { mode: "boolean" })
			.notNull()
			.default(false),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
		startedAt: integer("started_at", { mode: "timestamp_ms" }),
		finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
	},
	(table) => ({
		videoIdx: index("analysis_jobs_video_id_idx").on(table.videoId),
		statusIdx: index("analysis_jobs_status_idx").on(table.status),
	}),
);

export const jobStages = sqliteTable(
	"job_stages",
	{
		jobId: text("job_id")
			.notNull()
			.references(() => analysisJobs.id, { onDelete: "cascade" }),
		stage: text("stage").notNull(),
		position: integer("position").notNull(),
		status: text("status").notNull(),
		progress: real("progress").notNull().default(0),
		note: text("note"),
		result: text("result", { mode: "json" }).$type<StageResult>(),
		startedAt: integer("started_at", { mode: "timestamp_ms" }),
		finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
	},
	(table) => ({
		pk: primaryKey({ columns: [table.jobId, table.stage] }),
	}),
);

export const artifacts = sqliteTable(
	"artifacts",
	{
		id: text("id").primaryKey(),
		jobId: text("job_id")
			.notNull()
			.references(() => analysisJobs.id, { onDelete: "cascade" }),
		stage: text("stage").notNull(),
		kind: text("kind").notNull(),
		name: text("name").notNull(),
		path: text("path").notNull(),
		mediaType: text("media_type").notNull(),
		sizeBytes: integer("size_bytes").notNull(),
		description: text("description").notNull(),
	},
	(table) => ({
		jobStageIdx: index("artifacts_job_stage_idx").on(table.jobId, table.stage),
	}),
);

// 消去の記録。外部キーなし。氏名やファイル名を入れない。
export const erasureLog = sqliteTable("erasure_log", {
	id: text("id").primaryKey(),
	videoId: text("video_id").notNull(),
	ownerId: text("owner_id").notNull(),
	reason: text("reason").notNull(),
	policyVersion: text("policy_version"),
	scopes: text("scopes", { mode: "json" }).$type<Scope[]>(),
	grantedAt: integer("granted_at", { mode: "timestamp_ms" }),
	erasedAt: integer("erased_at", { mode: "timestamp_ms" }).notNull(),
});
