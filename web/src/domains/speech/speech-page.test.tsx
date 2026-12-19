import type { JobDetail } from "@shared/schemas/job.schema";
import type { Segment, StageResult } from "@shared/schemas/stage-result.schema";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClientWrapper } from "../../../test/render-with-providers";
import type { MediaClock } from "../../components/analysis";
import { SpeechPage } from "./speech-page";
import {
	loadArtifact,
	loadStage,
	segment,
	withMetric,
	withoutMetric,
	withStage,
} from "./test-data";

const jobId = "22222222-2222-4222-8222-222222222222";
const job: JobDetail = {
	id: jobId,
	videoId: "11111111-1111-4111-8111-111111111111",
	scopes: ["speech", "expression"],
	language: "auto",
	status: "succeeded",
	error: null,
	cancelRequested: false,
	createdAt: "2026-12-16T00:00:00.000Z",
	startedAt: null,
	finishedAt: null,
	stages: [],
};

function makeClock(time = 0, duration = 0): MediaClock {
	return {
		time,
		duration,
		playing: false,
		seek: vi.fn(),
		play: vi.fn(),
		pause: vi.fn(),
		bind: vi.fn(),
	};
}

function fixtureResults(): StageResult[] {
	return [loadStage("speech"), loadStage("voice"), loadStage("lipsync")];
}

function replaceStage(
	results: StageResult[],
	next: StageResult,
): StageResult[] {
	return results.map((r) => (r.stage === next.stage ? next : r));
}

function stubFetch(missing: string[] = []) {
	const artifacts: Record<string, unknown> = {
		[`/api/analyses/${jobId}/artifacts/voice/pitch.json`]: loadArtifact(
			"voice",
			"pitch.json",
		),
		[`/api/analyses/${jobId}/artifacts/lipsync/mouth_audio.json`]: loadArtifact(
			"lipsync",
			"mouth_audio.json",
		),
	};
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) => {
			const path = new URL(input.toString(), "http://localhost").pathname;
			const body = artifacts[path];
			if (missing.includes(path) || body === undefined) {
				return Response.json({ message: "no" }, { status: 404 });
			}
			return Response.json(body);
		}),
	);
}

type PageOptions = {
	results?: StageResult[];
	clock?: MediaClock;
	job?: JobDetail;
};

function renderPage({
	results = fixtureResults(),
	clock = makeClock(),
	job: jobOverride = job,
}: PageOptions = {}) {
	const wrapper = createQueryClientWrapper();
	const ui = (next: PageOptions = {}) => (
		<SpeechPage
			job={next.job ?? jobOverride}
			results={next.results ?? results}
			clock={next.clock ?? clock}
		/>
	);
	const view = render(ui(), { wrapper });
	return {
		...view,
		clock,
		update: (next: PageOptions) => view.rerender(ui({ results, ...next })),
	};
}

function transcriptRow(name: RegExp): HTMLElement {
	return within(screen.getByRole("list", { name: "発話の一覧" })).getByRole(
		"button",
		{ name },
	);
}

function utterances(): Segment[] {
	return [
		segment("speech.utterance", 20, 22, "third sentence", 0.2),
		segment("speech.utterance", 0, 2, "first sentence", null),
		segment("speech.utterance", 10, 12, "second sentence", 0.95),
	];
}

function resultsWith(segments: Segment[]): StageResult[] {
	return replaceStage(
		fixtureResults(),
		withStage(loadStage("speech"), { segments }),
	);
}

beforeEach(() => {
	stubFetch();
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
	Reflect.deleteProperty(navigator, "clipboard");
});

