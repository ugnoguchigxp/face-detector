import { readFileSync } from "node:fs";
import path from "node:path";
import type { JobDetail } from "@shared/schemas/job.schema";
import {
	type StageResult,
	stageResultSchema,
} from "@shared/schemas/stage-result.schema";
import { STAGES } from "@shared/schemas/stages";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../test/render-with-providers";
import { ResultsView } from "./results-view";

const jobId = "22222222-2222-4222-8222-222222222222";
const videoId = "11111111-1111-4111-8111-111111111111";
const ROOT = path.resolve(process.cwd(), "fixtures/job-synthetic/stages");

function readFixture(relative: string): string {
	return readFileSync(path.join(ROOT, relative), "utf8");
}

const RESULTS: StageResult[] = STAGES.flatMap((stage) => {
	try {
		return [
			stageResultSchema.parse(JSON.parse(readFixture(`${stage}/result.json`))),
		];
	} catch {
		return [];
	}
});

function job(scopes: JobDetail["scopes"]): JobDetail {
	return {
		id: jobId,
		videoId,
		scopes,
		language: "auto",
		status: "succeeded",
		error: null,
		cancelRequested: false,
		createdAt: "2026-12-16T00:00:00.000Z",
		startedAt: "2026-12-16T00:00:01.000Z",
		finishedAt: "2026-12-16T00:00:09.000Z",
		stages: [],
	};
}

type Setup = {
	scopes?: JobDetail["scopes"];
	results?: StageResult[];
	jobStatus?: number;
	resultsStatus?: number;
	hang?: boolean;
};

let calls: string[] = [];

function stubApi({
	scopes = ["vitals", "appearance", "expression", "speech", "faceparts"],
	results = RESULTS,
	jobStatus = 200,
	resultsStatus = 200,
	hang = false,
}: Setup = {}) {
	calls = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) => {
			const url = new URL(input.toString(), "http://localhost").pathname;
			calls.push(url);
			if (hang) return new Promise<Response>(() => undefined);
			if (url === `/api/analyses/${jobId}`) {
				return jobStatus === 200
					? new Response(JSON.stringify({ job: job(scopes) }))
					: new Response("boom", { status: jobStatus });
			}
			if (url === `/api/analyses/${jobId}/results`) {
				return resultsStatus === 200
					? new Response(JSON.stringify({ results }))
					: new Response("boom", { status: resultsStatus });
			}
			const match = url.match(/\/artifacts\/([^/]+)\/(.+)$/);
			if (match) {
				try {
					return new Response(readFixture(`${match[1]}/${match[2]}`));
				} catch {
					return new Response("not found", { status: 404 });
				}
			}
			return new Response("not found", { status: 404 });
		}),
	);
}

