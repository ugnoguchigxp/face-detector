import { describe, expect, it, vi } from "vitest";
import type { StageResult } from "../../shared/schemas/stage-result.schema";
import {
	ApiError,
	createApiClient,
	type FetchLike,
	InvalidResponseError,
	isLeaseLost,
	NetworkError,
} from "./api-client";

const claimed = {
	id: "j1",
	videoId: "v1",
	videoPath: "/d/v.mp4",
	jobDir: "/d/jobs/j1",
	dataDir: "/d",
	modelsDir: "/d/models",
	scopes: ["speech"],
	stages: ["prepare", "speech"],
	subjectHint: null,
	language: "auto",
};

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});

function build(responses: (Response | Error)[], retries = 3) {
	const queue = [...responses];
	const calls: { url: string; init: RequestInit }[] = [];
	const fetchFake: FetchLike = async (url, init) => {
		calls.push({ url, init: init ?? {} });
		const next = queue.shift();
		if (next === undefined) throw new Error("no more responses");
		if (next instanceof Error) throw next;
		return next;
	};
	const sleep = vi.fn(async () => {});
	const client = createApiClient({
		baseUrl: "http://api.test/",
		token: "tok",
		fetch: fetchFake,
		sleep,
		retries,
		retryDelayMs: 7,
	});
	return { client, calls, sleep };
}

const okResult = { stage: "prepare", status: "ok" } as unknown as StageResult;

describe("claim", () => {
	it("200 でジョブを返し、認証ヘッダーと URL を正しく付ける", async () => {
		const { client, calls } = build([json({ job: claimed })]);
		await expect(client.claim("w1")).resolves.toEqual(claimed);
		expect(calls[0]?.url).toBe("http://api.test/api/internal/jobs/claim");
		expect(calls[0]?.init.method).toBe("POST");
		expect(calls[0]?.init.headers).toMatchObject({
			Authorization: "Bearer tok",
			"Content-Type": "application/json",
		});
		expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ workerId: "w1" });
	});

	it("204 は null", async () => {
		const { client } = build([new Response(null, { status: 204 })]);
		await expect(client.claim("w1")).resolves.toBeNull();
	});

	it("形の違う応答は InvalidResponseError", async () => {
		const { client } = build([json({ job: { id: 1 } }), json("nope")]);
		await expect(client.claim("w1")).rejects.toBeInstanceOf(
			InvalidResponseError,
		);
		await expect(client.claim("w1")).rejects.toBeInstanceOf(
			InvalidResponseError,
		);
	});

	it("401 と本文が JSON でない失敗は ApiError", async () => {
		const { client } = build([
			json({ message: "Unauthorized" }, 401),
			new Response("<html>", { status: 502 }),
			json({ other: 1 }, 400),
			json(null, 400),
		]);
		await expect(client.claim("w1")).rejects.toMatchObject({
			status: 401,
			message: "Unauthorized",
		});
		await expect(client.claim("w1")).rejects.toMatchObject({
			status: 502,
			message: "http_502",
		});
		await expect(client.claim("w1")).rejects.toMatchObject({
			message: "http_400",
		});
		await expect(client.claim("w1")).rejects.toMatchObject({
			message: "http_400",
		});
	});

	it("接続できないときは NetworkError（Error 以外でも）", async () => {
		const { client } = build([new Error("ECONNREFUSED")]);
		await expect(client.claim("w1")).rejects.toMatchObject({
			name: "NetworkError",
			message: "ECONNREFUSED",
		});
		const fetchFake: FetchLike = async () => {
			throw "text";
		};
		const other = createApiClient({
			baseUrl: "http://x",
			token: "t",
			fetch: fetchFake,
			sleep: async () => {},
			retries: 0,
			retryDelayMs: 0,
		});
		await expect(other.claim("w1")).rejects.toMatchObject({ message: "text" });
	});
});

