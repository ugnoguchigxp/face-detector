import { CONSENT_POLICY } from "@shared/consent-policy";
import type { Consent } from "@shared/schemas/consent.schema";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../../test/render-with-providers";
import { ConsentPanel } from "./consent-panel";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));

const videoId = "11111111-1111-4111-8111-111111111111";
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
const granted: Consent = {
	id: "c1",
	videoId,
	policyVersion: CONSENT_POLICY.version,
	scopes: ["vitals", "appearance"],
	method: "self",
	subjectName: null,
	subjectHint: null,
	hasEvidence: false,
	grantedAt: "2026-12-16T01:02:03.000Z",
};

type Call = { method: string; path: string; body: unknown };
type Handler = (call: Call) => Response | Promise<Response>;

let calls: Call[] = [];

function stubApi(handlers: Record<string, Handler>) {
	calls = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const method = init?.method ?? "GET";
			const path = new URL(input.toString(), "http://localhost").pathname;
			const call: Call = { method, path, body: init?.body };
			calls.push(call);
			const handler = handlers[`${method} ${path}`];
			return (
				handler?.(call) ??
				Response.json({ message: "Not found" }, { status: 404 })
			);
		}),
	);
}

const detailPath = `/api/videos/${videoId}`;
const detail = (consent: Consent | null) => () =>
	Response.json({ video, consent });

function posts(path: string): Call[] {
	return calls.filter((c) => c.method === "POST" && c.path === path);
}

async function renderForm() {
	stubApi({ [`GET ${detailPath}`]: detail(null) });
	const view = renderWithProviders(<ConsentPanel videoId={videoId} />);
	await screen.findByRole("form", { name: "同意の入力" });
	return view;
}

const submitButton = () =>
	screen.getByRole("button", { name: "同意を登録する" });
const attest = () =>
	screen.getByRole("checkbox", {
		name: "映っている本人から、上で選んだ項目について了承を得ました。",
	});
const scopeBox = (title: string) =>
	screen.getByRole("checkbox", { name: new RegExp(`^${title}`) });

beforeEach(() => navigate.mockReset());
afterEach(() => vi.unstubAllGlobals());

describe("ConsentPanel", () => {
	it("shows loading, then explains a failed load in Japanese", async () => {
		stubApi({});
		renderWithProviders(<ConsentPanel videoId={videoId} />);
		expect(screen.getByText("読み込み中…")).toBeVisible();
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"動画が見つかりません。",
		);
	});
});

