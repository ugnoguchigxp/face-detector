import { describe, expect, it } from "vitest";
import {
	createWorkerId,
	DEFAULT_API_URL,
	DEFAULT_WORKER_TOKEN,
	loadConfig,
} from "./config";

describe("loadConfig", () => {
	it("未設定・空白は既定値、設定があれば前後の空白を除いて使う", () => {
		expect(loadConfig({})).toEqual({
			apiUrl: DEFAULT_API_URL,
			workerToken: DEFAULT_WORKER_TOKEN,
		});
		expect(loadConfig({ API_URL: "  ", WORKER_TOKEN: "" })).toEqual({
			apiUrl: DEFAULT_API_URL,
			workerToken: DEFAULT_WORKER_TOKEN,
		});
		expect(
			loadConfig({ API_URL: " http://api:3000 ", WORKER_TOKEN: " tok " }),
		).toEqual({ apiUrl: "http://api:3000", workerToken: "tok" });
	});

	it("既定の API は契約 §12 のとおり", () => {
		expect(DEFAULT_API_URL).toBe("http://127.0.0.1:5173");
	});
});

describe("createWorkerId", () => {
	it("runner-<ホスト名>-<乱数> の形になり、呼ぶたびに変わる", () => {
		expect(createWorkerId("host", () => "abcd")).toBe("runner-host-abcd");
		const a = createWorkerId("host");
		const b = createWorkerId("host");
		expect(a).toMatch(/^runner-host-[0-9a-f]{8}$/);
		expect(a).not.toBe(b);
	});
});
