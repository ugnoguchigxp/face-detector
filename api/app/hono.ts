import fs from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { cors } from "hono/cors";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { DbRuntime } from "../db";
import { createDbRuntime } from "../db";
import { requireAuth, requireRole } from "../middleware/auth";
import { createRequestLogger } from "../middleware/request-logger";
import { requireWorkerToken } from "../middleware/worker-auth";
import { createAnalysisService } from "../modules/analysis";
import type { AnalysisService } from "../modules/analysis/types";
import { AuthService } from "../modules/auth/auth.service";
import { createConsentService } from "../modules/consent";
import type { ConsentService } from "../modules/consent/types";
import { createMediaService } from "../modules/media";
import type { MediaService } from "../modules/media/types";
import { createAnalysesRoute } from "../routes/analyses.route";
import { createAuthRoute } from "../routes/auth.route";
import { createConsentsRoute } from "../routes/consents.route";
import { createHealthRoute } from "../routes/health.route";
import { createInternalJobsRoute } from "../routes/internal-jobs.route";
import { createProtectedRoute } from "../routes/protected.route";
import { createReadyRoute } from "../routes/ready.route";
import { createVideosRoute } from "../routes/videos.route";
import { type AppEnv, readAppEnv } from "./env";
import { HttpError } from "./http-error";
import { appContentSecurityPolicy } from "./security-headers";
import {
	createStructuredLogRecord,
	errorLogFields,
	writeStructuredLog,
} from "./structured-log";

export type AppDeps = {
	env: AppEnv;
	dbRuntime: DbRuntime;
	authService: AuthService;
	consent: ConsentService;
	analysis: AnalysisService;
	media: MediaService;
};

/** 解析まわりのサービスを、依存の順（同意 → 解析 → 動画）で生成する。 */
export function createDomainServices(env: AppEnv, dbRuntime: DbRuntime) {
	const db = dbRuntime.client;
	const consent = createConsentService({ db, env });
	const analysis = createAnalysisService({ db, env, consent });
	const media = createMediaService({ db, env, jobs: analysis });
	return { consent, analysis, media };
}

declare global {
	var __honoStandardRuntime__: Promise<AppDeps> | undefined;
}

export async function createDefaultAppDeps(): Promise<AppDeps> {
	const env = readAppEnv();
	const dbRuntime = createDbRuntime(env);
	const authService = new AuthService(dbRuntime.client, env);
	return {
		env,
		dbRuntime,
		authService,
		...createDomainServices(env, dbRuntime),
	};
}

export async function getAppRuntime(): Promise<AppDeps> {
	if (!globalThis.__honoStandardRuntime__) {
		globalThis.__honoStandardRuntime__ = createDefaultAppDeps().catch(
			(error) => {
				globalThis.__honoStandardRuntime__ = undefined;
				throw error;
			},
		);
	}
	return globalThis.__honoStandardRuntime__;
}

const distWebRoot = path.resolve(process.cwd(), "dist-web");
const distWebIndex = path.resolve(distWebRoot, "index.html");

export function createApiRoutes(deps: AppDeps) {
	const auth = requireAuth({ env: deps.env, authService: deps.authService });
	return new Hono()
		.route("/health", createHealthRoute())
		.route(
			"/ready",
			createReadyRoute(() => deps.dbRuntime.checkReady()),
		)
		.use(
			"/protected/*",
			requireAuth({
				env: deps.env,
				authService: deps.authService,
			}),
		)
		.use("/protected/admin", requireRole("admin"))
		.route("/protected", createProtectedRoute())
		.use(
			"/auth/me",
			requireAuth({
				env: deps.env,
				authService: deps.authService,
			}),
		)
		.route(
			"/auth",
			createAuthRoute({
				authService: deps.authService,
				env: deps.env,
			}),
		)
		.use("/videos/*", auth)
		.use("/consent-policy", auth)
		.use("/analyses/*", auth)
		.route(
			"/videos",
			createVideosRoute({ media: deps.media, consent: deps.consent }),
		)
		.route(
			"/",
			createConsentsRoute({ consent: deps.consent, media: deps.media }),
		)
		.route("/", createAnalysesRoute({ analysis: deps.analysis }))
		.use("/internal/*", requireWorkerToken(deps.env.workerToken))
		.route(
			"/internal/jobs",
			createInternalJobsRoute({ analysis: deps.analysis }),
		);
}

