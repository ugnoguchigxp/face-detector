import {
	type CreateJobInput,
	type Job,
	type JobDetail,
	type JobStatus,
	jobDetailResponseSchema,
	jobDetailSchema,
	jobListResponseSchema,
	resultsResponseSchema,
} from "@shared/schemas/job.schema";
import type { StageResult } from "@shared/schemas/stage-result.schema";
import {
	type QueryClient,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { apiPath, getJson, postJson } from "./http";
import { openJobEvents } from "./job-events.browser";

export const jobKeys = {
	list: (videoId: string) => ["analyses", "video", videoId] as const,
	detail: (jobId: string) => ["analyses", "job", jobId] as const,
	results: (jobId: string) => ["analyses", "results", jobId] as const,
};

export function isTerminalJobStatus(status: JobStatus): boolean {
	return status === "succeeded" || status === "failed" || status === "canceled";
}

/** 終わっていないジョブを再取得する間隔（通知が届かない場合の備え）。 */
export const JOB_POLL_INTERVAL_MS = 5000;

export function useJobsQuery(videoId: string) {
	return useQuery<Job[], Error>({
		queryKey: jobKeys.list(videoId),
		queryFn: async ({ signal }) =>
			(
				await getJson(
					apiPath("videos", videoId, "analyses"),
					jobListResponseSchema,
					signal,
				)
			).jobs,
	});
}

export function useJobQuery(jobId: string) {
	const queryClient = useQueryClient();
	return useQuery<JobDetail, Error>({
		queryKey: jobKeys.detail(jobId),
		queryFn: async ({ signal }) => {
			const { job } = await getJson(
				apiPath("analyses", jobId),
				jobDetailResponseSchema,
				signal,
			);
			// 通知（SSE）が切れていても、終了を検知したら結果と一覧を取り直す。
			if (isTerminalJobStatus(job.status)) refreshFinishedJob(queryClient, job);
			return job;
		},
		refetchInterval: (query) => {
			const job = query.state.data;
			return job && isTerminalJobStatus(job.status)
				? false
				: JOB_POLL_INTERVAL_MS;
		},
	});
}

function refreshFinishedJob(queryClient: QueryClient, job: JobDetail): void {
	void queryClient.invalidateQueries({ queryKey: jobKeys.results(job.id) });
	void queryClient.invalidateQueries({ queryKey: jobKeys.list(job.videoId) });
}

export function useCreateJobMutation(videoId: string) {
	const queryClient = useQueryClient();
	return useMutation<JobDetail, Error, CreateJobInput>({
		mutationFn: async (input) =>
			(
				await postJson(
					apiPath("videos", videoId, "analyses"),
					input,
					jobDetailResponseSchema,
				)
			).job,
		onSuccess: (job) => {
			queryClient.setQueryData(jobKeys.detail(job.id), job);
			return queryClient.invalidateQueries({ queryKey: jobKeys.list(videoId) });
		},
	});
}

export function useCancelJobMutation(jobId: string) {
	const queryClient = useQueryClient();
	return useMutation<JobDetail, Error, void>({
		mutationFn: async () =>
			(
				await postJson(
					apiPath("analyses", jobId, "cancel"),
					{},
					jobDetailResponseSchema,
				)
			).job,
		onSuccess: (job) => {
			queryClient.setQueryData(jobKeys.detail(job.id), job);
			return queryClient.invalidateQueries({
				queryKey: jobKeys.list(job.videoId),
			});
		},
	});
}

export function useResultsQuery(jobId: string) {
	return useQuery<StageResult[], Error>({
		queryKey: jobKeys.results(jobId),
		queryFn: async ({ signal }) =>
			(
				await getJson(
					apiPath("analyses", jobId, "results"),
					resultsResponseSchema,
					signal,
				)
			).results,
	});
}

/** 通知 1 件をキャッシュに反映する。形式が不正なら何もしない。 */
export function applyJobEvent(
	queryClient: QueryClient,
	jobId: string,
	raw: string,
): JobDetail | null {
	let body: unknown;
	try {
		body = JSON.parse(raw);
	} catch {
		return null;
	}
	const parsed = jobDetailSchema.safeParse(body);
	if (!parsed.success || parsed.data.id !== jobId) return null;
	const job = parsed.data;
	queryClient.setQueryData(jobKeys.detail(jobId), job);
	void queryClient.invalidateQueries({ queryKey: jobKeys.results(jobId) });
	if (isTerminalJobStatus(job.status)) {
		void queryClient.invalidateQueries({ queryKey: jobKeys.list(job.videoId) });
	}
	return job;
}

/**
 * ジョブの状態の通知を受け取り、useJobQuery / useResultsQuery のキャッシュに反映する。
 * 終了状態を受け取ったら接続を閉じる。
 */
export function useJobEvents(jobId: string, enabled = true): void {
	const queryClient = useQueryClient();
	useEffect(() => {
		if (!enabled) return;
		const close = openJobEvents(apiPath("analyses", jobId, "events"), (raw) => {
			const job = applyJobEvent(queryClient, jobId, raw);
			if (job && isTerminalJobStatus(job.status)) close();
		});
		return close;
	}, [enabled, jobId, queryClient]);
}
