import type { StageResult } from "@shared/schemas/stage-result.schema";
import { REASON_CODES } from "@shared/schemas/stage-result.schema";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import {
	ConfidenceBadge,
	LineChart,
	MetricCard,
	SegmentTimeline,
	StageNotice,
	SyncedVideo,
	useMediaClock,
} from "./index";
import type { MediaClock } from "./types";

function stageResult(overrides: Partial<StageResult>): StageResult {
	return {
		schemaVersion: 1,
		stage: "vitals",
		status: "ok",
		reason: null,
		message: null,
		startedAt: "2026-01-01T00:00:00Z",
		finishedAt: "2026-01-01T00:00:01Z",
		models: [],
		metrics: [],
		segments: [],
		artifacts: [],
		...overrides,
	};
}

describe("ConfidenceBadge", () => {
	it.each([
		[0.95, "高", "0.95"],
		[0.7, "高", "0.70"],
		[0.69, "中", "0.69"],
		[0.4, "中", "0.40"],
		[0.39, "低", "0.39"],
		[0, "低", "0.00"],
	])("shows %s as %s with the number", (value, level, text) => {
		render(<ConfidenceBadge value={value} />);
		expect(screen.getByText(`信頼度 ${level}`)).toBeVisible();
		expect(screen.getByText(text)).toBeVisible();
	});

	it("says so when there is no confidence", () => {
		render(<ConfidenceBadge value={null} />);
		expect(screen.getByText("信頼度なし")).toBeVisible();
	});

	it("treats a non-finite value as no confidence and clamps the display", () => {
		const { rerender } = render(<ConfidenceBadge value={Number.NaN} />);
		expect(screen.getByText("信頼度なし")).toBeVisible();
		rerender(<ConfidenceBadge value={1.4} />);
		expect(screen.getByText("1.00")).toBeVisible();
	});
});

describe("MetricCard", () => {
	it("shows the value, the unit, the confidence and the caption", () => {
		render(
			<MetricCard
				label="心拍数"
				value="72"
				unit="bpm"
				confidence={0.8}
				caption="参考値"
			/>,
		);
		expect(screen.getByText("心拍数")).toBeVisible();
		expect(screen.getByText("72")).toBeVisible();
		expect(screen.getByText("bpm")).toBeVisible();
		expect(screen.getByText("0.80")).toBeVisible();
		expect(screen.getByText("参考値")).toBeVisible();
		expect(screen.queryByText(/理由/)).toBeNull();
	});

	it("shows a dash and the first note as the reason when there is no value", () => {
		render(
			<MetricCard
				label="呼吸数"
				value={null}
				unit="回/分"
				confidence={null}
				notes={["顔が小さすぎます", "別の注記"]}
			/>,
		);
		expect(screen.getByText("—")).toBeVisible();
		expect(screen.getByText("理由: 顔が小さすぎます")).toBeVisible();
		expect(screen.queryByText(/別の注記/)).toBeNull();
		expect(screen.queryByText("回/分")).toBeNull();
		expect(screen.getByText("信頼度なし")).toBeVisible();
	});

	it("has a fallback reason and shows notes next to a value", () => {
		const { rerender } = render(<MetricCard label="A" value={null} />);
		expect(screen.getByText("理由: 理由は記録されていません。")).toBeVisible();
		expect(screen.queryByText(/信頼度/)).toBeNull();
		rerender(
			<MetricCard label="A" value="1" notes={["動きが大きい区間あり"]} />,
		);
		expect(screen.getByText("動きが大きい区間あり")).toBeVisible();
		expect(screen.queryByText(/理由/)).toBeNull();
	});

	it.each([
		[0.9, "信頼度 高"],
		[0.5, "信頼度 中"],
		[0.1, "信頼度 低"],
	])("shows the three confidence levels (%s)", (confidence, text) => {
		render(<MetricCard label="x" value="1" confidence={confidence} />);
		expect(screen.getByText(text)).toBeVisible();
	});
});

describe("StageNotice", () => {
	it("explains a stage that has not run", () => {
		render(<StageNotice result={null} stageLabel="健康指標" />);
		expect(screen.getByText("健康指標: 未実行")).toBeVisible();
	});

	it("shows nothing for ok", () => {
		const { container } = render(
			<StageNotice result={stageResult({})} stageLabel="健康指標" />,
		);
		expect(container).toBeEmptyDOMElement();
	});

	it.each(REASON_CODES)("explains %s in Japanese", (reason) => {
		const { container } = render(
			<StageNotice
				result={stageResult({ status: "skipped", reason, message: null })}
				stageLabel="外見"
			/>,
		);
		expect(screen.getByText("外見: 実行しませんでした")).toBeVisible();
		expect(container.textContent).toMatch(/[ぁ-ん]/);
		expect(screen.queryByText(/詳細/)).toBeNull();
	});

	it("announces a failure with the message", () => {
		render(
			<StageNotice
				result={stageResult({
					status: "failed",
					reason: "crashed",
					message: "out of memory",
				})}
				stageLabel="発話"
			/>,
		);
		expect(screen.getByRole("alert")).toHaveTextContent(
			"発話: 完了しませんでした",
		);
		expect(screen.getByText("詳細: out of memory")).toBeVisible();
	});
});

