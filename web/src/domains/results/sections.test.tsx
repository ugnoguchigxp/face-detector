import { readFileSync } from "node:fs";
import path from "node:path";
import type { Scope } from "@shared/schemas/consent.schema";
import {
	type Metric,
	type StageResult,
	stageResultSchema,
} from "@shared/schemas/stage-result.schema";
import { STAGES } from "@shared/schemas/stages";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../../test/render-with-providers";
import { AppearanceSection } from "./appearance-section";
import { EthnicitySection } from "./ethnicity-section";
import { ExpressionSection } from "./expression-section";
import { QualitySection } from "./quality-section";
import { ReportSection } from "./report-section";
import { reportSummary } from "./report-summary";
import type { SectionClock, SectionProps } from "./types";
import { VitalsSection } from "./vitals-section";

const jobId = "22222222-2222-4222-8222-222222222222";
const ROOT = path.resolve(process.cwd(), "fixtures/job-synthetic/stages");
const ALL_SCOPES: Scope[] = [
	"vitals",
	"appearance",
	"ethnicity",
	"expression",
	"speech",
	"faceparts",
];

function readFixture(relative: string): string {
	return readFileSync(path.join(ROOT, relative), "utf8");
}

function fixtureResults(): StageResult[] {
	return STAGES.flatMap((stage) => {
		try {
			return [
				stageResultSchema.parse(
					JSON.parse(readFixture(`${stage}/result.json`)),
				),
			];
		} catch {
			return [];
		}
	});
}

const RESULTS = fixtureResults();

function replaceStage(
	results: StageResult[],
	stage: StageResult["stage"],
	patch: Partial<StageResult> | null,
): StageResult[] {
	const rest = results.filter((result) => result.stage !== stage);
	const found = results.find((result) => result.stage === stage);
	return patch === null || !found ? rest : [...rest, { ...found, ...patch }];
}

function ethnicityResult(
	status: StageResult["status"] = "ok",
	value: string | null = "asian",
	detail: Record<string, unknown> = {
		probabilities: { asian: 0.8, white: 0.15, indian: 0.05 },
		caveat: "見た目だけからの推定であることの注意",
	},
): StageResult {
	return stageResultSchema.parse({
		schemaVersion: 1,
		stage: "ethnicity",
		status,
		reason: status === "ok" ? null : "model_unavailable",
		message: null,
		startedAt: "2026-12-16T00:00:00.000Z",
		finishedAt: "2026-12-16T00:00:01.000Z",
		models: [],
		metrics:
			status === "ok"
				? [
						{
							key: "ethnicity.estimate",
							value,
							unit: "category",
							confidence: 0.7,
							window: null,
							method: "test",
							quality: { usableRatio: null, notes: ["照明の影響を受けます"] },
							detail,
						},
					]
				: [],
		segments: [],
		artifacts: [],
	});
}

let calls: string[] = [];
let overrides: Record<string, () => Response> = {};

beforeEach(() => {
	calls = [];
	overrides = {};
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) => {
			const url = new URL(input.toString(), "http://localhost").pathname;
			calls.push(url);
			const override = overrides[url];
			if (override) return override();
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
});

afterEach(() => {
	vi.unstubAllGlobals();
});

function artifactCalls(): string[] {
	return calls.filter((url) => url.includes("/artifacts/"));
}

function clockOf(overrides: Partial<SectionClock> = {}) {
	return {
		time: 0,
		duration: 20,
		seek: vi.fn(),
		...overrides,
	} satisfies SectionClock;
}

function props(overrides: Partial<SectionProps> = {}): SectionProps {
	return {
		jobId,
		results: RESULTS,
		scopes: ALL_SCOPES,
		clock: clockOf(),
		...overrides,
	};
}

