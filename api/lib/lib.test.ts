import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HttpError } from "../app/http-error";
import { fileResponse, parseRange, resolveInside, sliceFile } from "./files";
import { assertStorageId, createStorage } from "./storage";

const videoId = "11111111-1111-4111-8111-111111111111";
const jobId = "22222222-2222-4222-8222-222222222222";

function status(run: () => unknown): number | undefined {
	try {
		run();
	} catch (error) {
		return error instanceof HttpError ? error.status : -1;
	}
	return undefined;
}

describe("storage", () => {
	it("builds every path under the video root", () => {
		const storage = createStorage("/tmp/fd-data");
		const root = storage.videoRoot(videoId);
		expect(root).toBe(`/tmp/fd-data/videos/${videoId}`);
		expect(storage.sourcePath(videoId, "mp4")).toBe(`${root}/source.mp4`);
		expect(storage.consentDir(videoId)).toBe(`${root}/consent`);
		expect(storage.evidencePath(videoId, "pdf")).toBe(
			`${root}/consent/evidence.pdf`,
		);
		expect(storage.jobDir(videoId, jobId)).toBe(`${root}/jobs/${jobId}`);
		expect(storage.stageDir(videoId, jobId, "vitals")).toBe(
			`${root}/jobs/${jobId}/stages/vitals`,
		);
		expect(storage.modelsDir).toBe("/tmp/fd-data/models");
		expect(storage.trashDir).toBe("/tmp/fd-data/trash");
		expect(path.isAbsolute(createStorage("data").dataDir)).toBe(true);
	});

	it("rejects ids that are not UUIDs", () => {
		expect(assertStorageId(videoId)).toBe(videoId);
		expect(() => assertStorageId("../etc")).toThrow();
		expect(() => createStorage("/d").videoRoot("a/b")).toThrow();
	});
});

describe("resolveInside", () => {
	it("resolves paths inside the root", () => {
		expect(resolveInside("/root/stage", "debug/a.jpg")).toBe(
			"/root/stage/debug/a.jpg",
		);
	});

	it("rejects paths that leave the root", () => {
		for (const relative of [
			"../x",
			"a/../../x",
			"/etc/passwd",
			"",
			".",
			"a\0",
		]) {
			expect(status(() => resolveInside("/root/stage", relative))).toBe(404);
		}
		expect(status(() => resolveInside("/root/stage", "../stage2/x"))).toBe(404);
	});
});

describe("parseRange", () => {
	it("returns null without a header", () => {
		expect(parseRange(undefined, 100)).toBeNull();
	});

	it("parses the three range forms", () => {
		expect(parseRange("bytes=0-99", 1000)).toEqual({ start: 0, end: 99 });
		expect(parseRange("bytes=900-", 1000)).toEqual({ start: 900, end: 999 });
		expect(parseRange("bytes=-100", 1000)).toEqual({ start: 900, end: 999 });
		expect(parseRange("bytes=-5000", 1000)).toEqual({ start: 0, end: 999 });
		expect(parseRange("bytes=10-5000", 1000)).toEqual({ start: 10, end: 999 });
	});

	it("rejects malformed and unsatisfiable ranges", () => {
		for (const header of [
			"bytes=",
			"bytes=-",
			"bytes=-0",
			"items=0-1",
			"bytes=5-2",
			"bytes=1000-",
			"bytes=0-1,5-6",
		]) {
			expect(status(() => parseRange(header, 1000))).toBe(416);
		}
	});
});

describe("file responses", () => {
	it("serves whole files and partial content", async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fd-files-"));
		const filePath = path.join(dir, "a.bin");
		await fs.writeFile(filePath, "0123456789");

		const whole = sliceFile(filePath, 10, "application/octet-stream");
		expect(whole.partial).toBe(false);
		const wholeResponse = fileResponse(whole.slice, whole.partial);
		expect(wholeResponse.status).toBe(200);
		expect(wholeResponse.headers.get("Content-Length")).toBe("10");
		expect(wholeResponse.headers.get("Content-Range")).toBeNull();
		expect(await wholeResponse.text()).toBe("0123456789");

		const part = sliceFile(filePath, 10, "video/mp4", "bytes=2-5");
		const partResponse = fileResponse(part.slice, part.partial);
		expect(partResponse.status).toBe(206);
		expect(partResponse.headers.get("Content-Range")).toBe("bytes 2-5/10");
		expect(partResponse.headers.get("Content-Type")).toBe("video/mp4");
		expect(await partResponse.text()).toBe("2345");

		const empty = sliceFile(filePath, 0, "text/plain");
		const emptyResponse = fileResponse(empty.slice, empty.partial);
		expect(emptyResponse.headers.get("Content-Length")).toBe("0");
		expect(await emptyResponse.text()).toBe("");

		await fs.rm(dir, { recursive: true, force: true });
	});
});