describe("consent form", () => {
	it("shows the policy text and every scope description from CONSENT_POLICY", async () => {
		await renderForm();
		expect(
			screen.getByRole("heading", { name: CONSENT_POLICY.title }),
		).toBeVisible();
		for (const paragraph of CONSENT_POLICY.body) {
			expect(screen.getByText(paragraph)).toBeVisible();
		}
		for (const entry of CONSENT_POLICY.scopes) {
			const box = screen.getByRole("checkbox", {
				name: new RegExp(`^${entry.title}`),
			});
			expect(box).toHaveAccessibleDescription(entry.description);
			expect(screen.getByText(entry.description)).toBeVisible();
		}
		expect(screen.getByText(/今回の版では外部に送信しません/)).toBeVisible();
	});

	it("starts with nothing selected and a disabled submit button", async () => {
		const { user } = await renderForm();
		for (const box of screen.getAllByRole("checkbox")) {
			expect(box).not.toBeChecked();
		}
		expect(submitButton()).toBeDisabled();
		await user.click(scopeBox("健康指標"));
		expect(submitButton()).toBeDisabled();
		await user.click(attest());
		expect(submitButton()).toBeEnabled();
		await user.click(scopeBox("健康指標"));
		expect(submitButton()).toBeDisabled();
	});

	it("only allows ethnicity with appearance, and never external_api", async () => {
		const { user } = await renderForm();
		expect(scopeBox("人種の推定")).toBeDisabled();
		expect(scopeBox("外部への送信")).toBeDisabled();
		await user.click(scopeBox("外見"));
		expect(scopeBox("人種の推定")).toBeEnabled();
		await user.click(scopeBox("人種の推定"));
		expect(scopeBox("人種の推定")).toBeChecked();
		await user.click(scopeBox("外見"));
		expect(scopeBox("人種の推定")).not.toBeChecked();
		expect(scopeBox("人種の推定")).toBeDisabled();
		await user.click(scopeBox("外部への送信"));
		expect(scopeBox("外部への送信")).not.toBeChecked();
	});

	it("explains that written consent needs evidence after registering", async () => {
		const { user } = await renderForm();
		expect(screen.queryByRole("note")).not.toBeInTheDocument();
		await user.click(screen.getByRole("radio", { name: /^書面/ }));
		expect(screen.getByRole("note")).toHaveTextContent(
			"登録後に証拠のファイルを追加してください。追加するまで解析は開始できません",
		);
		await user.click(screen.getByRole("radio", { name: /^動画内の口頭同意/ }));
		expect(screen.queryByRole("note")).not.toBeInTheDocument();
	});

	it("sends the contract input and then shows the summary", async () => {
		let consent: Consent | null = null;
		stubApi({
			[`GET ${detailPath}`]: () => Response.json({ video, consent }),
			[`POST ${detailPath}/consent`]: () => {
				consent = { ...granted, scopes: ["vitals"], method: "written" };
				return Response.json({ consent }, { status: 201 });
			},
		});
		const { user } = renderWithProviders(<ConsentPanel videoId={videoId} />);
		await screen.findByRole("form", { name: "同意の入力" });

		await user.click(scopeBox("音声・発話・読唇"));
		await user.click(scopeBox("健康指標"));
		await user.click(screen.getByRole("radio", { name: /^書面/ }));
		await user.type(
			screen.getByRole("textbox", { name: "対象者の名前（任意）" }),
			" 山田 ",
		);
		await user.click(attest());
		await user.click(submitButton());

		await waitFor(() => expect(posts(`${detailPath}/consent`)).toHaveLength(1));
		expect(
			JSON.parse(posts(`${detailPath}/consent`)[0].body as string),
		).toEqual({
			policyVersion: CONSENT_POLICY.version,
			scopes: ["vitals", "speech"],
			method: "written",
			attestedByOwner: true,
			subjectName: "山田",
		});
		expect(
			await screen.findByRole("region", { name: "同意の内容" }),
		).toBeVisible();
	});

	it("omits optional fields that were left empty", async () => {
		stubApi({
			[`GET ${detailPath}`]: detail(null),
			[`POST ${detailPath}/consent`]: () =>
				Response.json({ consent: granted }, { status: 201 }),
		});
		const { user } = renderWithProviders(<ConsentPanel videoId={videoId} />);
		await screen.findByRole("form", { name: "同意の入力" });
		await user.click(scopeBox("健康指標"));
		await user.click(attest());
		await user.click(submitButton());
		await waitFor(() => expect(posts(`${detailPath}/consent`)).toHaveLength(1));
		expect(
			JSON.parse(posts(`${detailPath}/consent`)[0].body as string),
		).toEqual({
			policyVersion: CONSENT_POLICY.version,
			scopes: ["vitals"],
			method: "self",
			attestedByOwner: true,
		});
	});

	it("sends the subject hint picked on the video", async () => {
		stubApi({
			[`GET ${detailPath}`]: detail(null),
			[`POST ${detailPath}/consent`]: () =>
				Response.json({ consent: granted }, { status: 201 }),
		});
		const { user } = renderWithProviders(<ConsentPanel videoId={videoId} />);
		await screen.findByRole("form", { name: "同意の入力" });
		const element = document.querySelector("video") as HTMLVideoElement;
		vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
			left: 0,
			top: 0,
			width: 320,
			height: 240,
			right: 320,
			bottom: 240,
			x: 0,
			y: 0,
			toJSON: () => ({}),
		});
		Object.defineProperty(element, "videoWidth", { value: 320 });
		Object.defineProperty(element, "videoHeight", { value: 240 });
		Object.defineProperty(element, "currentTime", {
			value: 1.5,
			writable: true,
		});
		fireEvent.click(element, { clientX: 160, clientY: 60 });
		expect(screen.getByText(/指定済み: 1\.5 秒の位置/)).toBeVisible();

		await user.click(scopeBox("健康指標"));
		await user.click(attest());
		await user.click(submitButton());
		await waitFor(() => expect(posts(`${detailPath}/consent`)).toHaveLength(1));
		expect(
			JSON.parse(posts(`${detailPath}/consent`)[0].body as string).subjectHint,
		).toEqual({ t: 1.5, x: 0.5, y: 0.25 });
	});

	it("disables the button while sending to prevent a double submit", async () => {
		let release: (response: Response) => void = () => undefined;
		let consent: Consent | null = null;
		stubApi({
			[`GET ${detailPath}`]: () => Response.json({ video, consent }),
			[`POST ${detailPath}/consent`]: () =>
				new Promise<Response>((resolve) => {
					release = resolve;
				}),
		});
		const { user } = renderWithProviders(<ConsentPanel videoId={videoId} />);
		await screen.findByRole("form", { name: "同意の入力" });
		await user.click(scopeBox("健康指標"));
		await user.click(attest());
		await user.click(submitButton());
		const sending = await screen.findByRole("button", {
			name: "登録しています…",
		});
		expect(sending).toBeDisabled();
		fireEvent.submit(screen.getByRole("form", { name: "同意の入力" }));
		expect(posts(`${detailPath}/consent`)).toHaveLength(1);
		consent = granted;
		release(Response.json({ consent: granted }, { status: 201 }));
		await screen.findByRole("region", { name: "同意の内容" });
	});

	it("does not submit by form event while the button would be disabled", async () => {
		await renderForm();
		fireEvent.submit(screen.getByRole("form", { name: "同意の入力" }));
		expect(posts(`${detailPath}/consent`)).toHaveLength(0);
	});

	it.each([
		[409, "consent_exists", "すでに同意が登録"],
		[422, "policy_version_mismatch", "文面が更新"],
		[422, "ethnicity_requires_appearance", "「外見」への同意も必要"],
		[422, "external_api_not_grantable", "選べません"],
		[404, "not_found", "動画が見つかりません"],
	])("shows %i %s in Japanese", async (status, message, expected) => {
		stubApi({
			[`GET ${detailPath}`]: detail(null),
			[`POST ${detailPath}/consent`]: () =>
				Response.json({ message }, { status }),
		});
		const { user } = renderWithProviders(<ConsentPanel videoId={videoId} />);
		await screen.findByRole("form", { name: "同意の入力" });
		await user.click(scopeBox("健康指標"));
		await user.click(attest());
		await user.click(submitButton());
		expect(await screen.findByRole("alert")).toHaveTextContent(expected);
		expect(submitButton()).toBeEnabled();
	});
});