export function createApp(deps: AppDeps) {
	const app = new Hono();
	const useHttpsSecurityHeaders =
		deps.env.securityHeadersMode === "https" ||
		(deps.env.securityHeadersMode === "auto" && deps.env.secureCookie);
	const secureHeaderOptions = useHttpsSecurityHeaders
		? { contentSecurityPolicy: appContentSecurityPolicy }
		: {
				contentSecurityPolicy: appContentSecurityPolicy,
				crossOriginOpenerPolicy: false,
				originAgentCluster: false,
				strictTransportSecurity: false,
			};

	app.use("*", createRequestLogger());
	app.use("*", secureHeaders(secureHeaderOptions));
	app.use(
		"/api/*",
		cors({
			origin: (origin) => {
				if (!origin) return undefined;
				if (deps.env.corsOrigins.includes(origin)) return origin;
				return null;
			},
			credentials: true,
			allowMethods: ["GET", "POST", "OPTIONS"],
			allowHeaders: ["Content-Type", "Authorization", "Range", "X-Filename"],
		}),
	);
	app.use("/api/*", csrf());

	app.onError(async (error, c) => {
		if (error instanceof HttpError) {
			if (error.status >= 500) {
				writeStructuredLog(
					createStructuredLogRecord("error", "request_error", {
						requestId: c.get("requestId"),
						status: error.status,
						...errorLogFields(error),
					}),
				);
			}
			return c.json(
				{ message: error.message },
				error.status as
					| 400
					| 401
					| 403
					| 404
					| 409
					| 413
					| 415
					| 416
					| 422
					| 429
					| 500
					| 501,
			);
		}
		if (error instanceof HTTPException) {
			const response = error.getResponse();
			if (response.status >= 500) {
				writeStructuredLog(
					createStructuredLogRecord("error", "request_error", {
						requestId: c.get("requestId"),
						status: response.status,
						...errorLogFields(error),
					}),
				);
			}
			const message =
				(await response
					.clone()
					.text()
					.catch(() => "")) ||
				error.message ||
				response.statusText ||
				"Request failed";
			return c.json(
				{ message },
				error.status as
					| 400
					| 401
					| 403
					| 404
					| 409
					| 413
					| 415
					| 416
					| 422
					| 429
					| 500
					| 501,
			);
		}
		const message =
			deps.env.nodeEnv === "production"
				? "Internal server error"
				: error instanceof Error
					? error.message
					: "Internal server error";
		writeStructuredLog(
			createStructuredLogRecord("error", "request_error", {
				requestId: c.get("requestId"),
				status: 500,
				...errorLogFields(error),
			}),
		);
		return c.json({ message }, 500);
	});

	app.route("/api", createApiRoutes(deps));

	app.use("/assets/*", serveStatic({ root: "./dist-web" }));
	app.use("/favicon.ico", serveStatic({ root: "./dist-web" }));
	app.get("*", async (c) => {
		if (c.req.path.startsWith("/api/")) {
			return c.notFound();
		}
		try {
			const html = await fs.readFile(distWebIndex, "utf8");
			return c.html(html);
		} catch {
			return c.text(
				"Frontend is not built. Run `bun run build:web` or `bun run dev`.",
				404,
			);
		}
	});

	return app;
}

const runtime = await getAppRuntime();
const app = createApp(runtime);

export default app;
export type AppType = ReturnType<typeof createApiRoutes>;