describe("VitalsSection", () => {
	it("shows rounded values with units, the experimental HRV reason and the heart rate chart", async () => {
		renderWithProviders(<VitalsSection {...props()} />);
		expect(screen.getByRole("heading", { name: "健康指標" })).toBeVisible();
		const heart = screen.getByRole("heading", { name: "心拍（回/分）" })
			.parentElement?.parentElement as HTMLElement;
		expect(within(heart).getByText("72")).toBeVisible();
		expect(within(heart).getByText("回/分")).toBeVisible();
		const blink = screen.getByRole("heading", { name: "瞬目（回/分）" })
			.parentElement?.parentElement as HTMLElement;
		expect(within(blink).getByText("15.8")).toBeVisible();
		const perclos = screen.getByRole("heading", {
			name: "目を閉じている割合",
		}).parentElement?.parentElement as HTMLElement;
		expect(within(perclos).getByText("3.0")).toBeVisible();
		expect(within(perclos).getByText("%")).toBeVisible();
		const hrv = screen.getByRole("heading", { name: "心拍変動（実験的）" })
			.parentElement?.parentElement as HTMLElement;
		expect(within(hrv).queryByText("0")).toBeNull();
		expect(within(hrv).getByText("—")).toBeVisible();
		expect(
			within(hrv).getByText(
				"理由: 計測できる区間が 60 秒に満たないため、算出していません。",
			),
		).toBeVisible();
		expect(within(hrv).getByText("実験的な指標（参考値）")).toBeVisible();
		expect(
			await screen.findByRole("img", { name: "窓ごとの心拍の推移" }),
		).toBeVisible();
	});

	it("does not fetch collapsed charts or images until they are opened", async () => {
		const { user } = renderWithProviders(<VitalsSection {...props()} />);
		await screen.findByRole("img", { name: "窓ごとの心拍の推移" });
		expect(artifactCalls()).toEqual([
			`/api/analyses/${jobId}/artifacts/vitals/heart_rate.json`,
		]);
		expect(screen.queryByRole("img", { name: "脈波" })).toBeNull();
		expect(screen.queryByAltText(/健康指標の計測に使った顔の領域/)).toBeNull();

		await user.click(screen.getByRole("button", { name: /脈波を表示する/ }));
		await screen.findByRole("img", { name: "脈波" });
		expect(artifactCalls()).toContain(
			`/api/analyses/${jobId}/artifacts/vitals/pulse_wave.json`,
		);
		expect(artifactCalls()).not.toContain(
			`/api/analyses/${jobId}/artifacts/vitals/resp_wave.json`,
		);

		await user.click(
			screen.getByRole("button", { name: /呼吸波形を表示する/ }),
		);
		await screen.findByRole("img", { name: "呼吸波形" });
		expect(artifactCalls()).toContain(
			`/api/analyses/${jobId}/artifacts/vitals/resp_wave.json`,
		);

		await user.click(screen.getByRole("button", { name: /確認用の画像/ }));
		expect(
			screen.getByAltText(/健康指標の計測に使った顔の領域/),
		).toHaveAttribute(
			"src",
			`/api/analyses/${jobId}/artifacts/vitals/debug/roi.jpg`,
		);

		// 閉じると中身を描かない。
		await user.click(screen.getByRole("button", { name: /脈波を表示する/ }));
		expect(screen.queryByRole("img", { name: "脈波" })).toBeNull();
	});

	it("shows only a notice for skipped, failed and missing stages", () => {
		for (const [patch, text] of [
			[
				{ status: "skipped", reason: "no_face" },
				"健康指標: 実行しませんでした",
			],
			[
				{ status: "failed", reason: "crashed", message: "落ちました" },
				"健康指標: 完了しませんでした",
			],
			[null, "健康指標: 未実行"],
		] as const) {
			const view = renderWithProviders(
				<VitalsSection
					{...props({
						results: replaceStage(
							RESULTS,
							"vitals",
							patch as Partial<StageResult> | null,
						),
					})}
				/>,
			);
			expect(screen.getByText(text)).toBeVisible();
			expect(screen.queryByText("回/分")).toBeNull();
			expect(screen.queryByText("—")).toBeNull();
			expect(screen.queryByRole("heading", { level: 3 })).toBeNull();
			view.unmount();
		}
	});

	it("says the item is not in the job when its consent is missing", () => {
		renderWithProviders(
			<VitalsSection {...props({ scopes: ["expression"] })} />,
		);
		expect(
			screen.getByText("この項目は解析の対象に含まれていません。"),
		).toBeVisible();
		expect(screen.queryByText("健康指標: 実行しませんでした")).toBeNull();
		expect(artifactCalls()).toEqual([]);
	});

	it("shows a missing metric as no value with the reason, never 0", () => {
		const results = RESULTS.map((result) =>
			result.stage === "vitals"
				? {
						...result,
						metrics: result.metrics.filter(
							(metric) => metric.key !== "vitals.resp_rate",
						),
						artifacts: [],
					}
				: result,
		);
		renderWithProviders(<VitalsSection {...props({ results })} />);
		const resp = screen.getByRole("heading", { name: "呼吸（回/分）" })
			.parentElement?.parentElement as HTMLElement;
		expect(within(resp).getByText("—")).toBeVisible();
		expect(
			within(resp).getByText("理由: この指標は結果に含まれていません。"),
		).toBeVisible();
		expect(screen.queryByRole("button")).toBeNull();
	});

	it("shows an error when a chart cannot be loaded", async () => {
		overrides[`/api/analyses/${jobId}/artifacts/vitals/heart_rate.json`] = () =>
			new Response("boom", { status: 500 });
		renderWithProviders(<VitalsSection {...props()} />);
		expect(
			await screen.findByText("図のデータを読み込めませんでした。"),
		).toBeVisible();
	});

	it("shares the clock with the chart: the cursor follows it and the chart seeks it", async () => {
		const clock = clockOf({ time: 5 });
		renderWithProviders(<VitalsSection {...props({ clock })} />);
		const slider = await screen.findByRole("slider", {
			name: "窓ごとの心拍の推移（再生位置）",
		});
		expect(slider).toHaveAttribute("aria-valuenow", "5");
		expect(slider).toHaveAttribute("aria-valuemax", "20");
		fireEvent.keyDown(slider, { key: "ArrowRight" });
		expect(clock.seek).toHaveBeenCalledWith(6);
	});
});

