import fs from "node:fs/promises";
import path from "node:path";
import { resolveInside } from "../../lib/files";

/**
 * 段階のディレクトリの中に実在する通常ファイルを解決する。
 * `..` や、外を指すシンボリックリンク、ディレクトリ、存在しないものは null。
 */
export async function resolveArtifactFile(
	stageDir: string,
	relativePath: string,
): Promise<{ path: string; size: number } | null> {
	try {
		const resolved = resolveInside(stageDir, relativePath);
		const [file, root] = await Promise.all([
			fs.realpath(resolved),
			fs.realpath(stageDir),
		]);
		if (!file.startsWith(`${root}${path.sep}`)) return null;
		const stat = await fs.stat(file);
		return stat.isFile() ? { path: file, size: stat.size } : null;
	} catch {
		return null;
	}
}
