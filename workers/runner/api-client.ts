import {
	type ClaimedJob,
	claimResponseSchema,
	heartbeatResponseSchema,
} from "../../shared/schemas/job.schema";
import type { StageResult } from "../../shared/schemas/stage-result.schema";
import type { StageName } from "../../shared/schemas/stages";

// 内部 API（契約 §8 の 18〜21 番）を呼ぶ関数。`fetch` と待機は引数で受け取る。

export type FetchLike = (
	input: string,
	init?: RequestInit,
) => Promise<Response>;

/** API が 4xx / 5xx を返した。 */
export class ApiError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.name = "ApiError";
		this.status = status;
	}
}

/** API に接続できなかった（ネットワークの失敗）。 */
export class NetworkError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "NetworkError";
	}
}

/** 応答が契約の形ではなかった。 */
export class InvalidResponseError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "InvalidResponseError";
	}
}

/** 貸し出しを失った（409 not_owner）か、ジョブが無くなった（404）。 */
/** サーバーが、送った結果の中身を受け付けなかった（422）。送り直しても通らない。 */
export function isRejectedResult(error: unknown): error is ApiError {
	return error instanceof ApiError && error.status === 422;
}

export function isLeaseLost(error: unknown): boolean {
	if (!(error instanceof ApiError)) return false;
	return (
		error.status === 404 ||
		(error.status === 409 && error.message === "not_owner")
	);
}

function isTransient(error: unknown): boolean {
	if (error instanceof NetworkError) return true;
	return error instanceof ApiError && error.status >= 500;
}

export type HeartbeatInput = {
	stage?: StageName;
	progress?: number;
	note?: string;
};

export type CompleteStatus = "succeeded" | "failed" | "canceled";

export type RunnerApi = {
	claim(workerId: string): Promise<ClaimedJob | null>;
	heartbeat(
		jobId: string,
		workerId: string,
		input: HeartbeatInput,
	): Promise<{ cancelRequested: boolean }>;
	submitResult(
		jobId: string,
		workerId: string,
		stage: StageName,
		result: StageResult,
	): Promise<void>;
	complete(
		jobId: string,
		workerId: string,
		status: CompleteStatus,
		error?: string,
	): Promise<void>;
};

export type ApiClientOptions = {
	baseUrl: string;
	token: string;
	fetch: FetchLike;
	/** 再送の前の待機。 */
	sleep: (ms: number) => Promise<void>;
	/** 再送の回数（最初の1回は含まない）。 */
	retries: number;
	retryDelayMs: number;
};

export function createApiClient(options: ApiClientOptions): RunnerApi {
	const base = `${options.baseUrl.replace(/\/+$/, "")}/api/internal`;

	async function call(path: string, body: unknown): Promise<Response> {
		let response: Response;
		try {
			response = await options.fetch(`${base}${path}`, {
				method: "POST",
				headers: {
					Authorization: `Bearer ${options.token}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify(body),
			});
		} catch (error) {
			throw new NetworkError(
				error instanceof Error ? error.message : String(error),
			);
		}
		if (response.ok) return response;
		let message = `http_${response.status}`;
		try {
			const payload: unknown = await response.json();
			if (
				typeof payload === "object" &&
				payload !== null &&
				"message" in payload &&
				typeof payload.message === "string"
			) {
				message = payload.message;
			}
		} catch {
			// 本文が JSON でなければ、状態コードだけを使う。
		}
		throw new ApiError(response.status, message);
	}

	/** 一時的な失敗（接続できない・5xx）だけを、間隔を空けて再送する。 */
	async function callWithRetry(path: string, body: unknown): Promise<void> {
		for (let attempt = 0; ; attempt++) {
			try {
				await call(path, body);
				return;
			} catch (error) {
				if (attempt >= options.retries || !isTransient(error)) throw error;
				await options.sleep(options.retryDelayMs);
			}
		}
	}

	return {
		async claim(workerId) {
			const response = await call("/jobs/claim", { workerId });
			if (response.status === 204) return null;
			const parsed = claimResponseSchema.safeParse(await readJson(response));
			if (!parsed.success) {
				throw new InvalidResponseError("claim: unexpected response");
			}
			return parsed.data.job;
		},
		async heartbeat(jobId, workerId, input) {
			const response = await call(
				`/jobs/${encodeURIComponent(jobId)}/heartbeat`,
				{ workerId, ...input },
			);
			const parsed = heartbeatResponseSchema.safeParse(
				await readJson(response),
			);
			if (!parsed.success) {
				throw new InvalidResponseError("heartbeat: unexpected response");
			}
			return parsed.data;
		},
		async submitResult(jobId, workerId, stage, result) {
			await callWithRetry(
				`/jobs/${encodeURIComponent(jobId)}/stages/${stage}/result`,
				{ workerId, result },
			);
		},
		async complete(jobId, workerId, status, error) {
			await callWithRetry(`/jobs/${encodeURIComponent(jobId)}/complete`, {
				workerId,
				status,
				...(error === undefined ? {} : { error }),
			});
		},
	};
}

async function readJson(response: Response): Promise<unknown> {
	try {
		return await response.json();
	} catch {
		return undefined;
	}
}
