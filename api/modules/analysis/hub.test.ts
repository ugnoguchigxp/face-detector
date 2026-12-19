import { describe, expect, it, vi } from "vitest";
import type { JobDetail } from "../../../shared/schemas/job.schema";
import { createJobHub } from "./hub";

const job = { id: "j" } as unknown as JobDetail;

describe("job hub", () => {
	it("delivers to subscribers of the job only and forgets empty jobs", () => {
		const hub = createJobHub();
		const a = vi.fn();
		const b = vi.fn();
		const unsubscribeA = hub.subscribe("j", a);
		hub.subscribe("other", b);
		hub.publish("j", job);
		expect(a).toHaveBeenCalledWith(job);
		expect(b).not.toHaveBeenCalled();
		expect(hub.has("j")).toBe(true);

		unsubscribeA();
		unsubscribeA();
		expect(hub.has("j")).toBe(false);
		expect(hub.size()).toBe(1);
		hub.publish("j", job);
		expect(a).toHaveBeenCalledTimes(1);
	});

	it("keeps the table while another subscriber remains", () => {
		const hub = createJobHub();
		const first = hub.subscribe("j", vi.fn());
		hub.subscribe("j", vi.fn());
		first();
		expect(hub.has("j")).toBe(true);
	});

	it("keeps delivering when one listener throws", () => {
		const hub = createJobHub();
		const good = vi.fn();
		hub.subscribe("j", () => {
			throw new Error("broken listener");
		});
		hub.subscribe("j", good);
		hub.publish("j", job);
		expect(good).toHaveBeenCalledTimes(1);
	});
});