describe("AppearanceSection", () => {
	it("shows color names with swatches, hex text, Monk, ITA and the lighting note", async () => {
		const { user } = renderWithProviders(<AppearanceSection {...props()} />);
		const eye = screen.getByRole("heading", { name: "目の色" }).parentElement
			?.parentElement?.parentElement as HTMLElement;
		expect(within(eye).getByText("茶色")).toBeVisible();
		expect(within(eye).getByText("色見本 #5A3A22")).toBeVisible();
		expect(within(eye).getByTestId("swatch")).toHaveStyle({
			backgroundColor: "#5A3A22",
		});
		const hair = screen.getByRole("heading", { name: "髪の色" }).parentElement
			?.parentElement?.parentElement as HTMLElement;
		expect(within(hair).getByText("黒色")).toBeVisible();
		expect(within(hair).getByText("色見本 #1E1A18")).toBeVisible();
		const skin = screen.getByRole("heading", {
			name: "肌の色（Monk の段階 1〜10）",
		}).parentElement?.parentElement?.parentElement as HTMLElement;
		expect(within(skin).getByText("4")).toBeVisible();
		expect(within(skin).getByText("ITA° 40.1")).toBeVisible();
		expect(within(skin).getByText("色見本 #C8967D")).toBeVisible();
		expect(
			within(skin).getByText("照明の色の補正をしていないため、目安です。"),
		).toBeVisible();
		const circle = screen.getByRole("heading", { name: /^くま/ }).parentElement
			?.parentElement?.parentElement as HTMLElement;
		expect(within(circle).getByText("3.2")).toBeVisible();
		expect(
			within(circle).getByText("種類の目安: 青〜赤紫みのある影のように見える"),
		).toBeVisible();
		expect(screen.getByText("15.0")).toBeVisible();
		expect(screen.getByText(/照明の影響を受けます/)).toBeVisible();

		// 確認用の画像は折りたたみの中。
		expect(screen.queryByRole("img")).toBeNull();
		await user.click(screen.getByRole("button", { name: /確認用の画像/ }));
		expect(screen.getByAltText(/外見の計測に使った顔の領域/)).toHaveAttribute(
			"src",
			`/api/analyses/${jobId}/artifacts/appearance/debug/roi.jpg`,
		);
		expect(screen.getByAltText("抽出した色の見本の画像")).toHaveAttribute(
			"src",
			`/api/analyses/${jobId}/artifacts/appearance/swatches.jpg`,
		);
	});

	it("shows a null color as no value with its reason, without a swatch", () => {
		const results = RESULTS.map((result) =>
			result.stage === "appearance"
				? {
						...result,
						artifacts: [],
						metrics: result.metrics.map((metric) =>
							metric.key === "appearance.hair_color"
								? {
										...metric,
										value: null,
										confidence: null,
										quality: {
											usableRatio: null,
											notes: ["髪の領域が小さいため推定しませんでした。"],
										},
									}
								: metric.key === "appearance.dark_circle"
									? { ...metric, value: null, confidence: null }
									: metric.key === "appearance.skin_tone"
										? { ...metric, detail: { hex: "not-a-color" } }
										: metric,
						),
					}
				: result,
		);
		renderWithProviders(<AppearanceSection {...props({ results })} />);
		expect(
			screen.getByText("理由: 髪の領域が小さいため推定しませんでした。"),
		).toBeVisible();
		expect(screen.queryByText("色見本 #1E1A18")).toBeNull();
		expect(screen.queryByText(/色見本 not-a-color/)).toBeNull();
		expect(screen.queryByText(/種類の目安/)).toBeNull();
		expect(screen.queryByText(/ITA°/)).toBeNull();
		expect(screen.queryByRole("button")).toBeNull();
	});

	it("handles a result with only some metrics", () => {
		const results = RESULTS.map((result) =>
			result.stage === "appearance"
				? {
						...result,
						artifacts: result.artifacts.filter(
							(artifact) => artifact.name === "appearance.swatches",
						),
						metrics: result.metrics.filter(
							(metric) => metric.key === "appearance.eye_color",
						),
					}
				: result,
		);
		renderWithProviders(<AppearanceSection {...props({ results })} />);
		expect(screen.getAllByText("—")).toHaveLength(4);
		expect(screen.getByRole("button", { name: /確認用の画像/ })).toBeVisible();
	});

	it("shows the not-in-scope text and notices", () => {
		const view = renderWithProviders(
			<AppearanceSection {...props({ scopes: ["vitals"] })} />,
		);
		expect(
			screen.getByText("この項目は解析の対象に含まれていません。"),
		).toBeVisible();
		view.unmount();
		renderWithProviders(
			<AppearanceSection
				{...props({
					results: replaceStage(RESULTS, "appearance", {
						status: "skipped",
						reason: "low_quality",
					}),
				})}
			/>,
		);
		expect(screen.getByText("外見: 実行しませんでした")).toBeVisible();
	});
});

