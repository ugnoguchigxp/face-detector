import { randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Video } from "../../../shared/schemas/video.schema";
import type { AppEnv } from "../../app/env";
import { HttpError } from "../../app/http-error";
import {
	createStructuredLogRecord,
	errorLogFields,
	type StructuredLogSink,
	writeStructuredLog,
} from "../../app/structured-log";
import type { AppDatabaseClient } from "../../db";
import { consents, erasureLog, videos } from "../../db/schema";
import { sliceFile } from "../../lib/files";
import { requireOwnedVideo } from "../../lib/ownership";
import { createStorage } from "../../lib/storage";
import { writeStreamLimited } from "../../lib/upload";
import type { JobCanceller } from "../analysis/types";
import { createFfprobe, type ProbeFn } from "./probe";
import type { MediaService } from "./types";

export type MediaServiceDeps = {
	db: AppDatabaseClient;
	env: AppEnv;
	jobs: JobCanceller;
};

/** 試験用の差し替え。 */
export type MediaServiceOptions = {
	probe?: ProbeFn;
	now?: () => Date;
	newId?: () => string;
	sleep?: (ms: number) => Promise<void>;
	log?: StructuredLogSink;
};

export type MediaServiceWithMaintenance = MediaService & {
	/** 消去の途中で残った `data/trash/` の中身を片付ける。`erase` の最初にも呼ばれる。 */
	sweepTrash(): Promise<void>;
};

// 拡張子は検査済みの Content-Type から決める（ファイル名は使わない）。
const EXT_BY_MEDIA_TYPE: Record<string, string> = {
	"video/mp4": "mp4",
	"video/quicktime": "mov",
	"video/webm": "webm",
};

const RUNNING_POLL_MS = 500;
const RUNNING_WAIT_MAX_MS = 30_000;
const MAX_ORIGINAL_NAME_LENGTH = 255;

function toVideo(row: typeof videos.$inferSelect): Video {
	return {
		id: row.id,
		originalName: row.originalName,
		mediaType: row.mediaType,
		sizeBytes: row.sizeBytes,
		durationSec: row.durationSec,
		fps: row.fps,
		width: row.width,
		height: row.height,
		hasAudio: row.hasAudio,
		createdAt: row.createdAt.toISOString(),
	};
}

const SWEEP_CHUNK = 500;

