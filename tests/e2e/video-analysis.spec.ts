import { existsSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { createApiClient } from "../../workers/runner/api-client";
import { createJobRunner } from "../../workers/runner/job";

test("動画を登録して健康指標と発話を解析し、結果の確認後に同意を撤回する", async ({
	page,
	baseURL,
}) => {
	const token = process.env.FD_E2E_TOKEN;
	if (!token || !baseURL) throw new Error("E2E server configuration missing");
	await page.goto("/");
	await page.getByRole("link", { name: "Account", exact: true }).click();
	await page.getByLabel("Email").fill("admin@example.com");
	await page.getByLabel("Password").fill("password123456");
	await page.getByRole("button", { name: "ログイン" }).click();
	await expect(page.getByRole("button", { name: "Logout" })).toBeVisible();
	await page.goto("/videos");
	const filename = "pulse-72bpm-20s.mp4";
	await page
		.getByLabel("動画ファイルを選ぶ")
		.setInputFiles(path.resolve("fixtures/video", filename));
	const uploaded = page.getByRole("link", { name: filename });
	await expect(uploaded).toBeVisible();
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth - window.innerWidth,
		),
	).toBeLessThanOrEqual(0);
	await uploaded.click();
	const form = page.getByRole("form", { name: "同意の入力" });
	await form.getByRole("checkbox", { name: "健康指標" }).check();
	await form.getByRole("checkbox", { name: "音声・発話・読唇" }).check();
	await form.getByRole("checkbox", { name: /了承を得ました/ }).check();
	await form.getByRole("button", { name: "同意を登録する" }).click();
	const start = page.getByRole("form", { name: "解析の開始" });
	const startButton = start.getByRole("button", { name: "解析を開始" });
	await expect(startButton).toBeDisabled();
	await start.getByRole("checkbox", { name: /対象者以外の声/ }).check();
	const created = page.waitForResponse(
		(r) => r.request().method() === "POST" && r.url().endsWith("/analyses"),
	);
	await startButton.click();
	expect((await created).status()).toBe(201);
	const videoUrl = page.url();
	const workerId = "playwright-runner";
	const api = createApiClient({
		baseUrl: baseURL,
		token,
		fetch,
		sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
		retries: 0,
		retryDelayMs: 0,
	});
	const job = await api.claim(workerId);
	if (!job) throw new Error("no queued job");
	expect(job.stages).toEqual([
		"prepare",
		"speech",
		"vitals",
		"lipsync",
		"report",
	]);
	expect(videoUrl).toMatch(new RegExp(`/videos/${job.videoId}$`));
	// ブラウザ試験では推論のみを見本に置き換え、段階が申告した成果物だけを配置する。
	const runner = createJobRunner({
		api,
		workerId,
		repoRoot: process.cwd(),
		shutdown: new AbortController().signal,
		log: (message) => console.error(message),
		commandFor: (stage, jobDir) => [
			process.execPath,
			path.resolve("workers/runner/fixtures/stage-child.mjs"),
			"fixture",
			stage,
			jobDir,
		],
	});
	expect(await runner.runJob(job)).toBe("succeeded");
	await page.getByRole("link", { name: "結果を見る" }).first().click();
	await expect(
		page.getByRole("heading", { name: "心拍（回/分）" }),
	).toBeVisible();
	await expect(page.getByText("72", { exact: true }).first()).toBeVisible();
	const resultsUrl = `/api/analyses/${job.id}/results`;
	const response = await page.request.get(resultsUrl);
	expect(response.status()).toBe(200);
	expect(
		(await response.json()).results.map(
			(item: { status: string }) => item.status,
		),
	).toEqual(["ok", "ok", "ok", "ok", "ok"]);
	await page.goto(videoUrl);
	await page.getByRole("button", { name: "同意を撤回" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText("消去履歴");
	await dialog.getByRole("button", { name: "撤回して消去する" }).click();
	await expect(page).toHaveURL(/\/videos$/);
	await expect(page.getByRole("link", { name: filename })).toHaveCount(0);
	expect((await page.request.get(resultsUrl)).status()).toBe(404);
	expect((await page.request.get(`/api/videos/${job.videoId}`)).status()).toBe(
		404,
	);
	expect(existsSync(job.jobDir)).toBe(false);
	expect(existsSync(job.videoPath)).toBe(false);
});
