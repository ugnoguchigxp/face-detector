import type { JobDetail } from "@shared/schemas/job.schema";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../test/render-with-providers";
import { App, createAppQueryClient } from "./App";
import {
	ConfidenceBadge,
	LineChart,
	MetricCard,
	SegmentTimeline,
	StageNotice,
	SyncedVideo,
	useMediaClock,
} from "./components/analysis";
import { DeleteVideoButton } from "./domains/videos/delete-video-button";
import { router } from "./router";

vi.mock("./data/job-events.browser", () => ({
	openJobEvents: () => () => undefined,
}));

const startTransitionWithoutRenderer = router.startTransition;
const videoId = "11111111-1111-4111-8111-111111111111";
const jobId = "22222222-2222-4222-8222-222222222222";
const user = {
	id: "a1a1a1a1-a1a1-41a1-a1a1-a1a1a1a1a1a1",
	email: "user@example.com",
	displayName: "Test User",
	role: "member",
};
const video = {
	id: videoId,
	originalName: "面談.mp4",
	mediaType: "video/mp4",
	sizeBytes: 10,
	durationSec: 2,
	fps: 30,
	width: 320,
	height: 240,
	hasAudio: true,
	createdAt: "2026-12-16T00:00:00.000Z",
};
const job: JobDetail = {
	id: jobId,
	videoId,
	scopes: ["vitals"],
	language: "auto",
	status: "succeeded",
	error: null,
	cancelRequested: false,
	createdAt: "2026-12-16T00:00:00.000Z",
	startedAt: null,
	finishedAt: null,
	stages: [],
};

type Routes = Record<string, () => Response>;

function stubApi(routes: Routes, signedIn = true) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) => {
			const path = new URL(input.toString(), "http://localhost").pathname;
			if (path === "/api/auth/me") {
				return signedIn
					? Response.json({ user })
					: Response.json({ message: "Unauthorized" }, { status: 401 });
			}
			return (
				routes[path]?.() ??
				Response.json({ message: "Not found" }, { status: 404 })
			);
		}),
	);
}

