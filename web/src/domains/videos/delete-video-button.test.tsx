import { screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../../test/render-with-providers";
import { DELETE_CONFIRM_TEXT, DeleteVideoButton } from "./delete-video-button";

const videoId = "11111111-1111-4111-8111-111111111111";
let respond: () => Response | Promise<Response>;
const calls: string[] = [];

beforeEach(() => {
	calls.length = 0;
	respond = () => new Response(null, { status: 204 });
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			calls.push(
				`${init?.method ?? "GET"} ${new URL(input.toString(), "http://localhost").pathname}`,
			);
			return respond();
		}),
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("DeleteVideoButton", () => {
	it("does nothing when the confirmation is cancelled", async () => {
		const onDeleted = vi.fn();
		const { user } = renderWithProviders(
			<DeleteVideoButton videoId={videoId} onDeleted={onDeleted} />,
		);
		await user.click(screen.getByRole("button", { name: "動画を削除" }));
		expect(screen.getByText(DELETE_CONFIRM_TEXT)).toBeVisible();
		expect(screen.getByRole("dialog")).toHaveTextContent(
			"消去履歴には動画と所有者の ID",
		);
		expect(screen.getByRole("dialog")).toHaveTextContent(
			"バックアップは削除されません",
		);
		await user.click(screen.getByRole("button", { name: "キャンセル" }));
		expect(screen.queryByText(DELETE_CONFIRM_TEXT)).not.toBeVisible();
		expect(calls).toEqual([]);
		expect(onDeleted).not.toHaveBeenCalled();
	});

	it("deletes and then calls onDeleted", async () => {
		const onDeleted = vi.fn();
		const { user } = renderWithProviders(
			<DeleteVideoButton videoId={videoId} onDeleted={onDeleted} />,
		);
		await user.click(screen.getByRole("button", { name: "動画を削除" }));
		await user.click(screen.getByRole("button", { name: "削除する" }));
		await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
		expect(calls[0]).toBe(`POST /api/videos/${videoId}/delete`);
	});

	it("shows the reason and keeps the page when deletion fails", async () => {
		respond = () => Response.json({ message: "job_running" }, { status: 409 });
		const onDeleted = vi.fn();
		const { user } = renderWithProviders(
			<DeleteVideoButton videoId={videoId} onDeleted={onDeleted} />,
		);
		await user.click(screen.getByRole("button", { name: "動画を削除" }));
		await user.click(screen.getByRole("button", { name: "削除する" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"解析を停止しています。少し待ってからもう一度お試しください。",
		);
		expect(onDeleted).not.toHaveBeenCalled();
		await user.click(screen.getByRole("button", { name: "閉じる" }));
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("ignores close requests while deleting", async () => {
		let release: (response: Response) => void = () => undefined;
		respond = () =>
			new Promise<Response>((resolve) => {
				release = resolve;
			});
		const onDeleted = vi.fn();
		const { user } = renderWithProviders(
			<DeleteVideoButton videoId={videoId} onDeleted={onDeleted} />,
		);
		await user.click(screen.getByRole("button", { name: "動画を削除" }));
		await user.click(screen.getByRole("button", { name: "削除する" }));
		expect(
			await screen.findByRole("button", { name: "削除しています…" }),
		).toBeDisabled();
		await user.click(screen.getByRole("button", { name: "閉じる" }));
		expect(screen.getByText(DELETE_CONFIRM_TEXT)).toBeVisible();
		release(new Response(null, { status: 204 }));
		await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
	});
});
