import { CONSENT_POLICY } from "@shared/consent-policy";
import type { JobDetail } from "@shared/schemas/job.schema";
import type { Video } from "@shared/schemas/video.schema";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
	createQueryClientWrapper,
	createTestQueryClient,
} from "../../test/render-with-providers";
import { ApiResponseFormatError, ApiStatusError } from "../api";
import { artifactUrl, useArtifactJson, useArtifactText } from "./artifacts";
import {
	useConsentPolicyQuery,
	useGrantConsentMutation,
	useUploadEvidenceMutation,
	useWithdrawConsentMutation,
} from "./consent";
import { apiPath, getJson, getText, postEmpty } from "./http";
import {
	applyJobEvent,
	isTerminalJobStatus,
	jobKeys,
	useCancelJobMutation,
	useCreateJobMutation,
	useJobEvents,
	useJobQuery,
	useJobsQuery,
	useResultsQuery,
} from "./jobs";
import {
	uploadVideo,
	useDeleteVideoMutation,
	useUploadVideoMutation,
	useVideoQuery,
	useVideosQuery,
	videoFileUrl,
	videoKeys,
} from "./videos";

const events = vi.hoisted(() => ({
	open: vi.fn(),
	close: vi.fn(),
	emit: (_raw: string): void => undefined,
}));
const upload = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("./job-events.browser", () => ({
	openJobEvents: (url: string, onData: (raw: string) => void) => {
		events.open(url);
		events.emit = onData;
		return events.close;
	},
}));
vi.mock("./upload.browser", () => ({ sendUpload: upload.send }));

const videoId = "11111111-1111-4111-8111-111111111111";
const jobId = "22222222-2222-4222-8222-222222222222";
const video: Video = {
	id: videoId,
	originalName: "面談.mp4",
	mediaType: "video/mp4",
	sizeBytes: 10,
	durationSec: 2,
	fps: 30,
	width: 320,
	height: 240,
	hasAudio: true,
	createdAt: "2026-12-16T00:00:00.000Z",
};
const consent = {
	id: "c1",
	videoId,
	policyVersion: CONSENT_POLICY.version,
	scopes: ["vitals"],
	method: "self",
	subjectName: null,
	subjectHint: null,
	hasEvidence: false,
	grantedAt: "2026-12-16T00:00:00.000Z",
};
function job(status: JobDetail["status"]): JobDetail {
	return {
		id: jobId,
		videoId,
		scopes: ["vitals"],
		language: "auto",
		status,
		error: null,
		cancelRequested: false,
		createdAt: "2026-12-16T00:00:00.000Z",
		startedAt: null,
		finishedAt: null,
		stages: [],
	};
}

type Handler = (request: {
	path: string;
	method: string;
	init?: RequestInit;
}) => Response | Promise<Response>;
let handler: Handler;
const requests: { path: string; method: string; init?: RequestInit }[] = [];

beforeEach(() => {
	requests.length = 0;
	handler = () => new Response("not found", { status: 404 });
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const request = {
				path: new URL(input.toString(), "http://localhost").pathname,
				method: init?.method ?? "GET",
				init,
			};
			requests.push(request);
			return handler(request);
		}),
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

function setup() {
	const queryClient = createTestQueryClient();
	return { queryClient, wrapper: createQueryClientWrapper(queryClient) };
}

describe("http helpers", () => {
	it("encodes path segments", () => {
		expect(apiPath("videos", "a/b c")).toBe("/api/videos/a%2Fb%20c");
	});

	it("maps error responses and malformed bodies", async () => {
		const schema = z.object({ ok: z.boolean() });
		handler = () => Response.json({ message: "job_running" }, { status: 409 });
		const error = await getJson("/api/x", schema).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ApiStatusError);
		expect(error).toMatchObject({ status: 409, message: "job_running" });

		handler = () => new Response("<html>", { status: 200 });
		await expect(getJson("/api/x", schema)).rejects.toBeInstanceOf(
			ApiResponseFormatError,
		);
		handler = () => Response.json({ ok: "yes" });
		await expect(getJson("/api/x", schema)).rejects.toBeInstanceOf(
			ApiResponseFormatError,
		);
		handler = () => Response.json({ ok: true });
		await expect(getJson("/api/x", schema)).resolves.toEqual({ ok: true });

		handler = () => new Response("# brief");
		await expect(getText("/api/x")).resolves.toBe("# brief");
		handler = () => new Response(null, { status: 204 });
		await expect(postEmpty("/api/x")).resolves.toBeUndefined();
		handler = () => Response.json({ message: "nope" }, { status: 404 });
		await expect(postEmpty("/api/x")).rejects.toMatchObject({ status: 404 });
	});
});

