import { createReadStream } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { HttpError } from "../app/http-error";

// 範囲外アクセスを防ぐパス解決と、Range 付きのファイル応答（契約 §8）。

export type FileSlice = {
	path: string;
	start: number;
	end: number;
	size: number;
	mediaType: string;
};

/** root の外に出るパスは 404 にする。 */
export function resolveInside(root: string, relative: string): string {
	const base = path.resolve(root);
	if (relative.includes("\0")) throw new HttpError(404, "Not found");
	const resolved = path.resolve(base, relative);
	if (resolved === base || !resolved.startsWith(`${base}${path.sep}`)) {
		throw new HttpError(404, "Not found");
	}
	return resolved;
}

/** `bytes=a-b` / `bytes=a-` / `bytes=-n` を解釈する。ヘッダーが無ければ null、不正は 416。 */
export function parseRange(
	header: string | undefined,
	size: number,
): { start: number; end: number } | null {
	if (!header) return null;
	const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (!match || (match[1] === "" && match[2] === "")) {
		throw new HttpError(416, "Range not satisfiable");
	}
	let start: number;
	let end: number;
	if (match[1] === "") {
		const suffix = Number(match[2]);
		if (suffix === 0) throw new HttpError(416, "Range not satisfiable");
		start = Math.max(0, size - suffix);
		end = size - 1;
	} else {
		start = Number(match[1]);
		end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
	}
	if (start > end || start >= size) {
		throw new HttpError(416, "Range not satisfiable");
	}
	return { start, end };
}

/** ファイル全体、または Range で指定された部分を表す FileSlice を作る。 */
export function sliceFile(
	filePath: string,
	size: number,
	mediaType: string,
	rangeHeader?: string,
): { slice: FileSlice; partial: boolean } {
	const range = parseRange(rangeHeader, size);
	const slice: FileSlice = {
		path: filePath,
		start: range?.start ?? 0,
		end: range?.end ?? Math.max(0, size - 1),
		size,
		mediaType,
	};
	return { slice, partial: range !== null };
}

export function fileResponse(slice: FileSlice, partial: boolean): Response {
	const length = slice.size === 0 ? 0 : slice.end - slice.start + 1;
	const headers = new Headers({
		"Content-Type": slice.mediaType,
		"Content-Length": String(length),
		"Accept-Ranges": "bytes",
		"Cache-Control": "private, no-store",
		"X-Content-Type-Options": "nosniff",
	});
	if (partial) {
		headers.set(
			"Content-Range",
			`bytes ${slice.start}-${slice.end}/${slice.size}`,
		);
	}
	const body =
		length === 0
			? null
			: (Readable.toWeb(
					createReadStream(slice.path, { start: slice.start, end: slice.end }),
				) as unknown as ReadableStream<Uint8Array>);
	return new Response(body, { status: partial ? 206 : 200, headers });
}