function isMissing(error: unknown): boolean {
	return (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
}

export function createMediaService(
	{ db, env, jobs }: MediaServiceDeps,
	options: MediaServiceOptions = {},
): MediaServiceWithMaintenance {
	const storage = createStorage(env.dataDir);
	const probe = options.probe ?? createFfprobe(env.ffprobePath);
	const now = options.now ?? (() => new Date());
	const newId = options.newId ?? randomUUID;
	const sleep =
		options.sleep ??
		((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	const log = options.log ?? writeStructuredLog;
	// 消去の途中（移動済み・未削除）のディレクトリ。sweepTrash が横取りしない。
	const inFlightTrash = new Set<string>();

	async function sweepTrash(): Promise<void> {
		let names: string[];
		try {
			names = await readdir(storage.trashDir);
		} catch (error) {
			if (isMissing(error)) return;
			throw error;
		}
		for (const name of names) {
			const target = path.join(storage.trashDir, name);
			if (inFlightTrash.has(target)) continue;
			await rm(target, { recursive: true, force: true });
		}
	}

	/**
	 * 消去済みの動画のディレクトリが残っていたら消す。
	 * 消去と重なって動いていた処理（止まる途中の解析段階、証拠の添付）が、消した場所に書き戻すことがあるため。
	 * 対象は、消去の記録（erasure_log）にある動画だけ。
	 */
	async function sweepErased(): Promise<void> {
		let names: string[];
		try {
			names = await readdir(storage.videosDir);
		} catch (error) {
			if (isMissing(error)) return;
			throw error;
		}
		for (let start = 0; start < names.length; start += SWEEP_CHUNK) {
			const chunk = names.slice(start, start + SWEEP_CHUNK);
			const erased = await db.read
				.select({ videoId: erasureLog.videoId })
				.from(erasureLog)
				.where(inArray(erasureLog.videoId, chunk));
			for (const { videoId } of erased) {
				await rm(path.join(storage.videosDir, videoId), {
					recursive: true,
					force: true,
				});
			}
		}
	}

	async function waitUntilIdle(videoId: string): Promise<void> {
		for (let waited = 0; await jobs.hasRunningForVideo(videoId); ) {
			if (waited >= RUNNING_WAIT_MAX_MS)
				throw new HttpError(409, "job_running");
			await sleep(RUNNING_POLL_MS);
			waited += RUNNING_POLL_MS;
		}
	}

	async function create(
		ownerId: string,
		upload: Parameters<MediaService["create"]>[1],
	): Promise<Video> {
		const ext = EXT_BY_MEDIA_TYPE[upload.mediaType];
		if (!ext) {
			await upload.stream.cancel().catch(() => undefined);
			throw new HttpError(415, "unsupported_type");
		}
		const id = newId();
		const sourcePath = storage.sourcePath(id, ext);
		try {
			const { sizeBytes, sha256 } = await writeStreamLimited(
				upload.stream,
				sourcePath,
				env.maxUploadBytes,
			);
			const info = await probe(sourcePath);
			if (info.durationSec > env.maxVideoSeconds) {
				throw new HttpError(422, "too_long");
			}
			const row = {
				id,
				ownerId,
				originalName: upload.filename.slice(0, MAX_ORIGINAL_NAME_LENGTH),
				ext,
				mediaType: upload.mediaType,
				sizeBytes,
				sha256,
				...info,
				createdAt: now(),
			};
			await db.write.execute((w) => w.insert(videos).values(row).run());
			return toVideo(row);
		} catch (error) {
			await rm(storage.videoRoot(id), { recursive: true, force: true });
			throw error;
		}
	}

	async function erase(
		ownerId: string,
		videoId: string,
		reason: "user_delete" | "consent_withdrawn",
	): Promise<void> {
		await Promise.all([sweepTrash(), sweepErased()]).catch((error) =>
			log(
				createStructuredLogRecord(
					"error",
					"media.trash_sweep_failed",
					errorLogFields(error),
				),
			),
		);
		await requireOwnedVideo(db, ownerId, videoId);
		await jobs.cancelAllForVideo(videoId);
		await waitUntilIdle(videoId);

		const erasedAt = now();
		const trashPath = path.join(
			storage.trashDir,
			`${videoId}-${erasedAt.getTime()}`,
		);
		inFlightTrash.add(trashPath);
		try {
			let moved = false;
			await mkdir(storage.trashDir, { recursive: true });
			try {
				await rename(storage.videoRoot(videoId), trashPath);
				moved = true;
			} catch (error) {
				// ファイルが既に無い場合も、DB の行は消す。
				if (!isMissing(error)) throw error;
			}

			let alreadyErased = false;
			try {
				await db.write.execute((tx) =>
					tx.transaction((t) => {
						const video = t
							.select({ id: videos.id })
							.from(videos)
							.where(and(eq(videos.id, videoId), eq(videos.ownerId, ownerId)))
							.get();
						if (!video) {
							alreadyErased = true;
							throw new HttpError(404, "Not found");
						}
						const consent = t
							.select()
							.from(consents)
							.where(eq(consents.videoId, videoId))
							.get();
						t.insert(erasureLog)
							.values({
								id: newId(),
								videoId,
								ownerId,
								reason,
								policyVersion: consent?.policyVersion ?? null,
								scopes: consent?.scopes ?? null,
								grantedAt: consent?.grantedAt ?? null,
								erasedAt,
							})
							.run();
						t.delete(videos).where(eq(videos.id, videoId)).run();
					}),
				);
			} catch (error) {
				if (moved && alreadyErased) {
					// 同時に行われた別の消去が先に DB を確定した。戻さず、こちらが退避したものを片付ける。
					await rm(trashPath, { recursive: true, force: true });
				} else if (moved) {
					await rename(trashPath, storage.videoRoot(videoId));
				}
				throw error;
			}

			try {
				await rm(trashPath, { recursive: true, force: true });
				// 退避から DB の確定までの間に、同じ場所へ書かれたもの（証拠の添付など）も消す。
				await rm(storage.videoRoot(videoId), { recursive: true, force: true });
			} catch (error) {
				log(
					createStructuredLogRecord("error", "media.trash_cleanup_failed", {
						videoId,
						...errorLogFields(error),
					}),
				);
				throw new Error("trash_cleanup_failed");
			}
		} finally {
			inFlightTrash.delete(trashPath);
		}
	}

	return {
		async list(ownerId) {
			const rows = await db.read
				.select()
				.from(videos)
				.where(eq(videos.ownerId, ownerId))
				.orderBy(desc(videos.createdAt), desc(videos.id));
			return rows.map(toVideo);
		},
		async get(ownerId, videoId) {
			return toVideo(await requireOwnedVideo(db, ownerId, videoId));
		},
		create,
		async openFile(ownerId, videoId, range) {
			const row = await requireOwnedVideo(db, ownerId, videoId);
			const filePath = storage.sourcePath(row.id, row.ext);
			const info = await stat(filePath).catch((error) => {
				if (isMissing(error)) throw new HttpError(404, "Not found");
				throw error;
			});
			return sliceFile(filePath, info.size, row.mediaType, range);
		},
		erase,
		sweepTrash,
	};
}
