import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import type { z } from "zod";
import {
	consentGrantInputSchema,
	type consentResponseSchema,
} from "../../shared/schemas/consent.schema";
import { HttpError } from "../app/http-error";
import { getAuthContextUser } from "../modules/auth/context";
import type { ConsentService } from "../modules/consent/types";
import type { MediaService } from "../modules/media/types";

type ConsentsRouteDeps = { consent: ConsentService; media: MediaService };
type ConsentResponse = z.infer<typeof consentResponseSchema>;

/** 契約 §8 の 6〜9 番。`/api` の直下に登録する。 */
export function createConsentsRoute(deps: ConsentsRouteDeps) {
	return new Hono()
		.get("/consent-policy", (c) => c.json(deps.consent.policy()))
		.post(
			"/videos/:videoId/consent",
			zValidator("json", consentGrantInputSchema),
			async (c) => {
				const user = getAuthContextUser(c);
				const consent = await deps.consent.grant(
					user.userId,
					c.req.param("videoId"),
					c.req.valid("json"),
				);
				return c.json({ consent } satisfies ConsentResponse, 201);
			},
		)
		.post("/videos/:videoId/consent/evidence", async (c) => {
			const user = getAuthContextUser(c);
			const stream = c.req.raw.body;
			if (!stream) throw new HttpError(400, "Request body is required");
			const consent = await deps.consent.attachEvidence(
				user.userId,
				c.req.param("videoId"),
				{
					mediaType: (c.req.header("Content-Type") ?? "").split(";")[0].trim(),
					stream,
				},
			);
			return c.json({ consent } satisfies ConsentResponse);
		})
		.post("/videos/:videoId/consent/withdraw", async (c) => {
			// 同意の撤回 = 動画ごとの消去。同意の行は動画と一緒に消える。
			const user = getAuthContextUser(c);
			await deps.media.erase(
				user.userId,
				c.req.param("videoId"),
				"consent_withdrawn",
			);
			return c.body(null, 204);
		});
}
