import { CONSENT_POLICY } from "@shared/consent-policy";
import type { Consent, Scope } from "@shared/schemas/consent.schema";
import type { Job, JobDetail, JobStage } from "@shared/schemas/job.schema";
import { reasonCodeSchema } from "@shared/schemas/stage-result.schema";
import { planStages, type StageName } from "@shared/schemas/stages";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../../test/render-with-providers";
import { AnalysisPanel } from "./analysis-panel";
import { formatDateTime, REASON_TEXT, stageLabel } from "./stage-text";

const events = vi.hoisted(() => ({ open: vi.fn(), close: vi.fn() }));
vi.mock("../../data/job-events.browser", () => ({
	openJobEvents: (url: string) => {
		events.open(url);
		return events.close;
	},
}));

const videoId = "11111111-1111-4111-8111-111111111111";
const jobId = "22222222-2222-4222-8222-222222222222";
const oldJobId = "33333333-3333-4333-8333-333333333333";
const ALL: Scope[] = [
	"vitals",
	"appearance",
	"ethnicity",
	"expression",
	"speech",
	"faceparts",
];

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

function consentOf(overrides: Partial<Consent> = {}): Consent {
	return {
		id: "c1",
		videoId,
		policyVersion: CONSENT_POLICY.version,
		scopes: ALL,
		method: "self",
		subjectName: null,
		subjectHint: null,
		hasEvidence: false,
		grantedAt: "2026-12-16T00:00:00.000Z",
		...overrides,
	};
}

function stage(name: StageName, overrides: Partial<JobStage> = {}): JobStage {
	return {
		stage: name,
		status: "pending",
		progress: 0,
		note: null,
		reason: null,
		message: null,
		startedAt: null,
		finishedAt: null,
		...overrides,
	};
}

function detail(overrides: Partial<JobDetail> = {}): JobDetail {
	return {
		id: jobId,
		videoId,
		scopes: ["vitals"],
		language: "auto",
		status: "running",
		error: null,
		cancelRequested: false,
		createdAt: "2026-12-16T01:00:00.000Z",
		startedAt: "2026-12-16T01:00:01.000Z",
		finishedAt: null,
		stages: [
			stage("prepare", { status: "ok", progress: 1 }),
			stage("vitals", {
				status: "running",
				progress: 0.5,
				note: "脈波を抽出中",
			}),
			stage("report"),
		],
		...overrides,
	};
}

function summary(job: JobDetail): Job {
	const { stages: _stages, ...rest } = job;
	return rest;
}

type Server = {
	consent: Consent | null;
	jobs: Job[];
	detail: JobDetail | null;
	createResponse: () => Response;
	cancelResponse: () => Response;
	calls: { method: string; path: string; body: unknown }[];
};

let server: Server;

function stubFetch() {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const path = new URL(input.toString(), "http://localhost").pathname;
			const method = init?.method ?? "GET";
			const body =
				typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			server.calls.push({ method, path, body });
			if (method === "GET" && path === `/api/videos/${videoId}`) {
				return Response.json({ video, consent: server.consent });
			}
			if (method === "GET" && path === `/api/videos/${videoId}/analyses`) {
				return Response.json({ jobs: server.jobs });
			}
			if (method === "POST" && path === `/api/videos/${videoId}/analyses`) {
				return server.createResponse();
			}
			if (
				method === "GET" &&
				path.startsWith("/api/analyses/") &&
				server.detail
			) {
				return Response.json({ job: server.detail });
			}
			if (method === "POST" && path === `/api/analyses/${jobId}/cancel`) {
				return server.cancelResponse();
			}
			return Response.json({ message: "Not found" }, { status: 404 });
		}),
	);
}

function renderPanel() {
	const rootRoute = createRootRoute({
		component: () => <AnalysisPanel videoId={videoId} />,
	});
	const resultRoute = createRoute({
		getParentRoute: () => rootRoute,
		path: "/analyses/$jobId",
		component: () => null,
	});
	const router = createRouter({
		routeTree: rootRoute.addChildren([resultRoute]),
		history: createMemoryHistory({ initialEntries: ["/"] }),
	});
	return renderWithProviders(<RouterProvider router={router} />);
}