describe("videos", () => {
	it("loads the list and a video with its consent", async () => {
		handler = ({ path }) =>
			path === "/api/videos"
				? Response.json({ videos: [video] })
				: Response.json({ video, consent });
		const { wrapper } = setup();
		const list = renderHook(() => useVideosQuery(), { wrapper });
		await waitFor(() => expect(list.result.current.data).toEqual([video]));
		const detail = renderHook(() => useVideoQuery(videoId), { wrapper });
		await waitFor(() =>
			expect(detail.result.current.data).toEqual({ video, consent }),
		);
		expect(requests.map((request) => request.path)).toEqual([
			"/api/videos",
			`/api/videos/${videoId}`,
		]);
		expect(videoFileUrl(videoId)).toBe(`/api/videos/${videoId}/file`);
	});

	it("uploads with the encoded file name and reports progress", async () => {
		const file = new File(["bytes"], "面談 1.mp4", { type: "video/mp4" });
		const onProgress = vi.fn();
		upload.send.mockImplementation(async (request) => {
			request.onProgress?.(0.5);
			return { status: 201, body: { video } };
		});
		await expect(uploadVideo(file, onProgress)).resolves.toEqual(video);
		expect(onProgress).toHaveBeenCalledWith(0.5);
		expect(upload.send).toHaveBeenCalledWith(
			expect.objectContaining({
				url: "/api/videos",
				file,
				headers: {
					"Content-Type": "video/mp4",
					"X-Filename": encodeURIComponent("面談 1.mp4"),
				},
			}),
		);
	});

	it("reports upload failures with the server's code", async () => {
		const file = new File(["bytes"], "a.bin");
		const send = vi.fn();
		send.mockResolvedValueOnce({ status: 413, body: { message: "too_large" } });
		await expect(uploadVideo(file, undefined, send)).rejects.toMatchObject({
			status: 413,
			message: "too_large",
		});
		expect(send.mock.calls[0][0].headers["Content-Type"]).toBe(
			"application/octet-stream",
		);
		send.mockResolvedValueOnce({ status: 500, body: null });
		await expect(uploadVideo(file, undefined, send)).rejects.toMatchObject({
			message: "Request failed: 500",
		});
		send.mockResolvedValueOnce({ status: 422, body: { message: 5 } });
		await expect(uploadVideo(file, undefined, send)).rejects.toMatchObject({
			message: "Request failed: 422",
		});
		send.mockResolvedValueOnce({ status: 201, body: { video: {} } });
		await expect(uploadVideo(file, undefined, send)).rejects.toBeInstanceOf(
			ApiResponseFormatError,
		);
	});

	it("retries an upload once after restoring the session", async () => {
		const file = new File(["bytes"], "a.mp4", { type: "video/mp4" });
		const send = vi
			.fn()
			.mockResolvedValueOnce({ status: 401, body: null })
			.mockResolvedValueOnce({ status: 201, body: { video } });
		handler = () => Response.json({ user: {} });
		await expect(uploadVideo(file, undefined, send)).resolves.toEqual(video);
		expect(send).toHaveBeenCalledTimes(2);

		const failing = vi.fn().mockResolvedValue({ status: 401, body: null });
		handler = () => Response.json({ message: "Unauthorized" }, { status: 401 });
		await expect(uploadVideo(file, undefined, failing)).rejects.toMatchObject({
			status: 401,
		});
		expect(failing).toHaveBeenCalledTimes(1);
	});

	it("refreshes the list after upload and forgets a deleted video", async () => {
		const { wrapper, queryClient } = setup();
		queryClient.setQueryData(videoKeys.list, [video]);
		queryClient.setQueryData(videoKeys.detail(videoId), { video, consent });
		queryClient.setQueryData(jobKeys.detail(jobId), job("succeeded"));
		upload.send.mockResolvedValue({ status: 201, body: { video } });
		handler = ({ method }) =>
			method === "POST"
				? new Response(null, { status: 204 })
				: Response.json({ videos: [] });

		const uploader = renderHook(() => useUploadVideoMutation(), { wrapper });
		await act(() =>
			uploader.result.current.mutateAsync({ file: new File(["x"], "a.mp4") }),
		);
		expect(queryClient.getQueryState(videoKeys.list)?.isInvalidated).toBe(true);

		const remover = renderHook(() => useDeleteVideoMutation(), { wrapper });
		await act(() => remover.result.current.mutateAsync(videoId));
		expect(requests.at(-1)).toMatchObject({
			path: `/api/videos/${videoId}/delete`,
			method: "POST",
		});
		expect(queryClient.getQueryData(videoKeys.detail(videoId))).toBeUndefined();
		expect(queryClient.getQueryData(jobKeys.detail(jobId))).toBeUndefined();
	});
});

