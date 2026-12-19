import { Hono } from "hono";
import { HttpError } from "../app/http-error";
import { TEST_OWNER_ID } from "./test-db";

/** ルート単体の試験用。ログイン済みの利用者と、本体と同じ HttpError の変換を付ける。 */
export function createRouteTestApp<T extends Hono>(
	route: T,
	options: { userId?: string | null; basePath?: string } = {},
) {
	const app = new Hono();
	app.onError((error, c) => {
		if (error instanceof HttpError) {
			return c.json({ message: error.message }, error.status as 400);
		}
		return c.json({ message: "unexpected" }, 500);
	});
	if (options.userId !== null) {
		app.use("*", async (c, next) => {
			c.set("authUser", {
				userId: options.userId ?? TEST_OWNER_ID,
				email: "test@example.com",
				role: "member",
			});
			await next();
		});
	}
	app.route(options.basePath ?? "/", route);
	return app;
}
