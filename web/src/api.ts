import type { AppType } from "@api/app/hono";
import type {
	AuthResponse,
	AuthSessionUser,
	LoginInput,
} from "@shared/schemas/auth.schema";
import type { ProtectedProfileResponse } from "@shared/schemas/protected.schema";
import {
	type QueryClient,
	type UseMutationOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { hc } from "hono/client";
import type { ZodType } from "zod";

export type AuthUser = AuthSessionUser;
export type LoginParams = LoginInput & {
	redirectTo?: string;
};
export type LoginResponse = AuthResponse;

export class ApiStatusError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
		this.name = "ApiStatusError";
	}
}

export class ApiResponseFormatError extends Error {
	constructor() {
		super("Invalid API response.");
		this.name = "ApiResponseFormatError";
	}
}

export const UNAUTHORIZED_EVENT_NAME = "hono-standard:unauthorized";
export const authMeQueryKey = ["auth", "me"] as const;
export const protectedProfileQueryKey = ["protected", "profile"] as const;

type LoginMutationOptions = Omit<
	UseMutationOptions<LoginResponse, Error, LoginParams>,
	"mutationFn"
>;

type LogoutMutationOptions = Omit<
	UseMutationOptions<void, Error, void>,
	"mutationFn"
>;

let lastUnauthorizedEventAt = 0;

const notifyUnauthorized = () => {
	if (typeof window === "undefined") return;
	const now = Date.now();
	if (now - lastUnauthorizedEventAt < 500) return;
	lastUnauthorizedEventAt = now;
	window.dispatchEvent(new Event(UNAUTHORIZED_EVENT_NAME));
};

const getRequestPath = (input: RequestInfo | URL): string => {
	const url =
		input instanceof Request
			? input.url
			: input instanceof URL
				? input.href
				: input.toString();
	const base =
		typeof window === "undefined" ? "http://localhost" : window.location.origin;
	return new URL(url, base).pathname;
};

const isAuthPath = (path: string): boolean => path.startsWith("/api/auth/");

const canRetryWithRefresh = (path: string): boolean =>
	path === "/api/auth/me" || !isAuthPath(path);

let refreshPromise: Promise<boolean> | undefined;
let sessionVersion = 0;

const browserLocks = () =>
	typeof window === "undefined" ? undefined : globalThis.navigator?.locks;

async function withSessionLock<T>(operation: () => Promise<T>): Promise<T> {
	const locks = browserLocks();
	return locks
		? await locks.request("hono-standard:session", operation)
		: await operation();
}

function refreshSession(): Promise<boolean> {
	// Without a cross-tab lock, require sign-in instead of racing token rotation.
	if (typeof window !== "undefined" && !browserLocks()) {
		return Promise.resolve(false);
	}
	if (!refreshPromise) {
		refreshPromise = withSessionLock(async () => {
			if (browserLocks()) {
				// A different tab may have restored the cookie while we waited.
				const current = await fetch("/api/auth/me", {
					credentials: "include",
				});
				if (current.ok) return true;
				if (current.status !== 401) {
					throw new ApiStatusError(
						current.status,
						await parseErrorMessage(current),
					);
				}
			}
			const response = await fetch("/api/auth/refresh", {
				method: "POST",
				credentials: "include",
			});
			if (!response.ok && response.status !== 401) {
				throw new ApiStatusError(
					response.status,
					await parseErrorMessage(response),
				);
			}
			return response.ok;
		})
			.then((restored) => {
				if (restored) sessionVersion += 1;
				return restored;
			})
			.finally(() => {
				refreshPromise = undefined;
			});
	}
	return refreshPromise;
}

const shouldNotifyUnauthorized = (path: string): boolean => !isAuthPath(path);

const parseErrorMessage = async (
	response: Pick<Response, "status" | "json">,
): Promise<string> => {
	let message = `Request failed: ${response.status}`;
	try {
		const data = (await response.json()) as { message?: string };
		if (typeof data?.message === "string" && data.message)
			message = data.message;
	} catch {
		// Non-JSON error responses keep the status-derived message.
	}
	return message;
};