describe("consent summary", () => {
	async function renderSummary(
		consent: Consent,
		extra: Record<string, Handler> = {},
	) {
		stubApi({ [`GET ${detailPath}`]: detail(consent), ...extra });
		const view = renderWithProviders(<ConsentPanel videoId={videoId} />);
		await screen.findByRole("region", { name: "同意の内容" });
		return view;
	}

	it("lists the granted scopes, method, date, version, subject and evidence", async () => {
		await renderSummary({
			...granted,
			subjectHint: { t: 2, x: 0.1, y: 0.2 },
		});
		const summary = screen.getByRole("region", { name: "同意の内容" });
		expect(summary).toHaveTextContent("健康指標、外見");
		expect(summary).toHaveTextContent("本人が操作");
		expect(summary).toHaveTextContent(
			new Date(granted.grantedAt).toLocaleString("ja-JP"),
		);
		expect(summary).toHaveTextContent(CONSENT_POLICY.version);
		expect(summary).toHaveTextContent("あり（2.0 秒の位置）");
		expect(summary).toHaveTextContent("証拠のファイルなし");
		expect(summary).toHaveTextContent(
			"項目を変更するには、いったん撤回して動画を登録し直してください。",
		);
		expect(screen.queryByRole("alert")).not.toBeInTheDocument();
	});

	it("shows an unparsable date as it is", async () => {
		await renderSummary({
			...granted,
			grantedAt: "yesterday",
			hasEvidence: true,
			method: "verbal_recorded",
		});
		const summary = screen.getByRole("region", { name: "同意の内容" });
		expect(summary).toHaveTextContent("yesterday");
		expect(summary).toHaveTextContent("動画内の口頭同意");
		expect(summary).toHaveTextContent("証拠のファイルあり");
	});

	it("warns when written consent has no evidence, and not when it has", async () => {
		await renderSummary({ ...granted, method: "written" });
		expect(screen.getByRole("alert")).toHaveTextContent(
			"登録後に証拠のファイルを追加してください。追加するまで解析は開始できません",
		);
	});

	it("does not warn when written consent already has evidence", async () => {
		await renderSummary({ ...granted, method: "written", hasEvidence: true });
		expect(screen.queryByRole("alert")).not.toBeInTheDocument();
		expect(screen.queryByLabelText(/証拠のファイル（/)).not.toBeInTheDocument();
	});

	const evidenceInput = () =>
		screen.getByLabelText(/証拠のファイル（PDF・JPEG・PNG、10MB 以内）/);

	it("rejects a wrong type or a too large file before sending", async () => {
		await renderSummary({ ...granted, method: "written" });
		fireEvent.change(evidenceInput(), {
			target: { files: [new File(["x"], "a.gif", { type: "image/gif" })] },
		});
		expect(
			await screen.findByText("PDF・JPEG・PNG のファイルを選んでください。"),
		).toBeVisible();
		const big = new File(["x"], "big.pdf", { type: "application/pdf" });
		Object.defineProperty(big, "size", { value: 10 * 1024 * 1024 + 1 });
		fireEvent.change(evidenceInput(), { target: { files: [big] } });
		expect(await screen.findByText(/ファイルが大きすぎます/)).toBeVisible();
		expect(posts(`${detailPath}/consent/evidence`)).toHaveLength(0);
	});

	it("ignores an empty selection", async () => {
		await renderSummary({ ...granted, method: "written" });
		fireEvent.change(evidenceInput(), { target: { files: [] } });
		expect(posts(`${detailPath}/consent/evidence`)).toHaveLength(0);
	});

	it("uploads valid evidence and reports success", async () => {
		let consent: Consent = { ...granted, method: "written" };
		stubApi({
			[`GET ${detailPath}`]: () => Response.json({ video, consent }),
			[`POST ${detailPath}/consent/evidence`]: () => {
				consent = { ...consent, hasEvidence: true };
				return Response.json({ consent });
			},
		});
		renderWithProviders(<ConsentPanel videoId={videoId} />);
		await screen.findByRole("region", { name: "同意の内容" });
		const file = new File(["%PDF"], "consent.pdf", { type: "application/pdf" });
		fireEvent.change(evidenceInput(), { target: { files: [file] } });
		expect(await screen.findByRole("status")).toHaveTextContent(
			"証拠のファイルを追加しました。",
		);
		const sent = posts(`${detailPath}/consent/evidence`);
		expect(sent).toHaveLength(1);
		expect(sent[0].body).toBe(file);
		await waitFor(() =>
			expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
		);
	});

	it("shows a server error from the evidence upload in Japanese", async () => {
		await renderSummary(
			{ ...granted, method: "written" },
			{
				[`POST ${detailPath}/consent/evidence`]: () =>
					Response.json({ message: "too_large" }, { status: 413 }),
			},
		);
		fireEvent.change(evidenceInput(), {
			target: {
				files: [new File(["x"], "a.png", { type: "image/png" })],
			},
		});
		expect(
			await screen.findByText(/ファイルが大きすぎます。10MB 以内/),
		).toBeVisible();
	});
});

