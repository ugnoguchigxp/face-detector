import type { Video } from "@shared/schemas/video.schema";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../../test/render-with-providers";
import type { UploadRequest } from "../../data/upload.browser";
import { CONSENT_NOTE } from "./consent-note";
import {
	UPLOAD_BUSY_TEXT,
	UPLOAD_CANCELLED_TEXT,
	UploadPanel,
} from "./upload-panel";

const upload = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../../data/upload.browser", () => ({ sendUpload: upload.send }));

const video: Video = {
	id: "11111111-1111-4111-8111-111111111111",
	originalName: "a.mp4",
	mediaType: "video/mp4",
	sizeBytes: 10,
	durationSec: 2,
	fps: 30,
	width: 320,
	height: 240,
	hasAudio: true,
	createdAt: "2026-12-16T00:00:00.000Z",
};

type Pending = {
	request: UploadRequest;
	resolve: (value: { status: number; body: unknown }) => void;
	reject: (error: unknown) => void;
};
let pending: Pending[];

beforeEach(() => {
	pending = [];
	upload.send.mockReset();
	upload.send.mockImplementation(
		(request: UploadRequest) =>
			new Promise((resolve, reject) => {
				pending.push({ request, resolve, reject });
			}),
	);
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => Response.json({ videos: [] })),
	);
});

function fileInput() {
	return screen.getByLabelText("動画ファイルを選ぶ") as HTMLInputElement;
}
function choose(file: File) {
	fireEvent.change(fileInput(), { target: { files: [file] } });
}
const mp4 = () => new File(["x"], "a.mp4", { type: "video/mp4" });

describe("UploadPanel", () => {
	it("shows the consent note and size guidance", () => {
		renderWithProviders(<UploadPanel />);
		expect(
			screen.getByText("映っている本人の了承を得た動画だけ"),
		).toBeVisible();
		expect(
			screen.getByText(
				/を登録してください。登録後、動画ごとに同意の内容を記録します。/,
			),
		).toBeVisible();
		expect(CONSENT_NOTE).toContain("本人の了承");
	});

	it("rejects wrong types and oversized files without sending", () => {
		renderWithProviders(<UploadPanel />);
		choose(new File(["x"], "a.png", { type: "image/png" }));
		expect(screen.getByRole("alert")).toHaveTextContent("対応していない形式");
		const big = new File(["x"], "big.mp4", { type: "video/mp4" });
		Object.defineProperty(big, "size", { value: 501 * 1024 * 1024 });
		choose(big);
		expect(screen.getByRole("alert")).toHaveTextContent("500MB 以内");
		expect(upload.send).not.toHaveBeenCalled();
	});

	it("shows progress, then clears it after success", async () => {
		renderWithProviders(<UploadPanel />);
		choose(mp4());
		await waitFor(() => expect(pending).toHaveLength(1));
		expect(pending[0]?.request.headers["Content-Type"]).toBe("video/mp4");
		pending[0]?.request.onProgress?.(0.5);
		expect(await screen.findByText("50%")).toBeVisible();
		expect(screen.getByRole("progressbar")).toHaveAttribute("value", "0.5");
		pending[0]?.resolve({ status: 201, body: { video } });
		expect(await screen.findByText("登録しました: a.mp4")).toBeVisible();
		expect(screen.queryByRole("progressbar")).toBeNull();
	});

	it.each([
		[413, "too_large", "大きすぎます"],
		[415, "unsupported_type", "対応していない形式"],
		[422, "not_a_video", "動画として読み取れません"],
		[422, "too_long", "長すぎます"],
		[
			409,
			"job_running",
			"解析を停止しています。少し待ってからもう一度お試しください。",
		],
	])("explains server error %s %s", async (status, code, text) => {
		renderWithProviders(<UploadPanel />);
		choose(mp4());
		await waitFor(() => expect(pending).toHaveLength(1));
		pending[0]?.resolve({ status, body: { message: code } });
		expect(await screen.findByRole("alert")).toHaveTextContent(text);
		expect(screen.queryByRole("progressbar")).toBeNull();
	});

	it("explains network failures", async () => {
		renderWithProviders(<UploadPanel />);
		choose(mp4());
		await waitFor(() => expect(pending).toHaveLength(1));
		pending[0]?.reject(new TypeError("Network request failed"));
		expect(await screen.findByRole("alert")).toHaveTextContent("通信に失敗");
	});

	it("cancels: the progress disappears and late results are ignored", async () => {
		const { user } = renderWithProviders(<UploadPanel />);
		choose(mp4());
		await waitFor(() => expect(pending).toHaveLength(1));
		pending[0]?.request.onProgress?.(0.3);
		await user.click(await screen.findByRole("button", { name: "中止" }));
		expect(screen.queryByRole("progressbar")).toBeNull();
		expect(screen.getByText(UPLOAD_CANCELLED_TEXT)).toBeVisible();
		expect(pending[0]?.request.signal?.aborted).toBe(true);
		pending[0]?.request.onProgress?.(0.9);
		pending[0]?.resolve({ status: 201, body: { video } });
		await waitFor(() => expect(upload.send).toHaveBeenCalledTimes(1));
		expect(screen.queryByText("登録しました: a.mp4")).toBeNull();
		expect(screen.queryByRole("progressbar")).toBeNull();
	});

	it("ignores late failures after cancel", async () => {
		const { user } = renderWithProviders(<UploadPanel />);
		choose(mp4());
		await waitFor(() => expect(pending).toHaveLength(1));
		await user.click(await screen.findByRole("button", { name: "中止" }));
		pending[0]?.resolve({ status: 413, body: { message: "too_large" } });
		await waitFor(() => expect(upload.send).toHaveBeenCalledTimes(1));
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("lets the same file be chosen again, and explains while busy", async () => {
		renderWithProviders(<UploadPanel />);
		choose(mp4());
		await waitFor(() => expect(pending).toHaveLength(1));
		expect(fileInput().value).toBe("");
		choose(mp4());
		expect(await screen.findByText(UPLOAD_BUSY_TEXT)).toBeVisible();
		expect(upload.send).toHaveBeenCalledTimes(1);
		pending[0]?.resolve({ status: 413, body: { message: "too_large" } });
		await screen.findByRole("alert");
		choose(mp4());
		await waitFor(() => expect(pending).toHaveLength(2));
		expect(screen.queryByText(UPLOAD_BUSY_TEXT)).toBeNull();
	});

	it("accepts a dropped file and ignores empty selections", async () => {
		renderWithProviders(<UploadPanel />);
		fireEvent.change(fileInput(), { target: { files: [] } });
		expect(upload.send).not.toHaveBeenCalled();
		const zone = screen.getByRole("group", { name: "動画のドロップ領域" });
		fireEvent.dragOver(zone);
		expect(zone).toHaveAttribute("data-dragging", "true");
		fireEvent.dragLeave(zone);
		expect(zone).not.toHaveAttribute("data-dragging");
		fireEvent.drop(zone, { dataTransfer: { files: [mp4()] } });
		await waitFor(() => expect(pending).toHaveLength(1));
	});
});
