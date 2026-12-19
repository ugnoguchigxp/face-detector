import type { Scope } from "@shared/schemas/consent.schema";
import {
	type FacePartsSpec,
	facePartsSpecSchema,
	KEYPOINT_NAMES,
	measureSchema,
} from "@shared/schemas/faceparts.schema";
import type { JobDetail } from "@shared/schemas/job.schema";
import type { StageResult } from "@shared/schemas/stage-result.schema";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ZodType, z } from "zod";
import { renderWithProviders } from "../../test/render-with-providers";
import { artifactUrl } from "../data";
import { ExportPanel, USAGE_STEPS } from "../domains/faceparts/export-panel";
import {
	briefText,
	modifiedSpec,
	sampleResult,
	sampleSpec,
	specText,
} from "../domains/faceparts/fixture";
import { FacePartsView } from "./faceparts-view";

const jobId = "22222222-2222-4222-8222-222222222222";
const base = `/api/analyses/${jobId}`;

function makeJob(scopes: Scope[]): JobDetail {
	return {
		id: jobId,
		videoId: "11111111-1111-4111-8111-111111111111",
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

type Setup = {
	scopes?: Scope[];
	results?: StageResult[];
	spec?: unknown;
	specStatus?: number;
	briefStatus?: number;
	jobStatus?: number;
	resultsStatus?: number;
};

function stubApi(setup: Setup = {}) {
	const {
		scopes = ["faceparts"],
		results = [sampleResult],
		spec = JSON.parse(specText),
		specStatus = 200,
		briefStatus = 200,
		jobStatus = 200,
		resultsStatus = 200,
	} = setup;
	const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
		const path = new URL(input.toString(), "http://localhost").pathname;
		if (path === base) {
			return jobStatus === 200
				? Response.json({ job: makeJob(scopes) })
				: Response.json({ message: "x" }, { status: jobStatus });
		}
		if (path === `${base}/results`) {
			return resultsStatus === 200
				? Response.json({ results })
				: Response.json({ message: "x" }, { status: resultsStatus });
		}
		if (path === `${base}/artifacts/faceparts/spec.json`) {
			return Response.json(spec, { status: specStatus });
		}
		if (path === `${base}/artifacts/faceparts/modeling-brief.md`) {
			return new Response(briefText, { status: briefStatus });
		}
		return Response.json({ message: "Not found" }, { status: 404 });
	});
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

function artifactCalls(fetchMock: ReturnType<typeof stubApi>): string[] {
	return fetchMock.mock.calls
		.map(([input]) => new URL(String(input), "http://localhost").pathname)
		.filter((path) => path.includes("/artifacts/"));
}

function withSide(): StageResult {
	return {
		...sampleResult,
		artifacts: [
			...sampleResult.artifacts,
			{
				kind: "image",
				name: "faceparts.reference_side",
				path: "reference-side.jpg",
				mediaType: "image/jpeg",
				description: "横の参照画像",
			},
		],
	};
}

async function renderLoaded(setup: Setup = {}) {
	const fetchMock = stubApi(setup);
	const view = renderWithProviders(<FacePartsView jobId={jobId} />);
	await screen.findByRole("region", { name: "全体" });
	return { fetchMock, ...view };
}

function countMeasures(schema: ZodType): number {
	if (schema === measureSchema) return 1;
	if (schema instanceof z.ZodObject) {
		return Object.values(schema.shape).reduce<number>(
			(sum, child) => sum + countMeasures(child as ZodType),
			0,
		);
	}
	return 0;
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("FacePartsView: loaded", () => {
	it("shows the fixed notice and the overall values", async () => {
		await renderLoaded();
		expect(
			screen.getByText(
				/動画から推定した参考値です。縮尺は虹彩の直径（11.7mm）を基準/,
			),
		).toBeVisible();
		const summary = screen.getByRole("region", { name: "全体" });
		expect(within(summary).getByText("卵型")).toBeVisible();
		expect(within(summary).getByText("176.7")).toBeVisible();
		expect(within(summary).getByText("153.3")).toBeVisible();
		expect(within(summary).getByText("0.87")).toBeVisible();
		expect(within(summary).getByText("0.500")).toBeVisible();
		expect(within(summary).getByText("30")).toBeVisible();
		expect(within(summary).getByText(/-30.0° 〜 30.0°/)).toBeVisible();
		// 顔の形の信頼度は結果の指標（0.70）から。
		expect(within(summary).getByText("0.70")).toBeVisible();
		// 縦の比は帯と数値。
		const band = within(summary).getByRole("img", {
			name: /縦の比: 額 18.4%、鼻 40.2%、口元 41.4%/,
		});
		expect(band).toBeVisible();
		expect(within(summary).getByText("41.4%")).toBeVisible();
		expect(
			within(summary).getByText(
				/縮尺は虹彩の直径を 11.7mm とみなして決めています/,
			),
		).toBeVisible();
	});

	it("shows a dash instead of the shape confidence when the metric is missing", async () => {
		await renderLoaded({ results: [{ ...sampleResult, metrics: [] }] });
		const summary = screen.getByRole("region", { name: "全体" });
		expect(within(summary).queryByText("0.70")).not.toBeInTheDocument();
		expect(within(summary).getByText("卵型")).toBeVisible();
	});

	it("shows values as dashes and a reason in the summary when measures are null", async () => {
		const spec = modifiedSpec((draft) => {
			draft.face.height.value = null;
			draft.face.thirds.upper.value = null;
		});
		await renderLoaded({ spec });
		const summary = screen.getByRole("region", { name: "全体" });
		expect(within(summary).getAllByText("—").length).toBeGreaterThan(0);
		expect(within(summary).getByText("縦の比: —")).toBeVisible();
	});

	it("lists every measure in the tables, with dashes for null and a mark for low confidence", async () => {
		const spec = modifiedSpec((draft) => {
			draft.nose.width.value = null;
			draft.nose.width.sd = null;
			draft.mouth.width.confidence = 0.3;
		});
		await renderLoaded({ spec });
		const section = screen.getByRole("region", { name: "パーツごとの寸法" });
		const rows = section.querySelectorAll("tr[data-measure]");
		expect(rows.length).toBe(countMeasures(facePartsSpecSchema));

		const noseWidth = section.querySelector(
			'tr[data-measure="nose.width"]',
		) as HTMLElement;
		expect(within(noseWidth).getAllByText("—")).toHaveLength(2);
		expect(noseWidth).toHaveAttribute("data-low-confidence", "false");

		const mouth = section.querySelector(
			'tr[data-measure="mouth.width"]',
		) as HTMLElement;
		expect(mouth).toHaveAttribute("data-low-confidence", "true");
		expect(within(mouth).getByText("信頼度が低い")).toBeVisible();

		const marked = section.querySelectorAll('tr[data-low-confidence="true"]');
		expect(marked.length).toBe(3); // 鼻先の突出、あごの突出（0.4）と、口の幅。

		const left = section.querySelector(
			'tr[data-measure="eyes.left.width"]',
		) as HTMLElement;
		expect(within(left).getByText("左（本人から見て）")).toBeVisible();
		expect(within(left).getByText("25.9")).toBeVisible();
		const right = section.querySelector(
			'tr[data-measure="eyes.right.width"]',
		) as HTMLElement;
		expect(within(right).getByText("右（本人から見て）")).toBeVisible();
		const tilt = section.querySelector(
			'tr[data-measure="eyes.left.tiltDeg"]',
		) as HTMLElement;
		expect(within(tilt).getByText("1.7°")).toBeVisible();
		expect(within(tilt).getByText("±0.3°")).toBeVisible();
		expect(
			within(screen.getByRole("table", { name: "目" })).getAllByRole("row")
				.length,
		).toBeGreaterThan(8);
	});

	it("draws the diagram with the subject's left on the right side", async () => {
		const { user } = await renderLoaded();
		const diagram = screen.getByRole("region", { name: "正面から見た図" });
		expect(within(diagram).getByText(/図の右側が本人の左/)).toBeVisible();
		const svg = within(diagram).getByRole("img", {
			name: "特徴点を正面から見た図",
		});
		const [minX, , width] = (svg.getAttribute("viewBox") ?? "")
			.split(" ")
			.map(Number);
		const center = (minX ?? 0) + (width ?? 0) / 2;
		const circle = (name: string) =>
			svg.querySelector(`[data-keypoint="${name}"]`) as SVGCircleElement;
		expect(Number(circle("pupil_l").getAttribute("cx"))).toBeGreaterThan(
			center,
		);
		expect(Number(circle("pupil_r").getAttribute("cx"))).toBeLessThan(center);
		// SVG は下が正。眉は目より上（y が小さい）。
		expect(Number(circle("brow_peak_l").getAttribute("cy"))).toBeLessThan(
			Number(circle("pupil_l").getAttribute("cy")),
		);
		for (const text of [
			"顔の幅 153.3 mm",
			"顔の高さ 176.7 mm",
			"瞳孔間 63.0 mm",
			"鼻の長さ 53.6 mm",
			"鼻の幅 35.7 mm",
			"口の幅 49.1 mm",
			"本人の右",
			"本人の左",
		]) {
			expect(within(diagram).getByText(text)).toBeInTheDocument();
		}
		expect(svg.querySelectorAll("circle")).toHaveLength(KEYPOINT_NAMES.length);

		const status = within(diagram).getByRole("status");
		expect(status).toHaveTextContent("");
		await user.hover(circle("pupil_l"));
		expect(status).toHaveTextContent(
			"瞳孔の中心（左）（pupil_l）: x 31.5, y 0.0, z 0.0 mm",
		);
		await user.unhover(circle("pupil_l"));
		expect(status).toHaveTextContent("");
		circle("nose_tip").focus();
		await waitFor(() => expect(status).toHaveTextContent("鼻先（nose_tip）"));
		circle("nose_tip").blur();
		await waitFor(() => expect(status).toHaveTextContent(""));
	});

	it("shows color swatches with hex values", async () => {
		await renderLoaded();
		const colors = screen.getByRole("region", { name: "色" });
		const skin = colors.querySelector('[data-color="skin"]') as HTMLElement;
		expect(within(skin).getByText("#C8967D")).toBeVisible();
		expect(skin.querySelector('[data-swatch="#C8967D"]')).toHaveStyle({
			backgroundColor: "rgb(200, 150, 125)",
		});
		expect(within(colors).getByText("肌")).toBeVisible();
		expect(within(colors).getByText("唇")).toBeVisible();
		expect(
			within(colors).queryByText("外見の解析結果がありません"),
		).not.toBeInTheDocument();
	});

	it("tells when the appearance result is missing", async () => {
		const spec = modifiedSpec((draft) => {
			draft.colors = { skin: null, hair: null, iris: null, lip: null };
		});
		await renderLoaded({ spec });
		const colors = screen.getByRole("region", { name: "色" });
		expect(
			within(colors).getAllByText("外見の解析結果がありません"),
		).toHaveLength(4);
		expect(colors.querySelector("[data-swatch]")).toBeNull();
	});

	it("lists every keypoint and copies them as CSV", async () => {
		const { user } = await renderLoaded();
		const section = screen.getByRole("region", { name: "特徴点の座標" });
		const table = within(section).getByRole("table", { name: "特徴点の座標" });
		for (const name of KEYPOINT_NAMES) {
			const row = table.querySelector(
				`tr[data-keypoint="${name}"]`,
			) as HTMLElement;
			expect(row, name).not.toBeNull();
			expect(within(row).getByText(name)).toBeInTheDocument();
		}
		const row = table.querySelector(
			'tr[data-keypoint="chin_tip"]',
		) as HTMLElement;
		expect(within(row).getByText("あご先")).toBeInTheDocument();
		expect(within(row).getByText("-120.3")).toBeInTheDocument();

		await user.click(
			within(section).getByRole("button", { name: "CSV としてコピー" }),
		);
		expect(await within(section).findByText("コピーしました")).toBeVisible();
		const copied = await navigator.clipboard.readText();
		expect(copied.split("\n")[0]).toBe("name,x,y,z");
		expect(copied).toContain("pupil_l,31.5,0.0,0.0");
		expect(copied.split("\n")).toHaveLength(KEYPOINT_NAMES.length + 1);
	});

	it("says so when copying fails", async () => {
		const { user } = await renderLoaded();
		vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(
			new Error("denied"),
		);
		await user.click(screen.getByRole("button", { name: "CSV としてコピー" }));
		expect(await screen.findByText("コピーできませんでした")).toBeVisible();
	});

	it("shows the overlay and front images, and no side image when there is none", async () => {
		await renderLoaded();
		const images = screen.getByRole("region", { name: "画像" });
		expect(within(images).getByAltText("正面の参照画像")).toHaveAttribute(
			"src",
			artifactUrl(jobId, "faceparts", "reference-front.jpg"),
		);
		expect(
			within(images).getByAltText("計測した線と点を重ねた確認用画像"),
		).toHaveAttribute("src", artifactUrl(jobId, "faceparts", "overlay.jpg"));
		expect(
			within(images).queryByAltText("横の参照画像"),
		).not.toBeInTheDocument();
	});

	it("says so when there are no images", async () => {
		const results = [
			{
				...sampleResult,
				artifacts: sampleResult.artifacts.filter(
					(item) => item.kind !== "image",
				),
			},
		];
		await renderLoaded({ results });
		const images = screen.getByRole("region", { name: "画像" });
		expect(
			within(images).getByText("表示できる画像がありません。"),
		).toBeVisible();
		expect(within(images).queryByRole("img")).not.toBeInTheDocument();
	});

	it("offers downloads with artifact URLs, without the side image link when absent", async () => {
		await renderLoaded();
		const panel = screen.getByRole("region", { name: "書き出し" });
		const spec = within(panel).getByRole("link", {
			name: /計測結果（spec.json）/,
		});
		expect(spec).toHaveAttribute(
			"href",
			artifactUrl(jobId, "faceparts", "spec.json"),
		);
		expect(spec).toHaveAttribute("download", "spec.json");
		const brief = within(panel).getByRole("link", {
			name: /モデリング用の説明書/,
		});
		expect(brief).toHaveAttribute(
			"href",
			artifactUrl(jobId, "faceparts", "modeling-brief.md"),
		);
		expect(brief).toHaveAttribute("download", "modeling-brief.md");
		const front = within(panel).getByRole("link", { name: /正面の参照画像/ });
		expect(front).toHaveAttribute(
			"href",
			artifactUrl(jobId, "faceparts", "reference-front.jpg"),
		);
		expect(front).toHaveAttribute("download", "reference-front.jpg");
		expect(
			within(panel).queryByRole("link", { name: /横の参照画像/ }),
		).not.toBeInTheDocument();
	});

	it("offers the side image when the result has one", async () => {
		await renderLoaded({ results: [withSide()] });
		const side = within(
			screen.getByRole("region", { name: "書き出し" }),
		).getByRole("link", {
			name: /横の参照画像/,
		});
		expect(side).toHaveAttribute(
			"href",
			artifactUrl(jobId, "faceparts", "reference-side.jpg"),
		);
		expect(side).toHaveAttribute("download", "reference-side.jpg");
		expect(
			within(screen.getByRole("region", { name: "画像" })).getByAltText(
				"横の参照画像",
			),
		).toBeVisible();
	});

	it("shows the brief as plain text and copies it, with the usage steps and note", async () => {
		const { user } = await renderLoaded();
		const panel = screen.getByRole("region", { name: "書き出し" });
		const pre = await within(panel).findByTestId("brief-text");
		expect(pre.textContent).toBe(briefText);
		expect(pre.tagName).toBe("PRE");
		await user.click(
			within(panel).getByRole("button", { name: "説明書をコピー" }),
		);
		expect(await within(panel).findByText("コピーしました")).toBeVisible();
		expect(await navigator.clipboard.readText()).toBe(briefText);

		const steps = within(panel)
			.getAllByRole("listitem")
			.filter((item) => item.closest("ol"));
		expect(steps.map((item) => item.textContent)).toEqual([...USAGE_STEPS]);
		expect(steps).toHaveLength(5);
		expect(steps[1]?.textContent).toContain("bun run wb scene");
		expect(steps[3]?.textContent).toContain(
			"bun run wb propose <原稿> --base <版>",
		);
		expect(steps[4]?.textContent).toContain(
			"bun run wb export <出力先> --revision <版>",
		);
		expect(
			within(panel).getByText(
				"このアプリは顔パーツの分析までを行います。3D モデルの作成と表示は web-blender で行います。",
			),
		).toBeVisible();
	});

	it("keeps the page when the brief cannot be loaded", async () => {
		await renderLoaded({ briefStatus: 500 });
		const panel = screen.getByRole("region", { name: "書き出し" });
		expect(
			await within(panel).findByText("説明書を読み込めませんでした。"),
		).toBeVisible();
		expect(
			within(panel).getByRole("link", { name: /計測結果（spec.json）/ }),
		).toBeVisible();
	});

	it("does not offer the brief when the result has none", async () => {
		const results = [
			{
				...sampleResult,
				artifacts: sampleResult.artifacts.filter(
					(item) => item.name !== "faceparts.brief",
				),
			},
		];
		const { fetchMock } = await renderLoaded({ results });
		const panel = screen.getByRole("region", { name: "書き出し" });
		expect(
			within(panel).queryByRole("link", { name: /説明書/ }),
		).not.toBeInTheDocument();
		expect(within(panel).queryByTestId("brief-text")).not.toBeInTheDocument();
		expect(artifactCalls(fetchMock)).toEqual([
			`${base}/artifacts/faceparts/spec.json`,
		]);
	});
});

describe("FacePartsView: states", () => {
	it("explains that faceparts is not part of the analysis, and fetches nothing", async () => {
		const fetchMock = stubApi({ scopes: ["vitals"] });
		renderWithProviders(<FacePartsView jobId={jobId} />);
		expect(
			await screen.findByText(
				"顔パーツの詳細分析は、解析の対象に含まれていません",
			),
		).toBeVisible();
		expect(artifactCalls(fetchMock)).toEqual([]);
	});

	it("shows the notice and the capture guide when the stage was skipped, and fetches nothing", async () => {
		const skipped: StageResult = {
			...sampleResult,
			status: "skipped",
			reason: "low_quality",
			message: "正面のフレームが足りません。",
			metrics: [],
			artifacts: [],
		};
		const fetchMock = stubApi({ results: [skipped] });
		renderWithProviders(<FacePartsView jobId={jobId} />);
		expect(
			await screen.findByText("顔パーツの詳細分析: 実行しませんでした"),
		).toBeVisible();
		expect(
			screen.getByText("詳細: 正面のフレームが足りません。"),
		).toBeVisible();
		expect(
			screen.getByText(
				"正面を向き、表情を変えずに 5 秒ほど静止した場面を含めてください。",
			),
		).toBeVisible();
		expect(
			screen.queryByRole("region", { name: "全体" }),
		).not.toBeInTheDocument();
		expect(artifactCalls(fetchMock)).toEqual([]);
	});

	it("shows the not-run notice when there is no faceparts result", async () => {
		const fetchMock = stubApi({ results: [] });
		renderWithProviders(<FacePartsView jobId={jobId} />);
		expect(await screen.findByText("顔パーツの詳細分析: 未実行")).toBeVisible();
		expect(artifactCalls(fetchMock)).toEqual([]);
	});

	it("shows a loading text first", () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => undefined)),
		);
		renderWithProviders(<FacePartsView jobId={jobId} />);
		expect(screen.getByText("読み込み中…")).toBeVisible();
	});

	it("shows an error when the job or results cannot be loaded", async () => {
		stubApi({ jobStatus: 500 });
		const first = renderWithProviders(<FacePartsView jobId={jobId} />);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"顔パーツの結果を読み込めませんでした。",
		);
		first.unmount();
		stubApi({ resultsStatus: 500 });
		renderWithProviders(<FacePartsView jobId={jobId} />);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"顔パーツの結果を読み込めませんでした。",
		);
	});

	it("shows an error when the ok result has no spec file", async () => {
		const results = [
			{
				...sampleResult,
				artifacts: sampleResult.artifacts.filter(
					(item) => item.name !== "faceparts.spec",
				),
			},
		];
		const fetchMock = stubApi({ results });
		renderWithProviders(<FacePartsView jobId={jobId} />);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"計測結果のファイルが見つかりませんでした。",
		);
		expect(artifactCalls(fetchMock)).toEqual([]);
	});

	it("shows a loading text while the spec is loading", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) => {
				const path = new URL(input.toString(), "http://localhost").pathname;
				if (path === base)
					return Response.json({ job: makeJob(["faceparts"]) });
				if (path === `${base}/results`)
					return Response.json({ results: [sampleResult] });
				return new Promise<Response>(() => undefined);
			}),
		);
		renderWithProviders(<FacePartsView jobId={jobId} />);
		expect(await screen.findByText("計測結果を読み込み中…")).toBeVisible();
	});

	it("shows a format error and keeps the page when the spec does not match the schema", async () => {
		const broken = {
			...JSON.parse(specText),
			version: 2,
		} as unknown as FacePartsSpec;
		stubApi({ spec: broken });
		renderWithProviders(<FacePartsView jobId={jobId} />);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"計測結果の形式が正しくないため、表示できません。",
		);
		expect(screen.getByRole("heading", { name: "顔パーツ" })).toBeVisible();
	});

	it("shows a general error when the spec cannot be fetched", async () => {
		stubApi({ spec: { message: "boom" }, specStatus: 500 });
		renderWithProviders(<FacePartsView jobId={jobId} />);
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"計測結果を読み込めませんでした。時間をおいて、もう一度お試しください。",
		);
	});
});

describe("ExportPanel", () => {
	it("shows a loading text for the brief", () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => undefined)),
		);
		renderWithProviders(
			<ExportPanel
				jobId={jobId}
				spec={null}
				brief={{
					kind: "text",
					name: "faceparts.brief",
					path: "modeling-brief.md",
					mediaType: "text/markdown",
					description: "説明書",
				}}
				front={null}
				side={null}
			/>,
		);
		expect(screen.getByText("説明書を読み込み中…")).toBeVisible();
	});
});

// 見本の型が変わったときに気付けるように、spec の見本が検証を通ることを確かめる。
describe("sample data", () => {
	it("is a valid spec", () => {
		expect(facePartsSpecSchema.safeParse(sampleSpec).success).toBe(true);
	});
});
