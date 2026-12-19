import { expect, it, vi } from "vitest";

it("import しただけではランナーを起動しない（入口は import.meta.main のときだけ）", async () => {
	const fetchSpy = vi.fn();
	vi.stubGlobal("fetch", fetchSpy);
	await import("./main");
	expect(fetchSpy).not.toHaveBeenCalled();
	vi.unstubAllGlobals();
});
