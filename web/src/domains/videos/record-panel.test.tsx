import type { Video } from "@shared/schemas/video.schema";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type Mock,
	vi,
} from "vitest";
import { renderWithProviders } from "../../../test/render-with-providers";
import type { UploadRequest } from "../../data/upload.browser";
import {
	MIRROR_NOTE_TEXT,
	RECORD_ADVICE_TEXT,
	RecordPanel,
} from "./record-panel";
import { MAX_RECORD_SECONDS } from "./record-state";
import type { ActiveRecorder, RecorderDevice } from "./recorder.browser";

const upload = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../../data/upload.browser", () => ({ sendUpload: upload.send }));

const video: Video = {
	id: "11111111-1111-4111-8111-111111111111",
	originalName: "r.webm",
	mediaType: "video/webm",
	sizeBytes: 10,
	durationSec: 2,
	fps: 30,
	width: 320,
	height: 240,
	hasAudio: true,
	createdAt: "2026-12-16T00:00:00.000Z",
};

type FakeStream = { stream: MediaStream; stop: ReturnType<typeof vi.fn> };
function fakeStream(): FakeStream {
	const stop = vi.fn();
	const track = { stop } as unknown as MediaStreamTrack;
	const stream = { getTracks: () => [track, track] } as unknown as MediaStream;
	return { stream, stop };
}

let streams: FakeStream[];
let recorderStop: Mock<() => Promise<Blob>>;
let device: RecorderDevice;
let create: Mock<(blob: Blob | MediaSource) => string>;
let revoke: Mock<(url: string) => void>;

function setup(overrides: Partial<RecorderDevice> = {}) {
	streams = [];
	recorderStop = vi.fn<() => Promise<Blob>>(
		async () => new Blob(["data"], { type: "video/webm" }),
	);
	device = {
		isSupported: () => true,
		pickFormat: () => ({
			mimeType: "video/webm;codecs=vp9,opus",
			contentType: "video/webm",
			extension: "webm",
		}),
		open: async () => {
			const next = fakeStream();
			streams.push(next);
			return next.stream;
		},
		createRecorder: (): ActiveRecorder => ({
			start: vi.fn(),
			stop: recorderStop,
		}),
		...overrides,
	};
	return renderWithProviders(<RecordPanel device={device} />);
}

beforeEach(() => {
	create = vi.fn<(blob: Blob | MediaSource) => string>(() => "blob:preview");
	revoke = vi.fn<(url: string) => void>();
	URL.createObjectURL = create;
	URL.revokeObjectURL = revoke;
	upload.send.mockReset();
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => Response.json({ videos: [] })),
	);
});

