import type { JobDetail } from "@shared/schemas/job.schema";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../test/render-with-providers";
import { loadArtifact, loadStage } from "../domains/speech/test-data";
import { SpeechView } from "./speech-view";

const jobId = "22222222-2222-4222-8222-222222222222";
const videoId = "11111111-1111-4111-8111-111111111111";

function jobWith(scopes: JobDetail["scopes"]): JobDetail {
	return {
		id: jobId,
		videoId,
		scopes,
		language: "auto",
		status: "succeeded",
		error: null,
		cancelRequested: false,
		createdAt: "2026-12-16T00:00:00.000Z",
		startedAt: null,
		finishedAt: null,
		stages: [],
	};
}

type Routes = Record<string, () => Response>;

function stubApi(routes: Routes) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) => {
			const path = new URL(input.toString(), "http://localhost").pathname;
			return (
				routes[path]?.() ??
				Response.json({ message: "Not found" }, { status: 404 })
			);
		}),
	);
}

function okRoutes(scopes: JobDetail["scopes"]): Routes {
	return {
		[`/api/analyses/${jobId}`]: () => Response.json({ job: jobWith(scopes) }),
		[`/api/analyses/${jobId}/results`]: () =>
			Response.json({
				results: [
					loadStage("speech"),
					loadStage("voice"),
					loadStage("lipsync"),
				],
			}),
		[`/api/analyses/${jobId}/artifacts/voice/pitch.json`]: () =>
			Response.json(loadArtifact("voice", "pitch.json")),
		[`/api/analyses/${jobId}/artifacts/lipsync/mouth_audio.json`]: () =>
			Response.json(loadArtifact("lipsync", "mouth_audio.json")),
	};
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("SpeechView", () => {
	it("shows the video, transcript, timeline, voice and lipsync from the job results", async () => {
		stubApi(okRoutes(["speech", "expression"]));
		const { container } = renderWithProviders(<SpeechView jobId={jobId} />);
		const page = screen.getByRole("region", { name: "発話" });
		expect(page.getAttribute("data-job-id")).toBe(jobId);
		expect(screen.getByText("読み込み中…")).toBeVisible();

		const list = await screen.findByRole("list", { name: "発話の一覧" });
		expect(within(list).getAllByRole("button")).toHaveLength(1);
		expect(container.querySelector("video")).toHaveAttribute(
			"src",
			`/api/videos/${videoId}/file`,
		);
		expect(screen.getByRole("region", { name: "時間軸" })).toBeVisible();
		expect(screen.getByRole("region", { name: "声の調子" })).toBeVisible();
		expect(
			screen.getByRole("region", { name: "口の動きと読唇" }),
		).toBeVisible();
		expect(
			await screen.findByRole("img", { name: "口の動きと音声の大きさ" }),
		).toBeVisible();
	});

	it("says the analysis does not cover speech when the scope is missing", async () => {
		stubApi(okRoutes(["vitals"]));
		renderWithProviders(<SpeechView jobId={jobId} />);
		expect(
			await screen.findByText("発話の解析は、解析の対象に含まれていません"),
		).toBeVisible();
		expect(screen.queryByRole("region", { name: "文字起こし" })).toBeNull();
	});

	it("explains a missing job and failing results", async () => {
		stubApi({});
		const first = renderWithProviders(<SpeechView jobId={jobId} />);
		expect(
			await screen.findByText("解析を読み込めませんでした。"),
		).toBeVisible();
		first.unmount();

		const routes = okRoutes(["speech"]);
		routes[`/api/analyses/${jobId}/results`] = () =>
			Response.json({ message: "boom" }, { status: 500 });
		stubApi(routes);
		renderWithProviders(<SpeechView jobId={jobId} />);
		await waitFor(() =>
			expect(
				screen.getByText("解析結果を読み込めませんでした。"),
			).toBeVisible(),
		);
	});

	it("explains a job that cannot be read as a missing job", async () => {
		stubApi({ [`/api/analyses/${jobId}`]: () => Response.json({ job: null }) });
		renderWithProviders(<SpeechView jobId={jobId} />);
		expect(
			await screen.findByText("解析を読み込めませんでした。"),
		).toBeVisible();
	});
});
