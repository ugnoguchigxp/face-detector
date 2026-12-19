import { randomUUID } from "node:crypto";
import { rename, rm } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { CONSENT_POLICY } from "../../../shared/consent-policy";
import {
	type Consent,
	type ConsentGrantInput,
	normalizeScopes,
} from "../../../shared/schemas/consent.schema";
import type { AppEnv } from "../../app/env";
import { HttpError } from "../../app/http-error";
import type { AppDatabaseClient } from "../../db";
import { consents } from "../../db/schema";
import { requireOwnedVideo } from "../../lib/ownership";
import { createStorage } from "../../lib/storage";
import { writeStreamLimited } from "../../lib/upload";
import type { ConsentService } from "./types";
import { validateGrant } from "./validate-grant";

export { validateGrant } from "./validate-grant";

export type ConsentServiceDeps = { db: AppDatabaseClient; env: AppEnv };
export type ConsentServiceOptions = {
	now?: () => Date;
	newId?: () => string;
};

/** 証拠ファイルの上限（契約 §13）。 */
export const EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;

// 拡張子は検査済みの Content-Type だけから決める。
const EVIDENCE_EXT_BY_TYPE: Record<string, string> = {
	"application/pdf": "pdf",
	"image/jpeg": "jpg",
	"image/png": "png",
};

type ConsentRow = typeof consents.$inferSelect;

function toConsent(row: ConsentRow): Consent {
	return {
		id: row.id,
		videoId: row.videoId,
		policyVersion: row.policyVersion,
		scopes: row.scopes,
		method: row.method as Consent["method"],
		subjectName: row.subjectName,
		subjectHint: row.subjectHint,
		hasEvidence: row.evidenceExt !== null,
		grantedAt: row.grantedAt.toISOString(),
	};
}

export function isUniqueViolation(error: unknown): boolean {
	return (
		error instanceof Error &&
		/UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE/i.test(error.message)
	);
}

export function createConsentService(
	{ db, env }: ConsentServiceDeps,
	options: ConsentServiceOptions = {},
): ConsentService {
	const now = options.now ?? (() => new Date());
	const newId = options.newId ?? (() => randomUUID());
	const storage = createStorage(env.dataDir);

	const findByVideo = async (videoId: string) => {
		const rows = await db.read
			.select()
			.from(consents)
			.where(eq(consents.videoId, videoId))
			.limit(1);
		return rows[0] ?? null;
	};

	return {
		policy: () => CONSENT_POLICY,

		async get(ownerId, videoId) {
			await requireOwnedVideo(db, ownerId, videoId);
			const row = await findByVideo(videoId);
			return row ? toConsent(row) : null;
		},

		async grant(ownerId, videoId, input: ConsentGrantInput) {
			await requireOwnedVideo(db, ownerId, videoId);
			const checked = validateGrant(input, CONSENT_POLICY.version);
			if (!checked.ok) throw new HttpError(checked.status, checked.code);
			if (await findByVideo(videoId)) {
				throw new HttpError(409, "consent_exists");
			}
			const row: ConsentRow = {
				id: newId(),
				videoId,
				ownerId,
				policyVersion: input.policyVersion,
				scopes: normalizeScopes(input.scopes),
				method: input.method,
				subjectName: input.subjectName ?? null,
				subjectHint: input.subjectHint ?? null,
				evidenceExt: null,
				grantedAt: now(),
			};
			try {
				await db.write.execute((tx) => tx.insert(consents).values(row));
			} catch (error) {
				// 同時に送られた場合は、一意制約が守る。
				if (isUniqueViolation(error)) {
					throw new HttpError(409, "consent_exists");
				}
				throw error;
			}
			return toConsent(row);
		},

		async attachEvidence(ownerId, videoId, file) {
			await requireOwnedVideo(db, ownerId, videoId);
			const current = await findByVideo(videoId);
			if (!current) throw new HttpError(409, "no_consent");
			const ext = EVIDENCE_EXT_BY_TYPE[file.mediaType];
			if (!ext) throw new HttpError(415, "unsupported_media_type");

			const dest = storage.evidencePath(videoId, ext);
			// 既存のファイルには書けないので、一時ファイルに書いてから置き換える。
			const tmp = path.join(
				storage.consentDir(videoId),
				`incoming-${randomUUID()}`,
			);
			try {
				await writeStreamLimited(file.stream, tmp, EVIDENCE_MAX_BYTES);
				await rename(tmp, dest);
			} finally {
				await rm(tmp, { force: true });
			}
			await db.write.execute((tx) =>
				tx
					.update(consents)
					.set({ evidenceExt: ext })
					.where(eq(consents.id, current.id)),
			);
			if (current.evidenceExt && current.evidenceExt !== ext) {
				await rm(storage.evidencePath(videoId, current.evidenceExt), {
					force: true,
				});
			}
			return toConsent({ ...current, evidenceExt: ext });
		},
	};
}