afterEach(() => {
	// biome-ignore lint/suspicious/noExplicitAny: jsdom には無い関数を取り除く。
	delete (URL as any).createObjectURL;
	// biome-ignore lint/suspicious/noExplicitAny: jsdom には無い関数を取り除く。
	delete (URL as any).revokeObjectURL;
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const click = (name: string) =>
	fireEvent.click(screen.getByRole("button", { name }));

async function reachRecording() {
	click("カメラを使う");
	await screen.findByRole("button", { name: "録画開始" });
	click("録画開始");
	await screen.findByRole("timer");
}

describe("RecordPanel", () => {
	it("shows the notes", () => {
		setup();
		expect(screen.getByText(RECORD_ADVICE_TEXT)).toBeVisible();
		expect(
			screen.getByText("映っている本人の了承を得た動画だけ"),
		).toBeVisible();
	});

	it("explains a denied permission and a missing camera differently", async () => {
		setup({
			open: async () => {
				throw Object.assign(new Error("x"), { name: "NotAllowedError" });
			},
		});
		click("カメラを使う");
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"許可されていません",
		);
	});

	it("explains a missing camera", async () => {
		setup({
			open: async () => {
				throw Object.assign(new Error("x"), { name: "NotFoundError" });
			},
		});
		click("カメラを使う");
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"見つかりません",
		);
		expect(screen.getByRole("button", { name: "もう一度試す" })).toBeVisible();
	});

	it("explains unsupported browsers (no API, or no format)", async () => {
		const first = setup({ isSupported: () => false });
		click("カメラを使う");
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"対応していません",
		);
		expect(screen.queryByRole("button", { name: "もう一度試す" })).toBeNull();
		first.unmount();
		setup({ pickFormat: () => null });
		click("カメラを使う");
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"対応していません",
		);
	});

	it("records, reviews, and registers with the chosen content type", async () => {
		setup();
		await reachRecording();
		expect(screen.getByText(MIRROR_NOTE_TEXT)).toBeVisible();
		expect(screen.getByLabelText("カメラのプレビュー")).toHaveStyle({
			transform: "scaleX(-1)",
		});
		click("停止");
		await screen.findByLabelText("録画の確認");
		// 録画を止めた時点でカメラも止まる。
		expect(streams[0]?.stop).toHaveBeenCalledTimes(2);
		expect(create).toHaveBeenCalledTimes(1);
		upload.send.mockImplementation(async (request: UploadRequest) => {
			request.onProgress?.(0.5);
			return { status: 201, body: { video } };
		});
		click("この動画を登録");
		expect(await screen.findByText(/一覧に表示されます/)).toBeVisible();
		const request = upload.send.mock.calls[0]?.[0] as UploadRequest;
		expect(request.headers["Content-Type"]).toBe("video/webm");
		expect(decodeURIComponent(request.headers["X-Filename"] ?? "")).toMatch(
			/^recording-\d{8}-\d{6}\.webm$/,
		);
		expect(revoke).toHaveBeenCalledWith("blob:preview");
		click("続けて録画する");
		expect(screen.getByRole("button", { name: "カメラを使う" })).toBeVisible();
	});

	it("keeps the recording when registering fails", async () => {
		setup();
		await reachRecording();
		click("停止");
		await screen.findByLabelText("録画の確認");
		upload.send.mockResolvedValue({
			status: 409,
			body: { message: "job_running" },
		});
		click("この動画を登録");
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"解析を停止しています",
		);
		expect(revoke).not.toHaveBeenCalled();
		expect(
			screen.getByRole("button", { name: "この動画を登録" }),
		).toBeEnabled();
	});

	it("releases the preview URL and camera when retaking", async () => {
		setup();
		await reachRecording();
		click("停止");
		await screen.findByLabelText("録画の確認");
		click("撮り直し");
		await screen.findByRole("button", { name: "録画開始" });
		expect(revoke).toHaveBeenCalledWith("blob:preview");
		expect(streams).toHaveLength(2);
		expect(streams[0]?.stop).toHaveBeenCalled();
	});

	it("stops the camera when the user closes it", async () => {
		setup();
		click("カメラを使う");
		await screen.findByRole("button", { name: "録画開始" });
		click("カメラを止める");
		expect(streams[0]?.stop).toHaveBeenCalled();
		expect(screen.getByRole("button", { name: "カメラを使う" })).toBeVisible();
	});

	it("stops the camera and revokes the URL when leaving the page", async () => {
		const view = setup();
		await reachRecording();
		view.unmount();
		expect(streams[0]?.stop).toHaveBeenCalled();
		expect(recorderStop).toHaveBeenCalled();

		const second = setup();
		await reachRecording();
		click("停止");
		await screen.findByLabelText("録画の確認");
		second.unmount();
		expect(revoke).toHaveBeenCalledWith("blob:preview");
	});

	it("stops a camera that opens after the page was left", async () => {
		let grant: (stream: MediaStream) => void = () => undefined;
		const view = setup({
			open: () =>
				new Promise<MediaStream>((resolve) => {
					grant = resolve;
				}),
		});
		click("カメラを使う");
		view.unmount();
		const late = fakeStream();
		await act(async () => grant(late.stream));
		expect(late.stop).toHaveBeenCalled();
	});

	it("stops automatically at the 10 minute limit", async () => {
		vi.useFakeTimers();
		setup();
		click("カメラを使う");
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
		});
		click("録画開始");
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1000);
		});
		expect(screen.getByRole("timer")).toHaveTextContent("0:01 / 10:00");
		await act(async () => {
			await vi.advanceTimersByTimeAsync(MAX_RECORD_SECONDS * 1000);
		});
		expect(screen.getByText(/自動で停止しました/)).toBeVisible();
		expect(screen.getByText("録画の長さ: 10:00")).toBeVisible();
		expect(streams[0]?.stop).toHaveBeenCalled();
	});

	it("reports a recorder that cannot start", async () => {
		setup({
			createRecorder: () => {
				throw new Error("x");
			},
		});
		click("カメラを使う");
		await screen.findByRole("button", { name: "録画開始" });
		click("録画開始");
		expect(await screen.findByRole("alert")).toHaveTextContent("録画に失敗");
		expect(streams[0]?.stop).toHaveBeenCalled();
	});

	it("reports a recorder that fails to stop", async () => {
		setup();
		await reachRecording();
		recorderStop.mockRejectedValue(new Error("x"));
		click("停止");
		expect(await screen.findByRole("alert")).toHaveTextContent("録画に失敗");
		expect(streams[0]?.stop).toHaveBeenCalled();
		await waitFor(() => expect(create).not.toHaveBeenCalled());
	});

	it("ignores a recorder that finishes after the page was left", async () => {
		let finish: (blob: Blob) => void = () => undefined;
		const view = setup({
			createRecorder: () => ({
				start: vi.fn(),
				stop: () =>
					new Promise<Blob>((resolve) => {
						finish = resolve;
					}),
			}),
		});
		await reachRecording();
		click("停止");
		view.unmount();
		await act(async () => finish(new Blob(["x"])));
		expect(create).not.toHaveBeenCalled();
		expect(streams[0]?.stop).toHaveBeenCalled();
	});
});