describe("ExpressionSection", () => {
	it("shows the dominant expression with its share, the note, the timeline and the chart", async () => {
		const clock = clockOf();
		const results = structuredClone(RESULTS);
		const dominantMetric = results
			.flatMap((result) => result.metrics)
			.find((metric) => metric.key === "expression.dominant");
		if (!dominantMetric) throw new Error("missing expression.dominant");
		dominantMetric.quality.usableRatio = 0.95;
		renderWithProviders(<ExpressionSection {...props({ clock, results })} />);
		const dominant = screen.getByRole("heading", { name: "最も多い表情" })
			.parentElement?.parentElement as HTMLElement;
		expect(within(dominant).getByText("平静な表情")).toBeVisible();
		expect(
			within(dominant).getByText("時間の割合 82%（参考値）"),
		).toBeVisible();
		expect(within(dominant).queryByText(/信頼度/)).toBeNull();
		expect(screen.getByText(/解析可能率 95%/)).toBeVisible();
		expect(screen.getByText("0.05")).toBeVisible();
		expect(screen.getByText("0.10")).toBeVisible();
		expect(
			screen.getByText(
				"表情の分類であり、内面の感情を示すものではありません。",
			),
		).toBeVisible();
		// 区間の帯: クリックでその開始時刻へ。
		fireEvent.click(
			screen.getByRole("button", { name: /^平静な表情 0:15\.0/ }),
		);
		expect(clock.seek).toHaveBeenCalledWith(15);
		expect(
			await screen.findByRole("img", { name: "快・不快と覚醒度の推移" }),
		).toBeVisible();
	});

	it("loads the AU chart only when opened, with the default AUs and a selector", async () => {
		const { user } = renderWithProviders(<ExpressionSection {...props()} />);
		await screen.findByRole("img", { name: "快・不快と覚醒度の推移" });
		expect(artifactCalls()).not.toContain(
			`/api/analyses/${jobId}/artifacts/expression/au.json`,
		);
		await user.click(screen.getByRole("button", { name: /主な AU/ }));
		await screen.findByRole("img", { name: "顔の筋肉の動き（AU）の推移" });
		// fixture には AU25・AU26・AU45 だけがある。既定のうち AU26 だけが初期表示。
		const checks = screen.getAllByRole("checkbox");
		expect(checks).toHaveLength(3);
		expect(screen.getByRole("checkbox", { name: /AU26/ })).toBeChecked();
		expect(screen.getByRole("checkbox", { name: /AU25/ })).not.toBeChecked();
		expect(screen.getByRole("checkbox", { name: /AU45/ })).not.toBeChecked();

		await user.click(screen.getByRole("checkbox", { name: /AU45/ }));
		expect(screen.getByRole("checkbox", { name: /AU45/ })).toBeChecked();
		expect(screen.getByRole("checkbox", { name: /AU26/ })).toBeChecked();
		await user.click(screen.getByRole("checkbox", { name: /AU25/ }));
		await user.click(screen.getByRole("checkbox", { name: /AU26/ }));
		expect(screen.getByRole("checkbox", { name: /AU26/ })).not.toBeChecked();
		expect(screen.getByRole("checkbox", { name: /AU25/ })).toBeChecked();
	});

	it("says so when no expression segment exists, and keeps null metrics as no value", () => {
		const results = RESULTS.map((result) =>
			result.stage === "expression"
				? {
						...result,
						segments: [],
						artifacts: [],
						metrics: result.metrics.map((metric) =>
							metric.key === "expression.dominant"
								? {
										...metric,
										value: null,
										confidence: null,
										detail: {},
										quality: {
											usableRatio: null,
											notes: ["解析できたフレームが足りません。"],
										},
									}
								: metric,
						),
					}
				: result,
		);
		renderWithProviders(<ExpressionSection {...props({ results })} />);
		expect(
			screen.getByText("表情の区間として分類されたものはありません。"),
		).toBeVisible();
		expect(
			screen.getByText("理由: 解析できたフレームが足りません。"),
		).toBeVisible();
		expect(screen.queryByRole("button")).toBeNull();
	});

	it("falls back to the video length when unknown and shows notices", () => {
		renderWithProviders(
			<ExpressionSection {...props({ clock: clockOf({ duration: 0 }) })} />,
		);
		expect(
			screen.getByRole("button", { name: /^平静な表情 0:00/ }),
		).toBeVisible();
	});

	it("shows only a notice when the stage failed", () => {
		renderWithProviders(
			<ExpressionSection
				{...props({
					results: replaceStage(RESULTS, "expression", {
						status: "failed",
						reason: "timeout",
					}),
				})}
			/>,
		);
		expect(screen.getByText("表情: 完了しませんでした")).toBeVisible();
		expect(screen.queryByText(/内面の感情/)).toBeNull();
	});
});

