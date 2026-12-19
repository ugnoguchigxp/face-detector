import { createHash, timingSafeEqual } from "node:crypto";
import { createMiddleware } from "hono/factory";
import { HttpError } from "../app/http-error";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** 内部 API（ランナー専用）。`Authorization: Bearer <WORKER_TOKEN>` を検査する。 */
export const requireWorkerToken = (workerToken: string) => {
	const expected = digest(workerToken);
	return createMiddleware(async (c, next) => {
		const header = c.req.header("Authorization") ?? "";
		const token = header.startsWith("Bearer ")
			? header.slice("Bearer ".length).trim()
			: "";
		if (!token || !timingSafeEqual(digest(token), expected)) {
			throw new HttpError(401, "Unauthorized");
		}
		await next();
	});
};