describe("transcript", () => {
	it("lists utterances in time order and seeks when a row is clicked", async () => {
		const user = userEvent.setup();
		const { clock } = renderPage({ results: resultsWith(utterances()) });
		const rows = within(
			screen.getByRole("list", { name: "発話の一覧" }),
		).getAllByRole("button");
		expect(rows.map((row) => row.textContent)).toEqual([
			expect.stringContaining("first sentence"),
			expect.stringContaining("second sentence"),
			expect.stringContaining("third sentence"),
		]);
		expect(rows[1]).toHaveTextContent("0:10");
		await user.click(rows[1] as HTMLElement);
		expect(clock.seek).toHaveBeenCalledWith(10);
	});

	it("marks low-confidence utterances", () => {
		renderPage({ results: resultsWith(utterances()) });
		expect(screen.getByText(/低信頼 0\.20/)).toBeVisible();
		expect(screen.getByText("信頼度 0.95")).toBeVisible();
		expect(screen.queryByText(/信頼度 0\.2/)).toBeNull();
	});

	it("highlights the current utterance and word, and none in silence", () => {
		const { update, container } = renderPage({ clock: makeClock(16.0) });
		const current = transcriptRow(/The quick brown fox/);
		expect(current).toHaveAttribute("aria-current", "true");
		expect(container.querySelector("mark")).toHaveTextContent("fox");
		update({ clock: makeClock(17.5) });
		expect(container.querySelector("mark")).toHaveTextContent("dog");
		update({ clock: makeClock(25) });
		expect(transcriptRow(/The quick brown fox/)).not.toHaveAttribute(
			"aria-current",
		);
		expect(container.querySelector("mark")).toBeNull();
	});

	it("shows the sentence without word highlighting when words do not match", () => {
		const results = resultsWith([
			segment("speech.utterance", 0, 2, "hello there"),
			segment("speech.word", 0, 1, "hullo"),
			segment("speech.word", 1, 2, "there"),
		]);
		const { container } = renderPage({ results, clock: makeClock(0.5) });
		const row = transcriptRow(/hello there/);
		expect(row).toHaveAttribute("aria-current", "true");
		expect(container.querySelector("mark")).toBeNull();
	});

	it("shows summary metrics", () => {
		renderPage();
		const region = within(screen.getByRole("region", { name: "文字起こし" }));
		expect(region.getByText("英語")).toBeVisible();
		expect(region.getByText("13")).toBeVisible();
		expect(region.getByText("198")).toBeVisible();
		expect(region.getByText("語/分")).toBeVisible();
		expect(region.getByText("20")).toBeVisible();
	});

	it("uses characters when the rate is per character, and explains missing values", () => {
		let speech = withMetric(loadStage("speech"), "speech.speech_rate", {
			unit: "chars_per_min",
		});
		speech = withMetric(speech, "speech.word_count", {
			value: null,
			quality: { usableRatio: null, notes: ["数えられませんでした"] },
		});
		speech = withoutMetric(speech, "speech.language");
		speech = withMetric(speech, "speech.speech_ratio", { value: null });
		renderPage({ results: replaceStage(fixtureResults(), speech) });
		const region = within(screen.getByRole("region", { name: "文字起こし" }));
		expect(region.getByText("文字数")).toBeVisible();
		expect(region.getByText("文字/分")).toBeVisible();
		expect(region.getByText("理由: 数えられませんでした")).toBeVisible();
	});

	it("says so when there are no utterances", () => {
		renderPage({ results: resultsWith([]) });
		expect(screen.getByText("文字に起こせた発話はありません。")).toBeVisible();
	});

	it("explains a skipped speech stage", () => {
		const speech = withStage(loadStage("speech"), {
			status: "skipped",
			reason: "no_audio",
			segments: [],
			metrics: [],
		});
		renderPage({ results: replaceStage(fixtureResults(), speech) });
		const region = within(screen.getByRole("region", { name: "文字起こし" }));
		expect(region.getByText("文字起こし: 実行しませんでした")).toBeVisible();
		expect(region.getByText(/音声がない/)).toBeVisible();
		expect(screen.queryByRole("list", { name: "発話の一覧" })).toBeNull();
	});

	it("explains a speech stage without speech, and a missing one", () => {
		const speech = withStage(loadStage("speech"), {
			status: "skipped",
			reason: "no_speech",
			segments: [],
			metrics: [],
		});
		const first = renderPage({
			results: replaceStage(fixtureResults(), speech),
		});
		expect(screen.getByText(/話している声を確認できなかった/)).toBeVisible();
		first.unmount();
		renderPage({ results: [] });
		expect(screen.getByText("文字起こし: 未実行")).toBeVisible();
	});
});

