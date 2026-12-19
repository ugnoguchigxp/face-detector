import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SubjectPicker } from "./subject-picker";

const videoId = "11111111-1111-4111-8111-111111111111";

function setup(
	media: { w: number; h: number },
	box: { w: number; h: number },
	value: { t: number; x: number; y: number } | null = null,
) {
	const onChange = vi.fn();
	const view = render(
		<SubjectPicker videoId={videoId} value={value} onChange={onChange} />,
	);
	const element = document.querySelector("video") as HTMLVideoElement;
	vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
		left: 10,
		top: 20,
		width: box.w,
		height: box.h,
		right: 10 + box.w,
		bottom: 20 + box.h,
		x: 10,
		y: 20,
		toJSON: () => ({}),
	});
	Object.defineProperty(element, "videoWidth", { value: media.w });
	Object.defineProperty(element, "videoHeight", { value: media.h });
	Object.defineProperty(element, "duration", { value: 4, configurable: true });
	Object.defineProperty(element, "currentTime", {
		value: 1,
		writable: true,
	});
	return { element, onChange, view };
}

describe("SubjectPicker", () => {
	it("shows the video of the given id and the guidance", () => {
		const { element } = setup({ w: 1600, h: 900 }, { w: 400, h: 800 });
		expect(element).toHaveAttribute("src", `/api/videos/${videoId}/file`);
		expect(
			screen.getByText(
				"本人だけが映る動画を使い、解析したい区間の顔を指定してください。",
			),
		).toBeVisible();
		expect(screen.getByText("指定していません（任意）。")).toBeVisible();
	});

	it("maps clicks on a wide video in a tall box and ignores the padding", () => {
		const { element, onChange } = setup(
			{ w: 1600, h: 900 },
			{ w: 400, h: 800 },
		);
		fireEvent.click(element, { clientX: 10, clientY: 20 + 287.5 });
		expect(onChange).toHaveBeenLastCalledWith({ t: 1, x: 0, y: 0 });
		fireEvent.click(element, { clientX: 10 + 400, clientY: 20 + 512.5 });
		expect(onChange).toHaveBeenLastCalledWith({ t: 1, x: 1, y: 1 });
		onChange.mockClear();
		fireEvent.click(element, { clientX: 210, clientY: 20 + 100 });
		fireEvent.click(element, { clientX: 210, clientY: 20 + 700 });
		expect(onChange).not.toHaveBeenCalled();
	});

	it("maps clicks on a tall video in a wide box and ignores the padding", () => {
		const { element, onChange } = setup(
			{ w: 900, h: 1600 },
			{ w: 800, h: 400 },
		);
		fireEvent.click(element, { clientX: 10 + 287.5, clientY: 20 });
		expect(onChange).toHaveBeenLastCalledWith({ t: 1, x: 0, y: 0 });
		fireEvent.click(element, { clientX: 10 + 512.5, clientY: 20 + 400 });
		expect(onChange).toHaveBeenLastCalledWith({ t: 1, x: 1, y: 1 });
		onChange.mockClear();
		fireEvent.click(element, { clientX: 10 + 100, clientY: 220 });
		expect(onChange).not.toHaveBeenCalled();
	});

	it("keeps the seek bar disabled until the video is known, then seeks", () => {
		const { element } = setup({ w: 400, h: 300 }, { w: 400, h: 300 });
		const range = screen.getByRole("slider", { name: /指定する時刻/ });
		expect(range).toBeDisabled();
		fireEvent.loadedMetadata(element);
		expect(range).toBeEnabled();
		expect(range).toHaveAttribute("max", "4");
		fireEvent.change(range, { target: { value: "2.5" } });
		expect(element.currentTime).toBe(2.5);
		expect(screen.getByText("指定する時刻（2.5 秒）")).toBeVisible();
		(element as { currentTime: number }).currentTime = 3;
		fireEvent.timeUpdate(element);
		expect(screen.getByText("指定する時刻（3.0 秒）")).toBeVisible();
	});

	it("keeps the default aspect ratio while the video size is unknown", () => {
		const { element } = setup({ w: 0, h: 0 }, { w: 400, h: 300 });
		fireEvent.loadedMetadata(element);
		expect((element.parentElement as HTMLElement).style.aspectRatio).toBe(
			"16 / 9",
		);
	});

	it("matches the frame to the video's aspect ratio", () => {
		const { element } = setup({ w: 900, h: 1600 }, { w: 400, h: 300 });
		fireEvent.loadedMetadata(element);
		expect((element.parentElement as HTMLElement).style.aspectRatio).toBe(
			"900 / 1600",
		);
	});

	it("shows the marker near the picked time and can cancel the pick", () => {
		const hint = { t: 1, x: 0.25, y: 0.75 };
		const { element, onChange } = setup(
			{ w: 400, h: 300 },
			{ w: 400, h: 300 },
			hint,
		);
		fireEvent.loadedMetadata(element);
		fireEvent.change(screen.getByRole("slider"), { target: { value: "1.2" } });
		const marker = screen.getByTestId("subject-marker");
		expect(marker).toHaveStyle({ left: "25%", top: "75%" });
		expect(screen.getByText(/指定済み: 1\.0 秒の位置/)).toBeVisible();
		fireEvent.change(screen.getByRole("slider"), { target: { value: "3" } });
		expect(screen.queryByTestId("subject-marker")).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "指定を取り消す" }));
		expect(onChange).toHaveBeenCalledWith(null);
	});
});