beforeEach(() => {
	events.open.mockClear();
	events.close.mockClear();
	server = {
		consent: consentOf(),
		jobs: [],
		detail: null,
		createResponse: () => Response.json({ job: detail() }, { status: 201 }),
		cancelResponse: () =>
			Response.json({ job: detail({ cancelRequested: true }) }),
		calls: [],
	};
	stubFetch();
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("AnalysisPanel: what is shown", () => {
	it("asks for consent first when there is none", async () => {
		server.consent = null;
		renderPanel();
		expect(
			await screen.findByText("解析を始めるには、先に同意を記録してください。"),
		).toBeVisible();
		expect(screen.queryByRole("form")).toBeNull();
		expect(screen.queryByRole("button", { name: "解析を開始" })).toBeNull();
	});

	it("asks for the evidence file when a written consent has none", async () => {
		server.consent = consentOf({ method: "written", hasEvidence: false });
		renderPanel();
		expect(
			await screen.findByText(
				"同意の証拠のファイルを追加すると、解析を開始できます。",
			),
		).toBeVisible();
		expect(screen.queryByRole("button", { name: "解析を開始" })).toBeNull();
	});

	it("shows the form for a written consent that has evidence", async () => {
		server.consent = consentOf({ method: "written", hasEvidence: true });
		renderPanel();
		expect(
			await screen.findByRole("button", { name: "解析を開始" }),
		).toBeVisible();
	});

	it("shows only the progress while a job is queued or running", async () => {
		server.jobs = [summary(detail())];
		server.detail = detail();
		renderPanel();
		expect(
			await screen.findByRole("region", { name: "解析の進捗" }),
		).toBeVisible();
		expect(screen.queryByRole("button", { name: "解析を開始" })).toBeNull();
		expect(screen.queryByRole("region", { name: "過去の解析" })).toBeNull();
		expect(events.open).toHaveBeenCalledWith(`/api/analyses/${jobId}/events`);
	});

	it("shows the form and the history otherwise", async () => {
		server.jobs = [
			summary(
				detail({
					id: oldJobId,
					status: "succeeded",
					scopes: ["vitals", "speech"],
				}),
			),
		];
		renderPanel();
		expect(
			await screen.findByRole("button", { name: "解析を開始" }),
		).toBeVisible();
		const history = screen.getByRole("region", { name: "過去の解析" });
		expect(
			within(history).getByText("健康指標、音声・発話・読唇"),
		).toBeVisible();
		expect(within(history).getByText("完了")).toBeVisible();
		expect(
			within(history).getByRole("link", { name: "結果を見る" }),
		).toHaveAttribute("href", `/analyses/${oldJobId}`);
	});

	it("hides the history when there are no jobs", async () => {
		renderPanel();
		await screen.findByRole("button", { name: "解析を開始" });
		expect(screen.queryByRole("region", { name: "過去の解析" })).toBeNull();
	});

	it("offers a fresh confirmation after a queued speech job was rejected", async () => {
		server.jobs = [
			summary(
				detail({
					status: "failed",
					error: "single_speaker_confirmation_required",
					scopes: ["speech"],
				}),
			),
		];
		renderPanel();
		const history = await screen.findByRole("region", { name: "過去の解析" });
		expect(
			within(history).getByText(/対象者以外の声が入っていないことを確認し/),
		).toBeVisible();
		expect(
			screen.getByRole("checkbox", { name: /対象者以外の声/ }),
		).not.toBeChecked();
		expect(screen.getByRole("button", { name: "解析を開始" })).toBeDisabled();
	});

	it("lists newest jobs first", async () => {
		server.jobs = [
			summary(
				detail({
					id: "a",
					status: "failed",
					createdAt: "2026-12-10T00:00:00.000Z",
				}),
			),
			summary(
				detail({
					id: "b",
					status: "succeeded",
					createdAt: "2026-12-15T00:00:00.000Z",
				}),
			),
			summary(
				detail({
					id: "c",
					status: "canceled",
					createdAt: "2026-12-15T00:00:00.000Z",
				}),
			),
		];
		renderPanel();
		const history = await screen.findByRole("region", { name: "過去の解析" });
		const items = within(history).getAllByRole("listitem");
		expect(items).toHaveLength(3);
		expect(items[0]).toHaveTextContent(
			formatDateTime("2026-12-15T00:00:00.000Z"),
		);
		expect(items[2]).toHaveTextContent(
			formatDateTime("2026-12-10T00:00:00.000Z"),
		);
		expect(items[2]).toHaveTextContent("失敗");
	});

	it("explains loading failures", async () => {
		server.jobs = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => Response.json({ message: "boom" }, { status: 500 })),
		);
		renderPanel();
		expect(
			await screen.findByText("解析の状態を読み込めませんでした。"),
		).toBeVisible();
	});
});