describe("consent", () => {
	it("loads the policy", async () => {
		handler = () => Response.json(CONSENT_POLICY);
		const { wrapper } = setup();
		const policy = renderHook(() => useConsentPolicyQuery(), { wrapper });
		await waitFor(() =>
			expect(policy.result.current.data).toEqual(CONSENT_POLICY),
		);
	});

	it("grants, attaches evidence, and withdraws", async () => {
		const { wrapper, queryClient } = setup();
		queryClient.setQueryData(videoKeys.detail(videoId), {
			video,
			consent: null,
		});
		handler = ({ path }) =>
			path.endsWith("/withdraw")
				? new Response(null, { status: 204 })
				: Response.json({ consent }, { status: 201 });

		const grant = renderHook(() => useGrantConsentMutation(videoId), {
			wrapper,
		});
		const input = {
			policyVersion: CONSENT_POLICY.version,
			scopes: ["vitals" as const],
			method: "self" as const,
			attestedByOwner: true as const,
		};
		await act(async () => {
			expect(await grant.result.current.mutateAsync(input)).toEqual(consent);
		});
		expect(requests.at(-1)).toMatchObject({
			path: `/api/videos/${videoId}/consent`,
			method: "POST",
		});
		expect(JSON.parse(String(requests.at(-1)?.init?.body))).toEqual(input);
		expect(
			queryClient.getQueryState(videoKeys.detail(videoId))?.isInvalidated,
		).toBe(true);

		const evidence = renderHook(() => useUploadEvidenceMutation(videoId), {
			wrapper,
		});
		const pdf = new File(["%PDF"], "consent.pdf", { type: "application/pdf" });
		await act(() => evidence.result.current.mutateAsync(pdf));
		expect(requests.at(-1)?.path).toBe(
			`/api/videos/${videoId}/consent/evidence`,
		);
		expect(
			new Headers(requests.at(-1)?.init?.headers).get("Content-Type"),
		).toBe("application/pdf");
		await act(() =>
			evidence.result.current.mutateAsync(new File(["x"], "scan")),
		);
		expect(
			new Headers(requests.at(-1)?.init?.headers).get("Content-Type"),
		).toBe("application/octet-stream");

		const withdraw = renderHook(() => useWithdrawConsentMutation(videoId), {
			wrapper,
		});
		await act(() => withdraw.result.current.mutateAsync());
		expect(requests.at(-1)?.path).toBe(
			`/api/videos/${videoId}/consent/withdraw`,
		);
		expect(queryClient.getQueryData(videoKeys.detail(videoId))).toBeUndefined();
	});
});