beforeEach(() => {
	stubApi();
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("ResultsView", () => {
	it("shows the fixed notice and a loading state first", () => {
		stubApi({ hang: true });
		renderWithProviders(<ResultsView jobId={jobId} />);
		expect(
			screen.getByText(
				"この結果は動画から推定した参考値です。医療上の診断や、人の内面の判定ではありません。",
			),
		).toBeVisible();
		expect(screen.getByText("読み込み中…")).toBeVisible();
		expect(screen.getByLabelText("概要")).toHaveAttribute("data-job-id", jobId);
	});

	it("shows the main values of every section for a full result", async () => {
		const { container } = renderWithProviders(<ResultsView jobId={jobId} />);
		// 心拍 72、目の色の分類名、最も多い表情、所見の題。
		expect(await screen.findByText("72")).toBeVisible();
		expect(screen.getByText("茶色")).toBeVisible();
		expect(screen.getByText("平静な表情", { selector: "span" })).toBeVisible();
		expect(await screen.findByText("心拍は安静時の範囲")).toBeVisible();
		expect(
			screen.getByText(
				"表情の分類であり、内面の感情を示すものではありません。",
			),
		).toBeVisible();
		expect(screen.getByText(/照明の影響を受けます/)).toBeVisible();
		// ページ上部の固定文と、レポートの disclaimer。
		expect(
			screen.getAllByText(
				"この結果は動画から推定した参考値です。医療上の診断や、人の内面の判定ではありません。",
			),
		).toHaveLength(2);
		const video = container.querySelector("video");
		expect(video).toHaveAttribute("src", `/api/videos/${videoId}/file`);
		// ethnicity は同意していないので、存在しない。
		expect(screen.queryByText("人種の推定")).toBeNull();
		expect(screen.queryByText(/個別に同意された項目/)).toBeNull();
		expect(await screen.findByText("95%")).toBeVisible();
	});

	it("moves the video when a finding's evidence is clicked", async () => {
		const { container } = renderWithProviders(<ResultsView jobId={jobId} />);
		await screen.findByText("心拍は安静時の範囲");
		const video = container.querySelector("video") as HTMLVideoElement;
		fireEvent.click(
			screen.getByRole("button", { name: /The quick brown fox/ }),
		);
		await waitFor(() => expect(video.currentTime).toBe(15));
	});

	it("shows the not-in-scope text only for items without consent", async () => {
		stubApi({ scopes: ["expression"] });
		renderWithProviders(<ResultsView jobId={jobId} />);
		await screen.findByText("平静な表情", { selector: "span" });
		expect(
			screen.getAllByText("この項目は解析の対象に含まれていません。"),
		).toHaveLength(2);
		expect(screen.queryByText("72")).toBeNull();
	});

	it("shows only notices for stages that did not produce results", async () => {
		const results = RESULTS.filter(
			(result) => !["vitals", "report"].includes(result.stage),
		).map((result) =>
			result.stage === "expression"
				? { ...result, status: "skipped" as const, reason: "no_face" as const }
				: result,
		);
		stubApi({ results });
		renderWithProviders(<ResultsView jobId={jobId} />);
		expect(await screen.findByText("健康指標: 未実行")).toBeVisible();
		expect(screen.getByText("所見レポート: 未実行")).toBeVisible();
		expect(screen.getByText("表情: 実行しませんでした")).toBeVisible();
	});

	it("shows the ethnicity section only with consent and an ok result", async () => {
		const ethnicity = stageResultSchema.parse({
			schemaVersion: 1,
			stage: "ethnicity",
			status: "ok",
			reason: null,
			message: null,
			startedAt: "2026-12-16T00:00:00.000Z",
			finishedAt: "2026-12-16T00:00:01.000Z",
			models: [],
			metrics: [
				{
					key: "ethnicity.estimate",
					value: "asian",
					unit: "category",
					confidence: 0.7,
					window: null,
					method: "test",
					quality: { usableRatio: null, notes: [] },
					detail: { probabilities: { asian: 0.9 }, caveat: "注意書き" },
				},
			],
			segments: [],
			artifacts: [],
		});
		stubApi({
			scopes: ["appearance", "ethnicity"],
			results: [...RESULTS, ethnicity],
		});
		const { user } = renderWithProviders(<ResultsView jobId={jobId} />);
		const toggle = await screen.findByRole("button", {
			name: /個別に同意された項目です。表示する/,
		});
		expect(screen.queryByText("注意書き")).toBeNull();
		await user.click(toggle);
		expect(screen.getByText("注意書き")).toBeVisible();
	});

	it("shows an error when the job or the results cannot be loaded", async () => {
		stubApi({ jobStatus: 500 });
		const first = renderWithProviders(<ResultsView jobId={jobId} />);
		expect(await screen.findByText(/結果を読み込めませんでした/)).toBeVisible();
		first.unmount();
		stubApi({ resultsStatus: 500 });
		renderWithProviders(<ResultsView jobId={jobId} />);
		expect(await screen.findByText(/結果を読み込めませんでした/)).toBeVisible();
		expect(screen.queryByText("健康指標")).toBeNull();
	});
});