describe("heartbeat", () => {
	it("進捗つきで送り、cancelRequested を返す", async () => {
		const { client, calls } = build([json({ cancelRequested: true })]);
		await expect(
			client.heartbeat("j 1", "w1", {
				stage: "prepare",
				progress: 0.5,
				note: "n",
			}),
		).resolves.toEqual({ cancelRequested: true });
		expect(calls[0]?.url).toBe(
			"http://api.test/api/internal/jobs/j%201/heartbeat",
		);
		expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
			workerId: "w1",
			stage: "prepare",
			progress: 0.5,
			note: "n",
		});
	});

	it("形の違う応答・本文なしは InvalidResponseError。再送はしない", async () => {
		const { client, calls } = build([
			json({ cancelRequested: "yes" }),
			new Response("not json", { status: 200 }),
			json({ message: "boom" }, 500),
		]);
		await expect(client.heartbeat("j", "w", {})).rejects.toBeInstanceOf(
			InvalidResponseError,
		);
		await expect(client.heartbeat("j", "w", {})).rejects.toBeInstanceOf(
			InvalidResponseError,
		);
		await expect(client.heartbeat("j", "w", {})).rejects.toBeInstanceOf(
			ApiError,
		);
		expect(calls).toHaveLength(3);
	});
});

describe("submitResult", () => {
	it("結果を送る", async () => {
		const { client, calls } = build([new Response(null, { status: 204 })]);
		await client.submitResult("j1", "w1", "prepare", okResult);
		expect(calls[0]?.url).toBe(
			"http://api.test/api/internal/jobs/j1/stages/prepare/result",
		);
		expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
			workerId: "w1",
			result: okResult,
		});
	});

	it("一時的な失敗（5xx・接続エラー）は間隔を空けて 3 回まで再送する", async () => {
		const ok = new Response(null, { status: 204 });
		const { client, calls, sleep } = build([
			json({ message: "x" }, 503),
			new Error("reset"),
			json({ message: "x" }, 500),
			ok,
		]);
		await client.submitResult("j1", "w1", "prepare", okResult);
		expect(calls).toHaveLength(4);
		expect(sleep).toHaveBeenCalledTimes(3);
		expect(sleep).toHaveBeenCalledWith(7);
	});

	it("再送を使い切ったら最後の失敗を投げる", async () => {
		const { client, calls } = build([
			json({ message: "a" }, 500),
			json({ message: "b" }, 500),
			json({ message: "c" }, 500),
			json({ message: "d" }, 500),
		]);
		await expect(
			client.submitResult("j1", "w1", "prepare", okResult),
		).rejects.toMatchObject({ status: 500, message: "d" });
		expect(calls).toHaveLength(4);
	});

	it("409 not_owner と 422 は再送しない", async () => {
		const { client, calls } = build([
			json({ message: "not_owner" }, 409),
			json({ message: "invalid_result" }, 422),
		]);
		await expect(
			client.submitResult("j1", "w1", "prepare", okResult),
		).rejects.toSatisfy(isLeaseLost);
		await expect(
			client.submitResult("j1", "w1", "prepare", okResult),
		).rejects.toMatchObject({ status: 422 });
		expect(calls).toHaveLength(2);
	});
});

describe("complete", () => {
	it("error の有無で本文が変わる / 一時的な失敗は再送する", async () => {
		const { client, calls, sleep } = build([
			new Response(null, { status: 204 }),
			json({ message: "x" }, 500),
			new Response(null, { status: 204 }),
		]);
		await client.complete("j1", "w1", "succeeded");
		await client.complete("j1", "w1", "failed", "runner_stopped");
		expect(calls[0]?.url).toBe("http://api.test/api/internal/jobs/j1/complete");
		expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
			workerId: "w1",
			status: "succeeded",
		});
		expect(JSON.parse(String(calls[2]?.init.body))).toEqual({
			workerId: "w1",
			status: "failed",
			error: "runner_stopped",
		});
		expect(sleep).toHaveBeenCalledTimes(1);
	});
});

describe("isLeaseLost", () => {
	it("404 と 409 not_owner だけが貸し出しの喪失", () => {
		expect(isLeaseLost(new ApiError(404, "Not Found"))).toBe(true);
		expect(isLeaseLost(new ApiError(409, "not_owner"))).toBe(true);
		expect(isLeaseLost(new ApiError(409, "already_finished"))).toBe(false);
		expect(isLeaseLost(new ApiError(500, "x"))).toBe(false);
		expect(isLeaseLost(new NetworkError("x"))).toBe(false);
		expect(isLeaseLost("x")).toBe(false);
	});
});
