import type { ZodType } from "zod";
import {
	ApiResponseFormatError,
	ApiStatusError,
	apiFetch,
	parseErrorMessage,
} from "../api";

// web/src/data/ の中だけで使う。画面は hook と関数（index.ts）を使い、fetch を直接書かない。

export function apiPath(...segments: string[]): string {
	return `/api/${segments.map(encodeURIComponent).join("/")}`;
}

async function ensureOk(response: Response): Promise<Response> {
	if (!response.ok) {
		throw new ApiStatusError(
			response.status,
			await parseErrorMessage(response),
		);
	}
	return response;
}

export function parseWith<T>(schema: ZodType<T>, body: unknown): T {
	const result = schema.safeParse(body);
	if (!result.success) throw new ApiResponseFormatError();
	return result.data;
}

async function readJson<T>(response: Response, schema: ZodType<T>): Promise<T> {
	const body: unknown = await response.json().catch(() => {
		throw new ApiResponseFormatError();
	});
	return parseWith(schema, body);
}

export async function getJson<T>(
	path: string,
	schema: ZodType<T>,
	signal?: AbortSignal,
): Promise<T> {
	return readJson(await ensureOk(await apiFetch(path, { signal })), schema);
}

export async function getText(
	path: string,
	signal?: AbortSignal,
): Promise<string> {
	return (await ensureOk(await apiFetch(path, { signal }))).text();
}

export async function postJson<T>(
	path: string,
	body: unknown,
	schema: ZodType<T>,
): Promise<T> {
	const response = await apiFetch(path, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	return readJson(await ensureOk(response), schema);
}

export async function postBytes<T>(
	path: string,
	body: Blob,
	headers: Record<string, string>,
	schema: ZodType<T>,
): Promise<T> {
	const response = await apiFetch(path, { method: "POST", headers, body });
	return readJson(await ensureOk(response), schema);
}

/** 本文なしの POST。応答の本文は読まない（204）。 */
export async function postEmpty(path: string): Promise<void> {
	await ensureOk(await apiFetch(path, { method: "POST" }));
}