describe("jobs", () => {
	it("knows which statuses are final", () => {
		expect(
			(["queued", "running", "succeeded", "failed", "canceled"] as const).map(
				isTerminalJobStatus,
			),
		).toEqual([false, false, true, true, true]);
	});

	it("loads jobs, a job, and results", async () => {
		handler = ({ path }) => {
			if (path.endsWith("/analyses")) {
				return Response.json({ jobs: [job("queued")] });
			}
			if (path.endsWith("/results")) return Response.json({ results: [] });
			return Response.json({ job: job("succeeded") });
		};
		const { wrapper } = setup();
		const list = renderHook(() => useJobsQuery(videoId), { wrapper });
		await waitFor(() => expect(list.result.current.data).toHaveLength(1));
		const detail = renderHook(() => useJobQuery(jobId), { wrapper });
		await waitFor(() =>
			expect(detail.result.current.data?.status).toBe("succeeded"),
		);
		const results = renderHook(() => useResultsQuery(jobId), { wrapper });
		await waitFor(() => expect(results.result.current.data).toEqual([]));
	});

	it("keeps polling a job until it finishes", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		try {
			let status: JobDetail["status"] = "running";
			handler = (request) =>
				request.path.endsWith("/results")
					? Response.json({ results: [] })
					: Response.json({ job: job(status) });
			const { wrapper } = setup();
			const detail = renderHook(() => useJobQuery(jobId), { wrapper });
			await waitFor(() =>
				expect(detail.result.current.data?.status).toBe("running"),
			);
			const { result: results } = renderHook(() => useResultsQuery(jobId), {
				wrapper,
			});
			await waitFor(() => expect(results.current.isFetched).toBe(true));
			const resultsBefore = results.current.dataUpdatedAt;
			status = "succeeded";
			await act(() => vi.advanceTimersByTimeAsync(5100));
			await waitFor(() =>
				expect(detail.result.current.data?.status).toBe("succeeded"),
			);
			// 通知（SSE）が無くても、終了を検知したら結果を取り直す。
			await waitFor(() =>
				expect(results.current.dataUpdatedAt).toBeGreaterThan(resultsBefore),
			);
			const count = requests.length;
			await act(() => vi.advanceTimersByTimeAsync(11000));
			expect(requests.length).toBe(count);
		} finally {
			vi.useRealTimers();
		}
	});

	it("creates and cancels jobs", async () => {
		const { wrapper, queryClient } = setup();
		handler = ({ path }) =>
			Response.json({
				job: job(path.endsWith("/cancel") ? "canceled" : "queued"),
			});
		const create = renderHook(() => useCreateJobMutation(videoId), { wrapper });
		await act(() => create.result.current.mutateAsync({ language: "ja" }));
		expect(requests.at(-1)).toMatchObject({
			path: `/api/videos/${videoId}/analyses`,
			method: "POST",
		});
		expect(queryClient.getQueryData(jobKeys.detail(jobId))).toEqual(
			job("queued"),
		);

		const cancel = renderHook(() => useCancelJobMutation(jobId), { wrapper });
		await act(() => cancel.result.current.mutateAsync());
		expect(requests.at(-1)?.path).toBe(`/api/analyses/${jobId}/cancel`);
		expect(queryClient.getQueryData(jobKeys.detail(jobId))).toEqual(
			job("canceled"),
		);
	});

	it("applies job events to the cache and ignores malformed ones", () => {
		const { queryClient } = setup();
		expect(applyJobEvent(queryClient, jobId, "{")).toBeNull();
		expect(applyJobEvent(queryClient, jobId, '{"id":1}')).toBeNull();
		expect(
			applyJobEvent(
				queryClient,
				jobId,
				JSON.stringify({ ...job("running"), id: "other" }),
			),
		).toBeNull();
		expect(queryClient.getQueryData(jobKeys.detail(jobId))).toBeUndefined();

		const running = applyJobEvent(
			queryClient,
			jobId,
			JSON.stringify(job("running")),
		);
		expect(running?.status).toBe("running");
		expect(queryClient.getQueryData(jobKeys.detail(jobId))).toEqual(
			job("running"),
		);
	});

	it("subscribes to job events and closes on a final state", () => {
		const { wrapper, queryClient } = setup();
		const disabled = renderHook(() => useJobEvents(jobId, false), { wrapper });
		expect(events.open).not.toHaveBeenCalled();
		disabled.unmount();

		const hook = renderHook(() => useJobEvents(jobId), { wrapper });
		expect(events.open).toHaveBeenCalledWith(`/api/analyses/${jobId}/events`);
		act(() => events.emit(JSON.stringify(job("running"))));
		expect(events.close).not.toHaveBeenCalled();
		act(() => events.emit(JSON.stringify(job("succeeded"))));
		expect(events.close).toHaveBeenCalledTimes(1);
		expect(queryClient.getQueryData(jobKeys.detail(jobId))).toEqual(
			job("succeeded"),
		);
		hook.unmount();
		expect(events.close).toHaveBeenCalledTimes(2);
	});
});

describe("artifacts", () => {
	it("builds artifact URLs", () => {
		expect(artifactUrl(jobId, "vitals", "debug/roi overlay.jpg")).toBe(
			`/api/analyses/${jobId}/artifacts/vitals/debug/roi%20overlay.jpg`,
		);
	});

	it("loads JSON and text artifacts only when a path is known", async () => {
		handler = ({ path }) =>
			path.endsWith(".md")
				? new Response("# 計測")
				: Response.json({ version: 1 });
		const { wrapper } = setup();
		const schema = z.object({ version: z.literal(1) });

		const idle = renderHook(
			() => useArtifactJson(jobId, "faceparts", null, schema),
			{ wrapper },
		);
		const off = renderHook(
			() => useArtifactText(jobId, "faceparts", "a.md", { enabled: false }),
			{ wrapper },
		);
		expect(idle.result.current.fetchStatus).toBe("idle");
		expect(off.result.current.fetchStatus).toBe("idle");
		expect(requests).toHaveLength(0);

		const json = renderHook(
			() => useArtifactJson(jobId, "faceparts", "spec.json", schema),
			{ wrapper },
		);
		await waitFor(() =>
			expect(json.result.current.data).toEqual({ version: 1 }),
		);
		const text = renderHook(
			() => useArtifactText(jobId, "faceparts", "modeling-brief.md"),
			{ wrapper },
		);
		await waitFor(() => expect(text.result.current.data).toBe("# 計測"));
		const missing = renderHook(
			() => useArtifactText(jobId, "faceparts", undefined),
			{ wrapper },
		);
		expect(missing.result.current.fetchStatus).toBe("idle");
	});
});