const customFetch = async (
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<Response> => {
	const headers = new Headers(init?.headers);
	const requestPath = getRequestPath(input);

	const execute = () =>
		fetch(input, {
			...init,
			headers,
			credentials: "include",
		});

	const requestSessionVersion = sessionVersion;
	let response = await execute();
	init?.signal?.throwIfAborted();
	if (response.status === 401 && canRetryWithRefresh(requestPath)) {
		// Share rotation across concurrent requests, including late 401 responses.
		if (requestSessionVersion !== sessionVersion || (await refreshSession())) {
			init?.signal?.throwIfAborted();
			response = await execute();
		}
	}
	init?.signal?.throwIfAborted();

	if (response.status === 401 && shouldNotifyUnauthorized(requestPath)) {
		notifyUnauthorized();
	}
	return response;
};

/** ログインの更新（401 時の再試行）付きの fetch。web/src/data/ が使う。 */
export const apiFetch = customFetch;
export { parseErrorMessage };

const client = hc<AppType>("/api", {
	fetch: customFetch,
});

async function parseJsonResponse<T>(
	response: Pick<Response, "ok" | "status" | "json">,
	getSchema: () => Promise<ZodType<T>>,
): Promise<T> {
	if (!response.ok) {
		throw new ApiStatusError(
			response.status,
			await parseErrorMessage(response),
		);
	}
	const body: unknown = await response.json().catch((error: unknown) => {
		if (error instanceof SyntaxError) throw new ApiResponseFormatError();
		throw error;
	});
	const schema = await getSchema();
	const result = schema.safeParse(body);
	if (!result.success) throw new ApiResponseFormatError();
	return result.data;
}

const authResponseValidator = async () =>
	(await import("../../shared/schemas/auth.schema")).authResponseSchema;

export async function login(params: LoginParams): Promise<LoginResponse> {
	return withSessionLock(async () => {
		const response = await client.auth.login.$post({
			json: {
				email: params.email,
				password: params.password,
			},
		});
		if (response.ok) sessionVersion += 1;
		return parseJsonResponse(response, authResponseValidator);
	});
}

export async function logout(): Promise<void> {
	return withSessionLock(async () => {
		const response = await client.auth.logout.$post();
		await parseJsonResponse(
			response,
			async () =>
				(await import("../../shared/schemas/auth.schema")).logoutResponseSchema,
		);
		sessionVersion += 1;
	});
}

export async function fetchMe({
	signal,
}: {
	signal?: AbortSignal;
} = {}): Promise<AuthUser | null> {
	const rawResponse = await client.auth.me.$get(undefined, {
		init: { signal },
	});
	if (rawResponse.status === 401) return null;

	const response = await parseJsonResponse(rawResponse, authResponseValidator);
	return response.user;
}

export type ProtectedProfile = ProtectedProfileResponse["profile"];

export async function fetchProtectedProfile({
	signal,
}: {
	signal?: AbortSignal;
} = {}): Promise<ProtectedProfile> {
	const response = await parseJsonResponse(
		await client.protected.profile.$get(undefined, { init: { signal } }),
		async () =>
			(await import("../../shared/schemas/protected.schema"))
				.protectedProfileResponseSchema,
	);
	return response.profile;
}

export function useCurrentUserQuery(enabled = true) {
	return useQuery<AuthUser | null, Error>({
		queryKey: authMeQueryKey,
		queryFn: fetchMe,
		enabled,
	});
}

export function useProtectedProfileQuery(userId?: string) {
	return useQuery<ProtectedProfile, Error>({
		queryKey: [...protectedProfileQueryKey, userId ?? null],
		queryFn: fetchProtectedProfile,
		enabled: Boolean(userId),
	});
}

const sessionScopedQueryRoots = new Set([
	"protected",
	"videos",
	"analyses",
	"artifacts",
]);

function isSessionScopedQuery(queryKey: readonly unknown[]): boolean {
	return sessionScopedQueryRoots.has(String(queryKey[0]));
}

export async function setSessionUser(
	queryClient: QueryClient,
	user: AuthUser | null,
) {
	await queryClient.cancelQueries({
		predicate: (query) =>
			query.queryKey[0] === "auth" || isSessionScopedQuery(query.queryKey),
	});
	// 前の利用者のデータ（動画、同意、解析結果）を、次の利用者に見せない。
	queryClient.removeQueries({
		predicate: (query) => isSessionScopedQuery(query.queryKey),
	});
	queryClient.setQueryData(authMeQueryKey, user);
}

export function useLoginMutation(options?: LoginMutationOptions) {
	const queryClient = useQueryClient();
	return useMutation<LoginResponse, Error, LoginParams>({
		mutationFn: login,
		...options,
		onError: async (error, variables, onMutateResult, context) => {
			// A successful HTTP response may already have replaced the browser cookies.
			if (error instanceof ApiResponseFormatError) {
				await setSessionUser(queryClient, null);
			}
			await options?.onError?.(error, variables, onMutateResult, context);
		},
		onSuccess: async (response, variables, onMutateResult, context) => {
			await setSessionUser(queryClient, response.user);
			await options?.onSuccess?.(response, variables, onMutateResult, context);
		},
	});
}

export function useLogoutMutation(options?: LogoutMutationOptions) {
	const queryClient = useQueryClient();
	return useMutation<void, Error, void>({
		mutationFn: logout,
		...options,
		onSuccess: async (data, variables, onMutateResult, context) => {
			await setSessionUser(queryClient, null);
			await options?.onSuccess?.(data, variables, onMutateResult, context);
		},
	});
}