describe("LineChart", () => {
	const series = [{ name: "脈波", t: [0, 5, 10], y: [1, null, 3] }];

	function mockRect(element: HTMLElement) {
		vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
			left: 100,
			width: 200,
			top: 0,
			right: 300,
			bottom: 100,
			height: 100,
			x: 100,
			y: 0,
			toJSON: () => ({}),
		});
	}

	it("labels the chart, shows ticks, the unit and the axis", () => {
		render(<LineChart series={series} unit="bpm" ariaLabel="脈波の推移" />);
		expect(screen.getByRole("img", { name: "脈波の推移" })).toBeInTheDocument();
		expect(screen.getByText(/縦軸: bpm/)).toBeVisible();
		expect(screen.queryByRole("slider")).toBeNull();
		expect(screen.queryByTestId("chart-cursor")).toBeNull();
	});

	it("shows a message and does not fail without data", () => {
		render(
			<LineChart
				series={[{ name: "a", t: [0, 1], y: [null, null] }]}
				yDomain={[0, 10]}
				duration={30}
				height={80}
				ariaLabel="空"
			/>,
		);
		expect(screen.getByText("表示できるデータがありません")).toBeVisible();
		render(<LineChart series={[]} ariaLabel="系列なし" />);
		expect(screen.getAllByText("表示できるデータがありません")).toHaveLength(2);
	});

	it("draws a legend for several series", () => {
		render(
			<LineChart
				series={[
					{ name: "赤", t: [0, 1], y: [1, 2] },
					{ name: "緑", t: [0, 1], y: [2, 3] },
					{ name: "青", t: [0, 1], y: [2, 3] },
					{ name: "近赤外", t: [0, 1], y: [2, 3] },
					{ name: "五本目", t: [0, 1], y: [2, 3] },
				]}
				ariaLabel="多系列"
			/>,
		);
		expect(screen.getByText("五本目")).toBeVisible();
	});

	it("moves the cursor to the current time", () => {
		render(
			<LineChart series={series} currentTime={5} duration={20} ariaLabel="x" />,
		);
		expect(screen.getByTestId("chart-cursor")).toHaveStyle({ left: "25%" });
	});

	it("seeks to the clicked position, also while dragging", () => {
		const onSeek = vi.fn();
		render(
			<LineChart
				series={series}
				duration={10}
				onSeek={onSeek}
				ariaLabel="脈波"
			/>,
		);
		const slider = screen.getByRole("slider", { name: "脈波（再生位置）" });
		mockRect(slider);
		HTMLElement.prototype.setPointerCapture = vi.fn();

		fireEvent.pointerMove(slider, { clientX: 120 });
		expect(onSeek).not.toHaveBeenCalled();

		fireEvent.pointerDown(slider, { clientX: 200 });
		expect(onSeek).toHaveBeenLastCalledWith(5);
		fireEvent.pointerMove(slider, { clientX: 250 });
		expect(onSeek).toHaveBeenLastCalledWith(7.5);
		fireEvent.pointerMove(slider, { clientX: 9999 });
		expect(onSeek).toHaveBeenLastCalledWith(10);
		fireEvent.pointerUp(slider, { clientX: 250 });
		fireEvent.pointerMove(slider, { clientX: 120 });
		expect(onSeek).toHaveBeenCalledTimes(3);

		fireEvent.pointerDown(slider, { clientX: 0 });
		expect(onSeek).toHaveBeenLastCalledWith(0);
		fireEvent.pointerCancel(slider);
		fireEvent.pointerMove(slider, { clientX: 150 });
		expect(onSeek).toHaveBeenCalledTimes(4);
		Reflect.deleteProperty(HTMLElement.prototype, "setPointerCapture");
	});

	it("ignores a click when the chart has no width", () => {
		const onSeek = vi.fn();
		render(<LineChart series={series} onSeek={onSeek} ariaLabel="x" />);
		fireEvent.pointerDown(screen.getByRole("slider"), { clientX: 10 });
		expect(onSeek).not.toHaveBeenCalled();
	});

	it("moves by one second with the left and right keys", async () => {
		const user = userEvent.setup();
		const onSeek = vi.fn();
		const { rerender } = render(
			<LineChart
				series={series}
				duration={10}
				currentTime={3}
				onSeek={onSeek}
				ariaLabel="脈波"
			/>,
		);
		const slider = screen.getByRole("slider");
		expect(slider).toHaveAttribute("aria-valuetext", "0:03.0");
		slider.focus();
		await user.keyboard("{ArrowRight}");
		expect(onSeek).toHaveBeenLastCalledWith(4);
		await user.keyboard("{ArrowLeft}");
		expect(onSeek).toHaveBeenLastCalledWith(2);
		await user.keyboard("a");
		expect(onSeek).toHaveBeenCalledTimes(2);

		rerender(
			<LineChart
				series={series}
				duration={10}
				currentTime={0.4}
				onSeek={onSeek}
				ariaLabel="脈波"
			/>,
		);
		await user.keyboard("{ArrowLeft}");
		expect(onSeek).toHaveBeenLastCalledWith(0);
		rerender(
			<LineChart
				series={series}
				duration={10}
				currentTime={9.5}
				onSeek={onSeek}
				ariaLabel="脈波"
			/>,
		);
		await user.keyboard("{ArrowRight}");
		expect(onSeek).toHaveBeenLastCalledWith(10);
		rerender(
			<LineChart
				series={series}
				duration={10}
				onSeek={onSeek}
				ariaLabel="脈波"
			/>,
		);
		await user.keyboard("{ArrowRight}");
		expect(onSeek).toHaveBeenLastCalledWith(1);
	});
});

