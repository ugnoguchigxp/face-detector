import { and, eq } from "drizzle-orm";
import { HttpError } from "../app/http-error";
import type { AppDatabaseClient } from "../db";
import { analysisJobs, videos } from "../db/schema";

// 所有者の確認の唯一の入口。動画・ジョブを ID で引くサービスは、必ずここを通す。
// 存在しない場合と他人のものである場合を区別せず、どちらも 404 にする。

export async function requireOwnedVideo(
	client: AppDatabaseClient,
	ownerId: string,
	videoId: string,
) {
	const rows = await client.read
		.select()
		.from(videos)
		.where(and(eq(videos.id, videoId), eq(videos.ownerId, ownerId)))
		.limit(1);
	const row = rows[0];
	if (!row) throw new HttpError(404, "Not found");
	return row;
}

export async function requireOwnedJob(
	client: AppDatabaseClient,
	ownerId: string,
	jobId: string,
) {
	const rows = await client.read
		.select()
		.from(analysisJobs)
		.where(and(eq(analysisJobs.id, jobId), eq(analysisJobs.ownerId, ownerId)))
		.limit(1);
	const row = rows[0];
	if (!row) throw new HttpError(404, "Not found");
	return row;
}