describe("StartForm", () => {
	it("offers only the consented scopes, all selected at first", async () => {
		server.consent = consentOf({ scopes: ["vitals", "expression"] });
		renderPanel();
		await screen.findByRole("button", { name: "解析を開始" });
		const boxes = screen.getAllByRole("checkbox");
		expect(boxes.map((box) => box.parentElement?.textContent?.trim())).toEqual([
			"健康指標",
			"表情と状態",
		]);
		for (const box of boxes) expect(box).toBeChecked();
		expect(screen.queryByLabelText("音声の言語")).toBeNull();
		expect(screen.queryByRole("checkbox", { name: "外部への送信" })).toBeNull();
	});

	it("updates the planned processes as the selection changes", async () => {
		server.consent = consentOf({ scopes: ["vitals", "expression", "speech"] });
		const { user } = renderPanel();
		await screen.findByRole("button", { name: "解析を開始" });
		const planned = () =>
			within(screen.getByRole("region", { name: "実行される処理" }))
				.getAllByRole("listitem")
				.map((item) => item.textContent);
		const expected = (scopes: Scope[]) => planStages(scopes).map(stageLabel);

		expect(planned()).toEqual(expected(["vitals", "expression", "speech"]));
		await user.click(
			screen.getByRole("checkbox", { name: "音声・発話・読唇" }),
		);
		expect(planned()).toEqual(expected(["vitals", "expression"]));
		await user.click(screen.getByRole("checkbox", { name: "表情と状態" }));
		expect(planned()).toEqual(expected(["vitals"]));
	});

	it("cannot start with no items selected", async () => {
		server.consent = consentOf({ scopes: ["vitals"] });
		const { user } = renderPanel();
		const start = await screen.findByRole("button", { name: "解析を開始" });
		expect(start).toBeEnabled();
		await user.click(screen.getByRole("checkbox", { name: "健康指標" }));
		expect(start).toBeDisabled();
		expect(
			screen.getByText("項目を選ぶと、実行される処理が表示されます。"),
		).toBeVisible();
		expect(
			within(
				screen.getByRole("region", { name: "実行される処理" }),
			).queryByRole("listitem"),
		).toBeNull();
		await user.click(start);
		expect(server.calls.some((call) => call.method === "POST")).toBe(false);
	});

	it("keeps ethnicity tied to appearance", async () => {
		server.consent = consentOf({ scopes: ["appearance", "ethnicity"] });
		const { user } = renderPanel();
		await screen.findByRole("button", { name: "解析を開始" });
		const appearance = screen.getByRole("checkbox", { name: "外見" });
		const ethnicity = screen.getByRole("checkbox", { name: "人種の推定" });
		expect(ethnicity).toBeEnabled();
		await user.click(appearance);
		expect(ethnicity).toBeDisabled();
		expect(ethnicity).not.toBeChecked();
		await user.click(appearance);
		expect(ethnicity).toBeEnabled();
		expect(ethnicity).not.toBeChecked();
		await user.click(ethnicity);
		expect(ethnicity).toBeChecked();
	});

	it("sends the selected scopes and language, then shows the progress", async () => {
		const { user } = renderPanel();
		await screen.findByRole("button", { name: "解析を開始" });
		await user.click(
			screen.getByRole("checkbox", { name: "顔パーツの詳細分析" }),
		);
		expect(screen.getByRole("button", { name: "解析を開始" })).toBeDisabled();
		await user.click(screen.getByRole("checkbox", { name: /対象者以外の声/ }));
		await user.selectOptions(screen.getByLabelText("音声の言語"), "ja");
		expect(
			within(screen.getByLabelText("音声の言語"))
				.getAllByRole("option")
				.map((o) => o.textContent),
		).toEqual(["自動", "日本語", "英語"]);

		server.jobs = [summary(detail())];
		server.detail = detail();
		await user.click(screen.getByRole("button", { name: "解析を開始" }));

		const post = server.calls.find((call) => call.method === "POST");
		expect(post).toEqual({
			method: "POST",
			path: `/api/videos/${videoId}/analyses`,
			body: {
				scopes: ["vitals", "appearance", "ethnicity", "expression", "speech"],
				singleSpeakerConfirmed: true,
				language: "ja",
			},
		});
		expect(
			await screen.findByRole("region", { name: "解析の進捗" }),
		).toBeVisible();
		expect(screen.queryByRole("button", { name: "解析を開始" })).toBeNull();
	});

	it("defaults the language to auto", async () => {
		const { user } = renderPanel();
		await screen.findByRole("button", { name: "解析を開始" });
		expect(screen.getByLabelText("音声の言語")).toHaveValue("auto");
		await user.click(screen.getByRole("checkbox", { name: /対象者以外の声/ }));
		await user.click(screen.getByRole("button", { name: "解析を開始" }));
		await waitFor(() =>
			expect(server.calls.find((c) => c.method === "POST")?.body).toMatchObject(
				{
					language: "auto",
				},
			),
		);
	});

	it.each([
		[409, "job_active", "すでに解析が待機中か実行中です"],
		[409, "no_consent", "同意が記録されていません"],
		[409, "evidence_required", "証拠ファイルを追加すると"],
		[422, "scope_not_consented", "同意されていない項目が含まれています"],
		[500, "boom", "解析を開始できませんでした"],
	])("explains a failed start (%i %s)", async (status, code, text) => {
		server.createResponse = () => Response.json({ message: code }, { status });
		const { user } = renderPanel();
		await user.click(
			await screen.findByRole("checkbox", { name: /対象者以外の声/ }),
		);
		await user.click(await screen.findByRole("button", { name: "解析を開始" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(text);
		expect(screen.getByRole("button", { name: "解析を開始" })).toBeEnabled();
	});
});

describe("JobProgress: stages", () => {
	it("shows each stage, the running note and a progressbar", async () => {
		server.jobs = [summary(detail())];
		server.detail = detail();
		renderPanel();
		const region = await screen.findByRole("region", { name: "解析の進捗" });
		// 全体: (1 + 0.5) / 3 = 50%
		const overall = within(region).getByRole("progressbar", {
			name: "全体の進み具合",
		});
		expect(overall).toHaveAttribute("aria-valuenow", "50");
		expect(within(region).getAllByText("50%").length).toBeGreaterThan(0);
		const running = within(region).getByRole("progressbar", {
			name: "健康指標の進み具合",
		});
		expect(running).toHaveAttribute("aria-valuenow", "50");
		expect(running).toHaveAttribute("aria-valuemin", "0");
		expect(running).toHaveAttribute("aria-valuemax", "100");
		expect(within(region).getByText("脈波を抽出中")).toBeVisible();
		expect(within(region).getByText(stageLabel("prepare"))).toBeVisible();
		expect(within(region).getByText(stageLabel("report"))).toBeVisible();
	});

	it("omits the note when the running stage has none", async () => {
		const job = detail({
			stages: [stage("vitals", { status: "running", progress: 0.2 })],
		});
		server.jobs = [summary(job)];
		server.detail = job;
		renderPanel();
		await screen.findByRole("progressbar", { name: "健康指標の進み具合" });
		expect(screen.queryByText("脈波を抽出中")).toBeNull();
	});

	it("tells skipped (calm) and failed stages apart, with reasons", async () => {
		const job = detail({
			stages: [
				stage("prepare", { status: "ok", progress: 1 }),
				stage("speech", { status: "skipped", reason: "no_audio" }),
				stage("lipsync", {
					status: "skipped",
					reason: "dependency_failed",
					message: "音声認識が使えません。",
				}),
				stage("expression", { status: "skipped" }),
				stage("vitals", {
					status: "failed",
					reason: "no_face",
					message: "顔が映っていません。",
				}),
				stage("appearance", { status: "failed" }),
				stage("report", { status: "running", progress: 0.1 }),
			],
		});
		server.jobs = [summary(job)];
		server.detail = job;
		renderPanel();
		const region = await screen.findByRole("region", { name: "解析の進捗" });
		const rows = within(region).getAllByRole("listitem");
		const rowOf = (name: string) =>
			rows.find((row) => row.textContent?.startsWith(name)) as HTMLElement;

		const speech = rowOf(stageLabel("speech"));
		expect(speech).toHaveTextContent(
			`この動画では実行されませんでした（${REASON_TEXT.no_audio}）`,
		);
		expect(within(speech).queryByRole("alert")).toBeNull();
		expect(rowOf(stageLabel("lipsync"))).toHaveTextContent(
			"音声認識が使えません。",
		);
		expect(rowOf(stageLabel("expression"))).toHaveTextContent(
			"この動画では実行されませんでした。",
		);

		const vitals = rowOf(stageLabel("vitals"));
		expect(within(vitals).getByRole("alert")).toHaveTextContent(
			`この処理は失敗しました（${REASON_TEXT.no_face}）`,
		);
		expect(vitals).toHaveTextContent("顔が映っていません。");
		expect(
			within(rowOf(stageLabel("appearance"))).getByRole("alert"),
		).toHaveTextContent("この処理は失敗しました。");
	});

	it("has a Japanese explanation for every reason code", async () => {
		const codes = reasonCodeSchema.options;
		const job = detail({
			stages: codes.map((reason) =>
				stage("speech", { status: "failed", reason }),
			),
		});
		server.jobs = [summary(job)];
		server.detail = job;
		renderPanel();
		const region = await screen.findByRole("region", { name: "解析の進捗" });
		for (const code of codes) {
			expect(REASON_TEXT[code]).toBeTruthy();
			expect(
				within(region).getAllByText(new RegExp(REASON_TEXT[code])).length,
			).toBeGreaterThan(0);
		}
	});

	it("explains that a queued job is waiting", async () => {
		const job = detail({
			status: "queued",
			stages: [stage("prepare"), stage("vitals")],
		});
		server.jobs = [summary(job)];
		server.detail = job;
		renderPanel();
		expect(
			await screen.findByText(
				"順番を待っています（解析プログラムが起動していない場合は開始されません）",
			),
		).toBeVisible();
		expect(
			screen.getByRole("progressbar", { name: "全体の進み具合" }),
		).toHaveAttribute("aria-valuenow", "0");
	});

	it("reports a job that cannot be loaded", async () => {
		server.jobs = [summary(detail())];
		server.detail = null;
		renderPanel();
		expect(
			await screen.findByText("解析の状態を読み込めませんでした。"),
		).toBeVisible();
	});

	it("shows a loading hint until the job arrives", async () => {
		server.jobs = [summary(detail())];
		server.detail = detail();
		renderPanel();
		expect(await screen.findByText("読み込み中…")).toBeVisible();
		await screen.findByRole("region", { name: "解析の進捗" });
	});
});

describe("JobProgress: cancel", () => {
	beforeEach(() => {
		server.jobs = [summary(detail())];
		server.detail = detail();
	});

	it("asks for confirmation, then cancels", async () => {
		const { user } = renderPanel();
		await user.click(await screen.findByRole("button", { name: "解析を中止" }));
		expect(screen.getByText("この解析を中止しますか？")).toBeVisible();
		expect(server.calls.some((c) => c.path.endsWith("/cancel"))).toBe(false);

		await user.click(screen.getByRole("button", { name: "やめる" }));
		expect(screen.queryByText("この解析を中止しますか？")).toBeNull();

		await user.click(screen.getByRole("button", { name: "解析を中止" }));
		await user.click(screen.getByRole("button", { name: "中止する" }));
		await waitFor(() =>
			expect(
				server.calls.filter((c) => c.path === `/api/analyses/${jobId}/cancel`),
			).toHaveLength(1),
		);
		expect(await screen.findByText(/停止しています…/)).toBeVisible();
		expect(screen.getByRole("button", { name: "解析を中止" })).toBeDisabled();
	});

	it("shows the stopping state while cancellation is requested", async () => {
		server.detail = detail({ cancelRequested: true });
		renderPanel();
		expect(await screen.findByText(/停止しています…/)).toBeVisible();
		expect(screen.getByRole("button", { name: "解析を中止" })).toBeDisabled();
	});

	it("explains a failed cancellation", async () => {
		server.cancelResponse = () =>
			Response.json({ message: "already_finished" }, { status: 409 });
		const { user } = renderPanel();
		await user.click(await screen.findByRole("button", { name: "解析を中止" }));
		await user.click(screen.getByRole("button", { name: "中止する" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"この解析はすでに終了しています。",
		);

		server.cancelResponse = () =>
			Response.json({ message: "boom" }, { status: 500 });
		await user.click(screen.getByRole("button", { name: "中止する" }));
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent(
				"中止できませんでした。",
			),
		);
	});
});

describe("JobProgress: finished jobs", () => {
	async function finishedPanel(job: JobDetail) {
		server.jobs = [summary(detail())];
		server.detail = detail();
		const view = renderPanel();
		await screen.findByRole("region", { name: "解析の進捗" });
		// ジョブが終了状態になり、一覧も更新された。
		server.jobs = [summary(job)];
		server.detail = job;
		await view.queryClient.invalidateQueries();
		return view;
	}

	it("links to the result page when the job succeeded", async () => {
		const job = detail({
			status: "succeeded",
			stages: [stage("prepare", { status: "ok", progress: 1 })],
		});
		const view = await finishedPanel(job);
		expect(await screen.findByText("解析が完了しました。")).toBeVisible();
		const progress = screen.getByRole("region", { name: "解析の進捗" });
		expect(
			within(progress).getByRole("link", { name: "結果を見る" }),
		).toHaveAttribute("href", `/analyses/${jobId}`);
		expect(
			within(progress).getByRole("progressbar", { name: "全体の進み具合" }),
		).toHaveAttribute("aria-valuenow", "100");
		// 終わったので、新しい解析を始められる。履歴にも出る。
		expect(screen.getByRole("button", { name: "解析を開始" })).toBeVisible();
		expect(screen.getByRole("region", { name: "過去の解析" })).toBeVisible();
		expect(screen.queryByRole("button", { name: "解析を中止" })).toBeNull();

		await view.user.click(screen.getByRole("button", { name: "閉じる" }));
		expect(screen.queryByRole("region", { name: "解析の進捗" })).toBeNull();
	});

	it("explains a canceled job", async () => {
		await finishedPanel(detail({ status: "canceled", stages: [] }));
		expect(await screen.findByText("解析を中止しました。")).toBeVisible();
		expect(
			screen.getAllByRole("link", { name: "結果を見る" }).length,
		).toBeGreaterThan(0);
	});

	it.each([
		["worker_lost", "解析プログラムとの接続が切れました"],
		["prepare_failed", "前処理に失敗しました"],
		["runner_stopped", "解析プログラムが停止されました"],
		["other", "解析中に問題が起きました"],
	])("explains a failed job (%s)", async (error, text) => {
		await finishedPanel(detail({ status: "failed", error, stages: [] }));
		const alert = await screen.findByText(/解析に失敗しました。/);
		expect(alert).toHaveTextContent(text);
		expect(alert).toHaveAttribute("role", "alert");
		expect(
			screen.getAllByRole("link", { name: "結果を見る" }).length,
		).toBeGreaterThan(0);
	});

	it("stops listening for events after the job finished", async () => {
		await finishedPanel(detail({ status: "succeeded", stages: [] }));
		await screen.findByText("解析が完了しました。");
		await waitFor(() => expect(events.close).toHaveBeenCalled());
	});
});