describe("SegmentTimeline", () => {
	const tracks = [
		{
			id: "speech",
			label: "発話",
			segments: [
				{ t0: 1, t1: 3, label: "こんにちは" },
				{ t0: 5, t1: 5, label: "一瞬", tone: "warning" as const },
				{ t0: 8, t1: 20, label: "超過", tone: "negative" as const },
				{ t0: 12, t1: 15, label: "範囲外", tone: "positive" as const },
			],
		},
		{ id: "empty", label: "空の行", segments: [] },
	];

	it("seeks to the start of the clicked segment", async () => {
		const user = userEvent.setup();
		const onSeek = vi.fn();
		render(<SegmentTimeline duration={10} tracks={tracks} onSeek={onSeek} />);
		await user.click(
			screen.getByRole("button", { name: "こんにちは 0:01.0〜0:03.0" }),
		);
		expect(onSeek).toHaveBeenCalledWith(1);
		await user.click(screen.getByRole("button", { name: /一瞬/ }));
		expect(onSeek).toHaveBeenLastCalledWith(5);
		expect(screen.getByTitle("こんにちは 0:01.0〜0:03.0")).toBeVisible();
	});

	it("does not fail for zero-length or out-of-range segments", () => {
		render(<SegmentTimeline duration={10} tracks={tracks} />);
		expect(screen.getByRole("button", { name: /一瞬/ })).toHaveStyle({
			width: "0%",
		});
		expect(screen.getByRole("button", { name: /超過/ })).toHaveStyle({
			width: "20%",
		});
		expect(screen.getByRole("button", { name: /範囲外/ })).toHaveStyle({
			left: "100%",
		});
		expect(screen.getByRole("button", { name: /一瞬/ })).toBeDisabled();
		expect(screen.getByText("空の行")).toBeVisible();
	});

	it("survives a zero duration and shows the current time", () => {
		const { rerender } = render(
			<SegmentTimeline duration={0} tracks={tracks} currentTime={4} />,
		);
		for (const cursor of screen.getAllByTestId("timeline-cursor")) {
			expect(cursor).toHaveStyle({ left: "100%" });
		}
		rerender(<SegmentTimeline duration={20} tracks={tracks} currentTime={5} />);
		expect(screen.getAllByTestId("timeline-cursor")).toHaveLength(2);
		expect(screen.getAllByTestId("timeline-cursor")[0]).toHaveStyle({
			left: "25%",
		});
		rerender(<SegmentTimeline duration={20} tracks={tracks} />);
		expect(screen.queryByTestId("timeline-cursor")).toBeNull();
	});
});

function Probe() {
	const clock = useMediaClock();
	useEffect(() => {
		clock.seek(1);
	}, [clock]);
	return (
		<>
			<SyncedVideo src="/a.mp4" clock={clock} />
			<output>{clock.time}</output>
		</>
	);
}

describe("SyncedVideo", () => {
	it("binds the video to the clock and releases it on unmount", () => {
		const bind = vi.fn();
		const clock: MediaClock = {
			time: 0,
			duration: 0,
			playing: false,
			seek: vi.fn(),
			play: vi.fn(),
			pause: vi.fn(),
			bind,
		};
		const { container, rerender, unmount } = render(
			<SyncedVideo src="/a.mp4" clock={clock} className="w-full" />,
		);
		const video = container.querySelector("video");
		expect(video).toHaveAttribute("src", "/a.mp4");
		expect(bind).toHaveBeenCalledTimes(1);
		expect(bind).toHaveBeenLastCalledWith(video);
		// 時計の関数が作り直されても、付け外しは起きない。
		rerender(<SyncedVideo src="/a.mp4" clock={{ ...clock, seek: vi.fn() }} />);
		expect(bind).toHaveBeenCalledTimes(1);
		unmount();
		expect(bind).toHaveBeenLastCalledWith(null);
	});

	it("connects the media clock to the video position", () => {
		render(<Probe />);
		expect(screen.getByRole("status")).toHaveTextContent("1");
	});
});
