import {
	type Video,
	type VideoDetailResponse,
	videoDetailResponseSchema,
	videoListResponseSchema,
	videoResponseSchema,
} from "@shared/schemas/video.schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiStatusError, apiFetch } from "../api";
import { apiPath, getJson, parseWith, postEmpty } from "./http";
import {
	sendUpload,
	type UploadRequest,
	type UploadResponse,
} from "./upload.browser";

export const videoKeys = {
	list: ["videos", "list"] as const,
	detail: (videoId: string) => ["videos", "detail", videoId] as const,
};

export function useVideosQuery() {
	return useQuery<Video[], Error>({
		queryKey: videoKeys.list,
		queryFn: async ({ signal }) =>
			(await getJson(apiPath("videos"), videoListResponseSchema, signal))
				.videos,
	});
}

/** 動画と、その同意（無ければ null）。 */
export function useVideoQuery(videoId: string) {
	return useQuery<VideoDetailResponse, Error>({
		queryKey: videoKeys.detail(videoId),
		queryFn: ({ signal }) =>
			getJson(apiPath("videos", videoId), videoDetailResponseSchema, signal),
	});
}

export function videoFileUrl(videoId: string): string {
	return apiPath("videos", videoId, "file");
}

function messageOf(body: unknown, status: number): string {
	if (body && typeof body === "object" && "message" in body) {
		const message = (body as { message?: unknown }).message;
		if (typeof message === "string" && message) return message;
	}
	return `Request failed: ${status}`;
}

/**
 * 動画を送る。onProgress には 0〜1 が渡る。
 * 失敗は ApiStatusError（message は `too_large` `unsupported_type` `not_a_video` `too_long` など）。
 */
export async function uploadVideo(
	file: File,
	onProgress?: (ratio: number) => void,
	send: (request: UploadRequest) => Promise<UploadResponse> = sendUpload,
	signal?: AbortSignal,
): Promise<Video> {
	const request: UploadRequest = {
		url: apiPath("videos"),
		file,
		headers: {
			"Content-Type": file.type || "application/octet-stream",
			"X-Filename": encodeURIComponent(file.name),
		},
		onProgress,
		signal,
	};
	let response = await send(request);
	if (response.status === 401) {
		// ログインの期限切れなら更新して、1回だけ送り直す。
		const session = await apiFetch(apiPath("auth", "me"));
		if (session.ok) response = await send(request);
	}
	if (response.status < 200 || response.status >= 300) {
		throw new ApiStatusError(
			response.status,
			messageOf(response.body, response.status),
		);
	}
	return parseWith(videoResponseSchema, response.body).video;
}

export function useUploadVideoMutation() {
	const queryClient = useQueryClient();
	return useMutation<
		Video,
		Error,
		{
			file: File;
			onProgress?: (ratio: number) => void;
			/** 中止すると送信を止める（AbortError で失敗する）。 */
			signal?: AbortSignal;
		}
	>({
		mutationFn: ({ file, onProgress, signal }) =>
			uploadVideo(file, onProgress, sendUpload, signal),
		onSuccess: () =>
			queryClient.invalidateQueries({ queryKey: videoKeys.list }),
	});
}

/** 動画の消去で不要になるキャッシュを捨てる（同意の撤回でも使う）。 */
export async function forgetVideo(
	queryClient: ReturnType<typeof useQueryClient>,
	videoId: string,
): Promise<void> {
	queryClient.removeQueries({ queryKey: videoKeys.detail(videoId) });
	queryClient.removeQueries({ queryKey: ["analyses"] });
	queryClient.removeQueries({ queryKey: ["artifacts"] });
	await queryClient.invalidateQueries({ queryKey: videoKeys.list });
}

export function useDeleteVideoMutation() {
	const queryClient = useQueryClient();
	return useMutation<void, Error, string>({
		mutationFn: (videoId) => postEmpty(apiPath("videos", videoId, "delete")),
		onSuccess: (_data, videoId) => forgetVideo(queryClient, videoId),
	});
}