describe("auto scroll", () => {
	it("scrolls the current row into view, and tolerates a missing scrollIntoView", () => {
		const results = resultsWith(utterances());
		const first = renderPage({ results, clock: makeClock(1) });
		first.update({ clock: makeClock(11) });
		first.unmount();

		const scrollIntoView = vi.fn();
		Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
			configurable: true,
			value: scrollIntoView,
		});
		const { update } = renderPage({ results, clock: makeClock(5) });
		expect(scrollIntoView).not.toHaveBeenCalled();
		update({ clock: makeClock(11) });
		expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
		expect(scrollIntoView).toHaveBeenCalledTimes(1);
		update({ clock: makeClock(11.5) });
		expect(scrollIntoView).toHaveBeenCalledTimes(1);
	});

	it("does not scroll for 3 seconds after the user scrolled", () => {
		const scrollIntoView = vi.fn();
		Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
			configurable: true,
			value: scrollIntoView,
		});
		const now = vi.spyOn(Date, "now");
		now.mockReturnValue(100_000);
		const { update } = renderPage({
			results: resultsWith(utterances()),
			clock: makeClock(1),
		});
		scrollIntoView.mockClear();
		const list = screen.getByRole("list", { name: "発話の一覧" });

		fireEvent.wheel(list);
		now.mockReturnValue(101_000);
		update({ clock: makeClock(11) });
		expect(scrollIntoView).not.toHaveBeenCalled();

		now.mockReturnValue(103_500);
		update({ clock: makeClock(21) });
		expect(scrollIntoView).toHaveBeenCalledTimes(1);

		fireEvent.touchMove(list);
		now.mockReturnValue(104_000);
		update({ clock: makeClock(1) });
		expect(scrollIntoView).toHaveBeenCalledTimes(1);

		now.mockReturnValue(110_000);
		fireEvent.pointerDown(list);
		now.mockReturnValue(111_000);
		update({ clock: makeClock(11) });
		expect(scrollIntoView).toHaveBeenCalledTimes(1);

		// 行の操作（クリック）は手動のスクロールとはみなさない。
		now.mockReturnValue(120_000);
		fireEvent.pointerDown(transcriptRow(/first/));
		update({ clock: makeClock(21) });
		expect(scrollIntoView).toHaveBeenCalledTimes(2);
	});
});

describe("copy", () => {
	function stubClipboard(writeText: () => Promise<void>) {
		const spy = vi.fn(writeText);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: spy },
		});
		return spy;
	}

	it("copies the transcript with and without times", async () => {
		const user = userEvent.setup();
		const writeText = stubClipboard(async () => undefined);
		renderPage({ results: resultsWith(utterances()) });
		await user.click(
			screen.getByRole("button", { name: "全文をコピー（時刻つき）" }),
		);
		expect(writeText).toHaveBeenLastCalledWith(
			"[0:00] first sentence\n[0:10] second sentence\n[0:20] third sentence",
		);
		expect(await screen.findByText("コピーしました")).toBeVisible();
		await user.click(
			screen.getByRole("button", { name: "全文をコピー（時刻なし）" }),
		);
		expect(writeText).toHaveBeenLastCalledWith(
			"first sentence\nsecond sentence\nthird sentence",
		);
	});

	it("reports a failed copy", async () => {
		const user = userEvent.setup();
		stubClipboard(async () => {
			throw new Error("denied");
		});
		renderPage();
		await user.click(
			screen.getByRole("button", { name: "全文をコピー（時刻つき）" }),
		);
		expect(await screen.findByText("コピーできませんでした")).toBeVisible();
	});

	it("hides the copy buttons when the clipboard is unavailable", () => {
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: undefined,
		});
		renderPage();
		expect(screen.queryByRole("button", { name: /全文をコピー/ })).toBeNull();
	});
});

describe("timeline", () => {
	it("shows three rows, and a lipreading row only when it has segments", () => {
		const first = renderPage();
		const timeline = within(screen.getByRole("region", { name: "時間軸" }));
		expect(timeline.getByText("発話")).toBeVisible();
		expect(timeline.getByText("音声と口の動きが重なる区間")).toBeVisible();
		expect(timeline.getByText("声の感情")).toBeVisible();
		expect(timeline.queryByText("読唇")).toBeNull();
		expect(timeline.getByLabelText(/^平静 /)).toBeVisible();
		first.unmount();

		const lipsync = withStage(loadStage("lipsync"), {
			segments: [
				...loadStage("lipsync").segments,
				segment("lipsync.utterance", 15, 18, "the quick brown"),
			],
		});
		const results = replaceStage(fixtureResults(), lipsync);
		const { clock } = renderPage({ results, clock: makeClock(0, 30) });
		const next = within(screen.getByRole("region", { name: "時間軸" }));
		expect(next.getByText("読唇")).toBeVisible();
		fireEvent.click(next.getByLabelText(/^the quick brown /));
		expect(clock.seek).toHaveBeenCalledWith(15);
	});
});