describe("withdrawing consent", () => {
	async function renderSummary(extra: Record<string, Handler> = {}) {
		stubApi({ [`GET ${detailPath}`]: detail(granted), ...extra });
		const view = renderWithProviders(<ConsentPanel videoId={videoId} />);
		await screen.findByRole("region", { name: "同意の内容" });
		return view;
	}

	it("does nothing when the confirmation is cancelled", async () => {
		const { user } = await renderSummary();
		await user.click(screen.getByRole("button", { name: "同意を撤回" }));
		const dialog = screen.getByRole("dialog");
		expect(dialog).toHaveTextContent(
			"同意を撤回すると、アプリ内の動画・同意記録と証拠ファイル・解析結果を削除します。",
		);
		expect(dialog).toHaveTextContent("消去履歴には動画と所有者の ID");
		expect(dialog).toHaveTextContent(
			"外部で作成した 3D モデル、バックアップは削除されません。元に戻せません。",
		);
		await user.click(within(dialog).getByRole("button", { name: "やめる" }));
		await waitFor(() =>
			expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
		);
		expect(posts(`${detailPath}/consent/withdraw`)).toHaveLength(0);
		expect(navigate).not.toHaveBeenCalled();
	});

	it("withdraws and moves to /videos on success", async () => {
		const { user } = await renderSummary({
			[`POST ${detailPath}/consent/withdraw`]: () =>
				new Response(null, { status: 204 }),
		});
		await user.click(screen.getByRole("button", { name: "同意を撤回" }));
		await user.click(
			within(screen.getByRole("dialog")).getByRole("button", {
				name: "撤回して消去する",
			}),
		);
		await waitFor(() =>
			expect(navigate).toHaveBeenCalledWith({ to: "/videos" }),
		);
		expect(posts(`${detailPath}/consent/withdraw`)).toHaveLength(1);
		expect(
			screen.getByText("同意を撤回しました。動画の一覧へ移動します。"),
		).toBeVisible();
	});

	it("keeps the dialog and explains a running job", async () => {
		const { user } = await renderSummary({
			[`POST ${detailPath}/consent/withdraw`]: () =>
				Response.json({ message: "job_running" }, { status: 409 }),
		});
		await user.click(screen.getByRole("button", { name: "同意を撤回" }));
		await user.click(
			within(screen.getByRole("dialog")).getByRole("button", {
				name: "撤回して消去する",
			}),
		);
		expect(await screen.findByRole("alert")).toHaveTextContent("解析が実行中");
		expect(navigate).not.toHaveBeenCalled();
		// 開き直すと、前回のエラーは消えている。
		await user.click(
			within(screen.getByRole("dialog")).getByRole("button", {
				name: "やめる",
			}),
		);
		await user.click(screen.getByRole("button", { name: "同意を撤回" }));
		expect(screen.queryByRole("alert")).not.toBeInTheDocument();
	});

	it("cannot be closed while the withdrawal is in progress", async () => {
		let release: (response: Response) => void = () => undefined;
		const { user } = await renderSummary({
			[`POST ${detailPath}/consent/withdraw`]: () =>
				new Promise<Response>((resolve) => {
					release = resolve;
				}),
		});
		await user.click(screen.getByRole("button", { name: "同意を撤回" }));
		const dialog = screen.getByRole("dialog");
		await user.click(
			within(dialog).getByRole("button", { name: "撤回して消去する" }),
		);
		const busy = await within(dialog).findByRole("button", {
			name: "消去しています…",
		});
		expect(busy).toBeDisabled();
		expect(
			within(dialog).getByRole("button", { name: "やめる" }),
		).toBeDisabled();
		fireEvent.click(within(dialog).getByRole("button", { name: "閉じる" }));
		expect(screen.getByRole("dialog")).toBeVisible();
		release(new Response(null, { status: 204 }));
		await waitFor(() => expect(navigate).toHaveBeenCalled());
	});
});