describe("video and analysis pages", () => {
	beforeEach(async () => {
		stubApi({}, false);
		router.startTransition = startTransitionWithoutRenderer;
		await router.navigate({ to: "/" });
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("asks for sign-in before showing videos", async () => {
		const view = userEvent.setup();
		render(<App queryClient={createAppQueryClient()} />);
		await view.click(await screen.findByRole("link", { name: "動画" }));
		expect(
			await screen.findByRole("heading", { name: "ログインが必要です" }),
		).toBeVisible();
		expect(screen.getByRole("link", { name: "ログイン" })).toHaveAttribute(
			"href",
			"/login?redirect=%2Fvideos",
		);
	});

	it("shows the video list page to a signed-in user", async () => {
		stubApi({});
		render(<App queryClient={createAppQueryClient()} />);
		await router.navigate({ to: "/videos" });
		expect(await screen.findByRole("heading", { name: "動画" })).toBeVisible();
	});

	it("composes the video detail page", async () => {
		stubApi({
			[`/api/videos/${videoId}`]: () => Response.json({ video, consent: null }),
		});
		render(<App queryClient={createAppQueryClient()} />);
		await router.navigate({ to: "/videos/$videoId", params: { videoId } });

		expect(
			await screen.findByRole("heading", { name: "面談.mp4" }),
		).toBeVisible();
		expect(screen.getByRole("region", { name: "同意" })).toBeVisible();
		expect(screen.getByRole("region", { name: "解析" })).toBeVisible();
		expect(screen.getByRole("button", { name: "動画を削除" })).toBeVisible();
		expect(document.querySelector("video")).toHaveAttribute(
			"src",
			`/api/videos/${videoId}/file`,
		);
	});

	it("explains missing and failing videos", async () => {
		stubApi({});
		render(<App queryClient={createAppQueryClient()} />);
		await router.navigate({ to: "/videos/$videoId", params: { videoId } });
		expect(
			await screen.findByRole("heading", { name: "動画が見つかりません" }),
		).toBeVisible();

		stubApi({
			[`/api/videos/${jobId}`]: () =>
				Response.json({ message: "boom" }, { status: 500 }),
		});
		await router.navigate({
			to: "/videos/$videoId",
			params: { videoId: jobId },
		});
		expect(
			await screen.findByRole("heading", {
				name: "動画を読み込めませんでした",
			}),
		).toBeVisible();
	});

	it("shows the analysis pages inside the shared layout", async () => {
		stubApi({
			[`/api/analyses/${jobId}`]: () => Response.json({ job }),
		});
		const view = userEvent.setup();
		render(<App queryClient={createAppQueryClient()} />);
		await router.navigate({ to: "/analyses/$jobId", params: { jobId } });

		expect(
			await screen.findByRole("heading", { name: "解析結果" }),
		).toBeVisible();
		expect(screen.getByText("状態: 完了")).toBeVisible();
		expect(screen.getByRole("link", { name: "← 動画に戻る" })).toHaveAttribute(
			"href",
			`/videos/${videoId}`,
		);
		expect(screen.getByRole("region", { name: "概要" })).toBeVisible();

		const tabs = within(
			screen.getByRole("navigation", { name: "解析結果のページ" }),
		);
		await view.click(tabs.getByRole("link", { name: "発話" }));
		expect(await screen.findByRole("region", { name: "発話" })).toBeVisible();
		await view.click(tabs.getByRole("link", { name: "顔パーツ" }));
		expect(
			await screen.findByRole("region", { name: "顔パーツ" }),
		).toBeVisible();
		await waitFor(() =>
			expect(router.state.location.pathname).toBe(
				`/analyses/${jobId}/faceparts`,
			),
		);
	});

	it("explains missing and failing analyses", async () => {
		stubApi({});
		render(<App queryClient={createAppQueryClient()} />);
		await router.navigate({ to: "/analyses/$jobId", params: { jobId } });
		expect(
			await screen.findByRole("heading", { name: "解析が見つかりません" }),
		).toBeVisible();

		stubApi({
			[`/api/analyses/${videoId}`]: () =>
				Response.json({ message: "boom" }, { status: 500 }),
		});
		await router.navigate({
			to: "/analyses/$jobId",
			params: { jobId: videoId },
		});
		expect(
			await screen.findByRole("heading", {
				name: "解析を読み込めませんでした",
			}),
		).toBeVisible();
	});
});

function ClockProbe() {
	const clock = useMediaClock();
	clock.seek(1);
	clock.play();
	clock.pause();
	clock.bind(null);
	return <SyncedVideo src="/a.mp4" clock={clock} />;
}

describe("analysis components", () => {
	it("renders the shared analysis components together", () => {
		renderWithProviders(
			<>
				<ConfidenceBadge value={0.5} />
				<ConfidenceBadge value={null} />
				<MetricCard label="心拍" value="72" unit="bpm" />
				<MetricCard label="呼吸" value={null} />
				<LineChart series={[]} ariaLabel="脈波" />
				<SegmentTimeline
					duration={10}
					tracks={[{ id: "a", label: "発話", segments: [] }]}
				/>
				<StageNotice result={null} stageLabel="健康指標" />
				<ClockProbe />
				<DeleteVideoButton videoId={videoId} onDeleted={() => undefined} />
			</>,
		);
		expect(screen.getByText("心拍")).toBeVisible();
		expect(screen.getByText("72")).toBeVisible();
		expect(screen.getByText("呼吸")).toBeVisible();
		expect(screen.getByRole("img", { name: "脈波" })).toBeInTheDocument();
		expect(screen.getByText("発話")).toBeVisible();
		expect(screen.getByText(/健康指標/)).toBeVisible();
		expect(screen.getByRole("button", { name: "動画を削除" })).toBeVisible();
	});
});
