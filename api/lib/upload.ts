import { createHash } from "node:crypto";
import { mkdir, open, rm } from "node:fs/promises";
import path from "node:path";
import { HttpError } from "../app/http-error";

/**
 * 本文のストリームを、上限つきでファイルに書く（動画と同意の証拠で共通）。
 * 上限を超えたら、書きかけのファイルを消して 413 `too_large`。既にあるファイルには書かない。
 */
export async function writeStreamLimited(
	stream: ReadableStream<Uint8Array>,
	destPath: string,
	maxBytes: number,
): Promise<{ sizeBytes: number; sha256: string }> {
	await mkdir(path.dirname(destPath), { recursive: true });
	const handle = await open(destPath, "wx");
	const reader = stream.getReader();
	const hash = createHash("sha256");
	let sizeBytes = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			sizeBytes += value.byteLength;
			if (sizeBytes > maxBytes) throw new HttpError(413, "too_large");
			hash.update(value);
			await handle.writeFile(value);
		}
	} catch (error) {
		await reader.cancel().catch(() => undefined);
		await handle.close();
		await rm(destPath, { force: true });
		throw error;
	}
	await handle.close();
	return { sizeBytes, sha256: hash.digest("hex") };
}
