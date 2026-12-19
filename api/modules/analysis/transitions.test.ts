import { describe, expect, it } from "vitest";
import { jobStatusSchema } from "../../../shared/schemas/job.schema";
import {
	canTransition,
	isTerminal,
	JOB_EVENTS,
	nextJobStatus,
	TERMINAL_STATUSES,
} from "./transitions";

const STATUSES = jobStatusSchema.options;

// 許される (状態, 出来事) → 次の状態。これ以外はすべて拒否される。
const ALLOWED: Record<string, string> = {
	"queued/claim": "running",
	"queued/reject_before_claim": "failed",
	"queued/request_cancel": "canceled",
	"running/heartbeat": "running",
	"running/request_cancel": "running",
	"running/finish_succeeded": "succeeded",
	"running/finish_failed": "failed",
	"running/finish_canceled": "canceled",
	"running/expire": "failed",
};

describe("nextJobStatus", () => {
	for (const status of STATUSES) {
		for (const event of JOB_EVENTS) {
			const expected = ALLOWED[`${status}/${event}`] ?? null;
			it(`${status} + ${event} -> ${expected ?? "rejected"}`, () => {
				expect(nextJobStatus(status, event)).toBe(expected);
			});
		}
	}
});

describe("canTransition", () => {
	const reachable = new Set(
		Object.entries(ALLOWED).map(([key, to]) => `${key.split("/")[0]}->${to}`),
	);
	for (const from of STATUSES) {
		for (const to of STATUSES) {
			const expected = reachable.has(`${from}->${to}`);
			it(`${from} -> ${to} is ${expected ? "allowed" : "rejected"}`, () => {
				expect(canTransition(from, to)).toBe(expected);
			});
		}
	}

	it("never leaves a terminal state", () => {
		for (const from of TERMINAL_STATUSES) {
			for (const to of STATUSES) expect(canTransition(from, to)).toBe(false);
		}
	});
});

describe("isTerminal", () => {
	it("is true only for finished statuses", () => {
		expect(STATUSES.filter(isTerminal)).toEqual([
			"succeeded",
			"failed",
			"canceled",
		]);
	});
});