describe("ReportSection", () => {
	it("validates the source stage, consent, units and unavailable pitch independently", () => {
		function metricResults(
			pitch: Metric["value"],
			voiceStatus: StageResult["status"] = "ok",
			speechUnit: Metric["unit"] = "ratio",
		) {
			return RESULTS.map((stage) => ({
				...stage,
				status: stage.stage === "voice" ? voiceStatus : stage.status,
				metrics: stage.metrics.map((metric) => {
					if (metric.key === "speech.speech_ratio")
						return { ...metric, unit: speechUnit, value: 0.25 };
					if (metric.key === "voice.pitch_mean")
						return { ...metric, method: "pyin-median", value: pitch };
					return metric;
				}),
			}));
		}
		expect(
			reportSummary(metricResults(200, "failed"), ALL_SCOPES, 20).map(
				(m) => m.value,
			),
		).toEqual(["25%"]);
		expect(
			reportSummary(metricResults(200, "ok", "hz"), ALL_SCOPES, 20).map(
				(m) => m.value,
			),
		).toEqual(["200 Hz"]);
		expect(
			reportSummary(metricResults(null), ALL_SCOPES, 20).at(-1)?.value,
		).toMatch(/有声フレーム/);
		expect(reportSummary(metricResults(200), ["speech"], 0)).toEqual([]);
		expect(reportSummary(metricResults(200), ["expression"], 20)).toEqual([]);
	});

	it("shows findings with confidence, evidence, the narrative and the disclaimer", async () => {
		const clock = clockOf();
		renderWithProviders(<ReportSection {...props({ clock })} />);
		expect(await screen.findByText("心拍は安静時の範囲")).toBeVisible();
		expect(screen.getByText("後半に発話")).toBeVisible();
		expect(screen.getAllByText(/信頼度/)).toHaveLength(2);
		expect(
			screen.getByText(
				"心拍と呼吸は落ち着いており、後半に短い発話がありました。",
			),
		).toBeVisible();
		expect(
			screen.getByText(
				"この結果は動画から推定した参考値です。医療上の診断や、人の内面の判定ではありません。",
			),
		).toBeVisible();
		// 根拠に時刻があれば、クリックで動画がその時刻へ。
		fireEvent.click(
			screen.getByRole("button", { name: /平均 72bpm（0\.0〜19\.0 秒）/ }),
		);
		expect(clock.seek).toHaveBeenCalledWith(0);
		fireEvent.click(
			screen.getByRole("button", { name: /The quick brown fox/ }),
		);
		expect(clock.seek).toHaveBeenLastCalledWith(15);
		// 時刻の無い根拠はボタンにしない。
		expect(screen.getByText("音声と口の動きのずれ 0ms")).toBeVisible();
		expect(
			screen.queryByRole("button", { name: /音声と口の動きのずれ/ }),
		).toBeNull();
	});

	it("shows only supported face observations even when a scene contains clothing or background", async () => {
		const report = {
			version: 1,
			generatedAt: "2026-12-16T00:00:05.000Z",
			findings: [],
			scene: {
				clothing: "明るい色の上着",
				environment: "室内",
				lighting: "自然光",
				camera: "顔が正面を向いています。",
			},
			narrative: null,
			disclaimer: "参考値であり診断ではありません。",
		};
		overrides[`/api/analyses/${jobId}/artifacts/report/report.json`] = () =>
			new Response(JSON.stringify(report));
		renderWithProviders(<ReportSection {...props()} />);
		expect(await screen.findByText("特記する所見はありません")).toBeVisible();
		expect(screen.getByText("顔が正面を向いています。")).toBeVisible();
		for (const hidden of ["服装", "明るい色の上着", "環境", "室内", "自然光"]) {
			expect(screen.queryByText(hidden)).not.toBeInTheDocument();
		}
		expect(screen.getByText("参考値であり診断ではありません。")).toBeVisible();
	});

	it("omits the legacy speaker finding and its narrative and keeps other findings", async () => {
		const report = JSON.parse(readFixture("report/report.json"));
		report.findings.push({
			...report.findings[0],
			id: "speaker_mismatch",
			title: "別話者の可能性",
		});
		report.narrative = "音声は別の人のものかもしれません。";
		overrides[`/api/analyses/${jobId}/artifacts/report/report.json`] = () =>
			Response.json(report);
		renderWithProviders(<ReportSection {...props()} />);
		expect(await screen.findByText("心拍は安静時の範囲")).toBeVisible();
		expect(screen.queryByText("別話者の可能性")).not.toBeInTheDocument();
		expect(screen.queryByText(report.narrative)).not.toBeInTheDocument();
		expect(
			screen.getByText(/説明文には話者の推定が含まれる可能性/),
		).toBeVisible();
	});

	it("displays reference values without model confidence and keeps the no-findings state", async () => {
		const report = {
			...JSON.parse(readFixture("report/report.json")),
			findings: [],
			narrative: null,
		};
		overrides[`/api/analyses/${jobId}/artifacts/report/report.json`] = () =>
			Response.json(report);
		const results = RESULTS.map((stage) => ({
			...stage,
			metrics: stage.metrics.map((metric) => {
				if (metric.key === "speech.speech_ratio")
					return { ...metric, confidence: null, value: 0 };
				if (metric.key === "voice.pitch_mean") {
					return {
						...metric,
						confidence: null,
						value: 199.3,
						method: "pyin-median",
					};
				}
				return metric;
			}),
		}));
		renderWithProviders(<ReportSection {...props({ results })} />);
		expect(await screen.findByText("特記する所見はありません")).toBeVisible();
		const summary = within(screen.getByRole("region", { name: "参考集計" }));
		expect(summary.getByText("0%")).toBeVisible();
		expect(summary.getByText("199.3 Hz")).toBeVisible();
		expect(summary.getByText(/音声認識.*0:00\.0〜0:20\.0/)).toBeVisible();
		expect(summary.getByText(/声の調子。有声フレーム/)).toBeVisible();
	});

	it("shows a loading state and an error state", async () => {
		overrides[`/api/analyses/${jobId}/artifacts/report/report.json`] = () =>
			new Response("boom", { status: 500 });
		renderWithProviders(<ReportSection {...props()} />);
		expect(screen.getByText("所見レポートを読み込み中…")).toBeVisible();
		expect(
			await screen.findByText("所見レポートを読み込めませんでした。"),
		).toBeVisible();
	});

	it("says the file is missing when the stage is ok without a report artifact", () => {
		renderWithProviders(
			<ReportSection
				{...props({
					results: replaceStage(RESULTS, "report", { artifacts: [] }),
				})}
			/>,
		);
		expect(
			screen.getByText("所見レポートのファイルが結果に含まれていません。"),
		).toBeVisible();
		expect(artifactCalls()).toEqual([]);
	});

	it("shows a notice when the report stage did not run", () => {
		renderWithProviders(
			<ReportSection
				{...props({ results: replaceStage(RESULTS, "report", null) })}
			/>,
		);
		expect(screen.getByText("所見レポート: 未実行")).toBeVisible();
	});
});