describe("voice", () => {
	it("shows the cards, charts and the disclaimer", async () => {
		renderPage({ clock: makeClock(16, 20) });
		const voice = within(screen.getByRole("region", { name: "声の調子" }));
		expect(voice.getByText("180")).toBeVisible();
		expect(voice.getByText("ばらつき 約 2.1 半音")).toBeVisible();
		expect(voice.getByText("15")).toBeVisible();
		expect(voice.getByText("平静")).toBeVisible();
		expect(
			voice.getByText(
				"参考値。内訳: 平静 70% / 明るい調子 20% / 沈んだ調子 10%",
			),
		).toBeVisible();
		expect(
			voice.getByText(
				"声の調子の分類であり、内面の感情を示すものではありません",
			),
		).toBeVisible();
		expect(
			await voice.findByRole("img", { name: "声の高さの変化" }),
		).toBeVisible();
		expect(voice.getByRole("img", { name: "音量の変化" })).toBeVisible();
	});

	it("shows only the available series and a fallback for missing values", async () => {
		let voice = withMetric(loadStage("voice"), "voice.pitch_mean", {
			value: null,
			detail: {},
		});
		voice = withMetric(voice, "voice.emotion_dominant", {
			value: null,
			detail: { distribution: "bad" },
		});
		voice = withoutMetric(voice, "voice.pause_ratio");
		const pitch = loadArtifact("voice", "pitch.json") as {
			series: Record<string, unknown>;
		};
		pitch.series = { f0Hz: pitch.series.f0Hz };
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Response.json(pitch)),
		);
		renderPage({ results: replaceStage(fixtureResults(), voice) });
		const section = within(screen.getByRole("region", { name: "声の調子" }));
		expect(
			await section.findByRole("img", { name: "声の高さの変化" }),
		).toBeVisible();
		expect(section.queryByRole("img", { name: "音量の変化" })).toBeNull();
		expect(section.getByText("参考値")).toBeVisible();
	});

	it("handles a missing and a failing chart", async () => {
		const voice = withStage(loadStage("voice"), { artifacts: [] });
		const first = renderPage({
			results: replaceStage(fixtureResults(), voice),
		});
		expect(screen.getByText("図のデータがありません。")).toBeVisible();
		first.unmount();

		stubFetch([`/api/analyses/${jobId}/artifacts/voice/pitch.json`]);
		renderPage();
		expect(screen.getAllByText("図を読み込み中…").length).toBeGreaterThan(0);
		expect(
			await within(screen.getByRole("region", { name: "声の調子" })).findByText(
				"図のデータを読み込めませんでした。",
			),
		).toBeVisible();
	});

	it("needs both speech and expression consent", () => {
		renderPage({ job: { ...job, scopes: ["speech"] } });
		const voice = within(screen.getByRole("region", { name: "声の調子" }));
		expect(
			voice.getByText("声の調子の解析には、発話と表情の両方の同意が必要です"),
		).toBeVisible();
		expect(voice.queryByText("声の高さ")).toBeNull();
	});

	it("follows the stage status", () => {
		const skipped = withStage(loadStage("voice"), {
			status: "skipped",
			reason: "no_audio",
			metrics: [],
			segments: [],
			artifacts: [],
		});
		const first = renderPage({
			results: replaceStage(fixtureResults(), skipped),
		});
		expect(screen.getByText("声の調子: 実行しませんでした")).toBeVisible();
		first.unmount();
		renderPage({ results: [loadStage("speech")] });
		expect(screen.getByText("声の調子: 未実行")).toBeVisible();
	});
});

