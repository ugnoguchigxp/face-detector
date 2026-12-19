import type { Video } from "@shared/schemas/video.schema";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../test/render-with-providers";
import { RECORD_ADVICE_TEXT } from "../domains/videos/record-panel";
import { VideosView } from "./videos-view";

vi.mock("../data/upload.browser", () => ({ sendUpload: vi.fn() }));

function makeVideo(index: number, overrides: Partial<Video> = {}): Video {
	return {
		id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
		originalName: `動画${index}.mp4`,
		mediaType: "video/mp4",
		sizeBytes: 5 * 1024 * 1024,
		durationSec: 65,
		fps: 30,
		width: 1280,
		height: 720,
		hasAudio: true,
		createdAt: new Date(2026, 11, index, 10, 30).toISOString(),
		...overrides,
	};
}

let respond: () => Response;

beforeEach(() => {
	respond = () => Response.json({ videos: [] });
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => respond()),
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

function renderView() {
	const rootRoute = createRootRoute();
	const videosRoute = createRoute({
		getParentRoute: () => rootRoute,
		path: "/videos",
		component: VideosView,
	});
	const detailRoute = createRoute({
		getParentRoute: () => rootRoute,
		path: "/videos/$videoId",
		component: () => <p>detail</p>,
	});
	const router = createRouter({
		routeTree: rootRoute.addChildren([videosRoute, detailRoute]),
		history: createMemoryHistory({ initialEntries: ["/videos"] }),
	});
	return renderWithProviders(<RouterProvider router={router} />);
}

describe("VideosView", () => {
	it("shows the three notes and guidance for an empty list", async () => {
		renderView();
		expect(await screen.findByRole("heading", { name: "動画" })).toBeVisible();
		expect(await screen.findByText(/まだ動画がありません/)).toBeVisible();
		expect(
			screen.getAllByText("映っている本人の了承を得た動画だけ"),
		).toHaveLength(2);
		expect(
			screen.getAllByText(/登録後、動画ごとに同意の内容を記録します。/),
		).toHaveLength(2);
		expect(screen.getByText(RECORD_ADVICE_TEXT)).toBeVisible();
	});

	it("lists videos with links to their pages", async () => {
		respond = () =>
			Response.json({
				videos: [
					makeVideo(1),
					makeVideo(2, { hasAudio: false, originalName: "無音.mov" }),
				],
			});
		renderView();
		const link = await screen.findByRole("link", { name: "無音.mov" });
		expect(link).toHaveAttribute(
			"href",
			"/videos/00000000-0000-4000-8000-000000000002",
		);
		const row = link.closest("tr") as HTMLElement;
		expect(within(row).getByText("1:05")).toBeVisible();
		expect(within(row).getByText("1280×720")).toBeVisible();
		expect(within(row).getByText("なし")).toBeVisible();
		expect(within(row).getByText("5.0 MB")).toBeVisible();
		expect(within(row).getByText("2026/12/02 10:30")).toBeVisible();
		expect(screen.getByRole("link", { name: "動画1.mp4" })).toBeVisible();
		// 新しい順（登録日時の降順）。
		const links = screen
			.getAllByRole("link")
			.map((element) => element.textContent);
		expect(links.indexOf("無音.mov")).toBeLessThan(links.indexOf("動画1.mp4"));
	});

	it("pages and sorts the list", async () => {
		respond = () =>
			Response.json({
				videos: Array.from({ length: 12 }, (_, index) => makeVideo(index + 1)),
			});
		renderView();
		await screen.findByRole("link", { name: "動画12.mp4" });
		expect(screen.queryByRole("link", { name: "動画1.mp4" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "2" }));
		expect(
			await screen.findByRole("link", { name: "動画1.mp4" }),
		).toBeVisible();
		fireEvent.click(screen.getByRole("button", { name: "Sort by 長さ" }));
		expect(await screen.findByText("Page 1 of 2")).toBeVisible();
		fireEvent.change(screen.getByLabelText("Rows"), {
			target: { value: "25" },
		});
		expect(
			await screen.findByRole("link", { name: "動画1.mp4" }),
		).toBeVisible();
	});

	it("explains a failed list request", async () => {
		respond = () => Response.json({ message: "boom" }, { status: 500 });
		renderView();
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"動画の一覧を読み込めませんでした。",
		);
		expect(screen.getByRole("heading", { name: "動画" })).toBeVisible();
	});
});