describe("EthnicitySection", () => {
	const withEthnicity = (result: StageResult) => [...RESULTS, result];

	it("does not exist without the ethnicity consent, even when a result exists", () => {
		const { container } = renderWithProviders(
			<EthnicitySection
				{...props({
					results: withEthnicity(ethnicityResult()),
					scopes: ["vitals", "appearance"],
				})}
			/>,
		);
		expect(container).toBeEmptyDOMElement();
	});

	it("does not exist unless the stage is ok, or the metric is missing", () => {
		for (const results of [
			RESULTS,
			withEthnicity(ethnicityResult("skipped")),
			withEthnicity({ ...ethnicityResult(), metrics: [] }),
		]) {
			const { container, unmount } = renderWithProviders(
				<EthnicitySection {...props({ results })} />,
			);
			expect(container).toBeEmptyDOMElement();
			unmount();
		}
	});

	it("is collapsed first; opened, the caveat comes before the probabilities", async () => {
		const { user } = renderWithProviders(
			<EthnicitySection
				{...props({ results: withEthnicity(ethnicityResult()) })}
			/>,
		);
		const toggle = screen.getByRole("button", {
			name: /個別に同意された項目です。表示する/,
		});
		expect(toggle).toHaveAttribute("aria-expanded", "false");
		expect(screen.queryByText(/見た目だけからの推定/)).toBeNull();
		expect(screen.queryByText("アジア系")).toBeNull();

		await user.click(toggle);
		expect(toggle).toHaveAttribute("aria-expanded", "true");
		const caveat = screen.getByText("見た目だけからの推定であることの注意");
		const bar = screen.getByText("アジア系");
		expect(
			caveat.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		expect(screen.getByText("80.0%")).toBeVisible();
		expect(screen.getByText("白人系")).toBeVisible();
		expect(screen.getByText("照明の影響を受けます")).toBeVisible();
		const items = screen.getAllByRole("listitem").map((li) => li.textContent);
		expect(items[0]).toContain("アジア系");
	});

	it("says there is no clear estimate for a null value, and still shows the caveat", async () => {
		const { user } = renderWithProviders(
			<EthnicitySection
				{...props({
					results: withEthnicity(
						ethnicityResult("ok", null, {
							probabilities: { asian: 0.4, white: 0.3 },
						}),
					),
				})}
			/>,
		);
		await user.click(screen.getByRole("button", { name: /表示する/ }));
		expect(
			screen.getByText("はっきりした推定は得られませんでした"),
		).toBeVisible();
		expect(screen.queryByText("40.0%")).toBeNull();
		// detail.caveat が無くても固定の注意を出す。
		expect(
			screen.getByText(/本人の出自や自認を示すものではなく/),
		).toBeVisible();
	});

	it("handles missing probabilities and no notes", async () => {
		const result = ethnicityResult("ok", "asian", { caveat: "注意" });
		const { user } = renderWithProviders(
			<EthnicitySection
				{...props({
					results: withEthnicity({
						...result,
						metrics: result.metrics.map((metric) => ({
							...metric,
							quality: { usableRatio: null, notes: [] },
						})),
					}),
				})}
			/>,
		);
		await user.click(screen.getByRole("button", { name: /表示する/ }));
		expect(screen.getByText("注意")).toBeVisible();
		expect(
			screen.getByText("はっきりした推定は得られませんでした"),
		).toBeVisible();
	});
});

describe("QualitySection", () => {
	it("shows the usable ratio and the unusable segments with Japanese reasons", async () => {
		const clock = clockOf();
		renderWithProviders(<QualitySection {...props({ clock })} />);
		expect(screen.getByRole("heading", { name: "映像の品質" })).toBeVisible();
		expect(await screen.findByText("95%")).toBeVisible();
		fireEvent.click(
			screen.getByRole("button", { name: /^顔が見えない 0:19\.0〜0:20\.0/ }),
		);
		expect(clock.seek).toHaveBeenCalledWith(19);
	});

	it("says there are no unusable segments, and that the ratio could not be fetched", async () => {
		overrides[`/api/analyses/${jobId}/artifacts/prepare/quality.json`] = () =>
			new Response("boom", { status: 500 });
		renderWithProviders(
			<QualitySection
				{...props({
					results: RESULTS.map((result) =>
						result.stage === "prepare" ? { ...result, segments: [] } : result,
					),
				})}
			/>,
		);
		expect(screen.getByText("読み込み中…")).toBeVisible();
		expect(screen.getByText("使えない区間はありませんでした。")).toBeVisible();
		await waitFor(() =>
			expect(screen.getByText("取得できませんでした")).toBeVisible(),
		);
	});

	it("does not fetch quality when the artifact is not listed", () => {
		renderWithProviders(
			<QualitySection
				{...props({
					results: replaceStage(RESULTS, "prepare", { artifacts: [] }),
				})}
			/>,
		);
		expect(screen.getByText("取得できませんでした")).toBeVisible();
		expect(artifactCalls()).toEqual([]);
	});

	it("shows only a notice when preparation failed", () => {
		renderWithProviders(
			<QualitySection
				{...props({
					results: replaceStage(RESULTS, "prepare", {
						status: "failed",
						reason: "crashed",
					}),
				})}
			/>,
		);
		expect(
			screen.getByText("前処理（顔の追跡・音声の分離）: 完了しませんでした"),
		).toBeVisible();
		expect(screen.queryByText(/使えた割合/)).toBeNull();
	});
});