describe("lipsync", () => {
	function lipsyncSection() {
		return within(screen.getByRole("region", { name: "口の動きと読唇" }));
	}

	it.each([
		[120, "+120", "音声が約 120ms 遅れています"],
		[-80, "-80", "音声が約 80ms 進んでいます"],
		[0, "0", "音声と映像は、ほぼ同期しています"],
	])("explains an offset of %d ms", (offset, shown, sentence) => {
		const lipsync = withMetric(loadStage("lipsync"), "lipsync.av_offset", {
			value: offset,
		});
		renderPage({ results: replaceStage(fixtureResults(), lipsync) });
		expect(lipsyncSection().getByText(shown)).toBeVisible();
		expect(lipsyncSection().getByText(sentence)).toBeVisible();
	});

	it("explains a missing offset with its reason", () => {
		let lipsync = withMetric(loadStage("lipsync"), "lipsync.av_offset", {
			value: null,
			quality: { usableRatio: null, notes: ["音声が短すぎます"] },
		});
		lipsync = withMetric(lipsync, "lipsync.sync_confidence", { value: null });
		lipsync = withoutMetric(lipsync, "lipsync.subject_speaking_ratio");
		renderPage({ results: replaceStage(fixtureResults(), lipsync) });
		expect(lipsyncSection().getByText("理由: 音声が短すぎます")).toBeVisible();
		expect(lipsyncSection().queryByText(/ms 遅れ/)).toBeNull();
		expect(
			lipsyncSection().getByRole("heading", { name: "音声と口の動きの一致率" }),
		).toBeVisible();
	});

	it("shows the cards and the mouth and audio chart", async () => {
		renderPage({ clock: makeClock(1, 20) });
		expect(
			lipsyncSection()
				.getByRole("heading", { name: "同期の信頼度" })
				.closest("div")?.parentElement,
		).toHaveTextContent("0.80");
		expect(lipsyncSection().getByText("97")).toBeVisible();
		expect(
			await lipsyncSection().findByRole("img", {
				name: "口の動きと音声の大きさ",
			}),
		).toBeVisible();
	});

	it.each([
		[0.4, "40", true],
		[0.5, "50", false],
		[1, "100", false],
		[null, "—", false],
	] as const)(
		"shows the extracted-audio overlap at %s",
		(value, shown, warns) => {
			const lipsync = withMetric(
				loadStage("lipsync"),
				"lipsync.subject_speaking_ratio",
				{
					value,
					method: "mouth-motion-over-extracted-audio",
					quality: {
						usableRatio: null,
						notes: value === null ? ["音声のある区間がありません"] : [],
					},
				},
			);
			renderPage({ results: replaceStage(fixtureResults(), lipsync) });
			const card = lipsyncSection().getByRole("heading", {
				name: "抽出音声と口の動きの一致率",
			}).parentElement?.parentElement;
			expect(card).toHaveTextContent(shown);
			expect(card).toHaveTextContent("誰が話したかは判定できません");
			if (value === null)
				expect(card).toHaveTextContent("音声のある区間がありません");
			expect(
				Boolean(
					lipsyncSection().queryByText(
						"音声と口の動きが重なる時間が少なめです",
					),
				),
			).toBe(warns);
		},
	);

	it("removes the speaker claim from a legacy result", () => {
		const lipsync = withMetric(
			loadStage("lipsync"),
			"lipsync.subject_speaking_ratio",
			{
				value: 0.4,
				method: "speaking-over-audio",
				quality: {
					usableRatio: null,
					notes: [
						"音声はあるが口が動いていない時間が長く、対象者以外が話している可能性があります",
					],
				},
			},
		);
		renderPage({ results: replaceStage(fixtureResults(), lipsync) });
		expect(
			lipsyncSection().getByRole("heading", {
				name: "音声と口の動きの一致率（旧方式）",
			}),
		).toBeVisible();
		expect(
			lipsyncSection().queryByText(/対象者以外が話している/),
		).not.toBeInTheDocument();
	});

	it.each([
		["unsupported_language", "読唇は英語にだけ対応しています"],
		[
			"low_quality",
			"口元が小さい、または横を向いている時間が長いため、読唇を行いませんでした",
		],
		["model_unavailable", "読唇のモデルが用意されていません"],
	])("explains the lipreading state %s", (state, sentence) => {
		const lipsync = withMetric(loadStage("lipsync"), "lipsync.vsr_state", {
			value: state,
		});
		renderPage({ results: replaceStage(fixtureResults(), lipsync) });
		expect(lipsyncSection().getByText(sentence)).toBeVisible();
		expect(lipsyncSection().queryByText("実験的な機能")).toBeNull();
	});

	it("says there is no lipreading result when the state is missing or unknown", () => {
		const missing = withoutMetric(loadStage("lipsync"), "lipsync.vsr_state");
		const first = renderPage({
			results: replaceStage(fixtureResults(), missing),
		});
		expect(
			lipsyncSection().getByText("読唇の結果はありません。"),
		).toBeVisible();
		first.unmount();
		const unknown = withMetric(loadStage("lipsync"), "lipsync.vsr_state", {
			value: "weird",
		});
		renderPage({ results: replaceStage(fixtureResults(), unknown) });
		expect(
			lipsyncSection().getByText("読唇の結果はありません。"),
		).toBeVisible();
	});

	function okLipsync(werVsAsr: unknown, extra: Segment[]): StageResult[] {
		let lipsync = withMetric(loadStage("lipsync"), "lipsync.vsr_state", {
			value: "ok",
			detail: { werVsAsr },
		});
		lipsync = withStage(lipsync, {
			segments: [...lipsync.segments, ...extra],
		});
		return replaceStage(fixtureResults(), lipsync);
	}

	it("pairs lipreading with speech recognition and highlights differences", async () => {
		const user = userEvent.setup();
		const results = okLipsync(0.25, [
			segment(
				"lipsync.utterance",
				15,
				18,
				"the quack brown fox jumps over the lazy dog",
			),
			segment("lipsync.utterance", 30, 31, "nobody said this"),
		]);
		const { clock, container } = renderPage({ results });
		const section = lipsyncSection();
		expect(section.getByText("実験的な機能")).toBeVisible();
		expect(section.getByText(/誤りを含みます。/)).toBeVisible();
		expect(section.getByText("音声認識の文との一致率: 75%")).toBeVisible();
		const marks = [...container.querySelectorAll("li mark")].map(
			(m) => m.textContent,
		);
		// 音声認識側の "quick" と、読唇側の "quack" が違いとして強調される。
		expect(marks).toContain("quick");
		expect(marks).toContain("quack");
		expect(section.getByText("対応する発話はありません")).toBeVisible();
		expect(section.getByText("nobody said this")).toBeVisible();
		await user.click(
			section.getAllByRole("button", { name: "この時刻へ" })[1] as HTMLElement,
		);
		expect(clock.seek).toHaveBeenCalledWith(30);
	});

	it("handles an ok state without an agreement rate or sentences", () => {
		const first = renderPage({ results: okLipsync(null, []) });
		expect(lipsyncSection().getByText("実験的な機能")).toBeVisible();
		expect(lipsyncSection().queryByText(/音声認識の文との一致率/)).toBeNull();
		expect(
			lipsyncSection().getByText("読唇で得られた文はありません。"),
		).toBeVisible();
		first.unmount();
		renderPage({ results: okLipsync(Number.NaN, []) });
		expect(lipsyncSection().queryByText(/音声認識の文との一致率/)).toBeNull();
	});

	it("follows the stage status independently of speech", () => {
		const lipsync = withStage(loadStage("lipsync"), {
			status: "skipped",
			reason: "low_quality",
			metrics: [],
			segments: [],
			artifacts: [],
		});
		const first = renderPage({
			results: replaceStage(fixtureResults(), lipsync),
		});
		expect(
			lipsyncSection().getByText("口の動きと読唇: 実行しませんでした"),
		).toBeVisible();
		first.unmount();
		renderPage({ results: [loadStage("speech")] });
		expect(lipsyncSection().getByText("口の動きと読唇: 未実行")).toBeVisible();
	});

	it("still shows lipreading when the speech stage has no audio result", () => {
		const speech = withStage(loadStage("speech"), {
			status: "skipped",
			reason: "no_audio",
			segments: [],
			metrics: [],
		});
		const results = okLipsync(null, [
			segment("lipsync.utterance", 1, 2, "silent words"),
		]);
		renderPage({ results: replaceStage(results, speech) });
		expect(lipsyncSection().getByText("silent words")).toBeVisible();
		expect(
			lipsyncSection().getByText("対応する発話はありません"),
		).toBeVisible();
	});
});
