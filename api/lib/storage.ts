import path from "node:path";
import type { StageName } from "../../shared/schemas/stages";

// 実行時のデータの置き場（契約 §1）。1本の動画に関するファイルは、すべて videoRoot の下に置く。
// ID は UUID だけを受け付ける（利用者の入力をパスに使わないため）。

const idPattern =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertStorageId(id: string): string {
	if (!idPattern.test(id)) throw new Error("Invalid storage id");
	return id;
}

const extPattern = /^[a-z0-9]{1,8}$/;

/** 拡張子は英小文字と数字だけ（ファイル名から取った文字列をそのままパスに使わせない）。 */
export function assertStorageExt(ext: string): string {
	if (!extPattern.test(ext)) throw new Error("Invalid storage extension");
	return ext;
}

export function createStorage(dataDir: string) {
	const root = path.resolve(dataDir);
	const videoRoot = (videoId: string) =>
		path.join(root, "videos", assertStorageId(videoId));
	const jobDir = (videoId: string, jobId: string) =>
		path.join(videoRoot(videoId), "jobs", assertStorageId(jobId));
	return {
		dataDir: root,
		modelsDir: path.join(root, "models"),
		trashDir: path.join(root, "trash"),
		videosDir: path.join(root, "videos"),
		videoRoot,
		sourcePath: (videoId: string, ext: string) =>
			path.join(videoRoot(videoId), `source.${assertStorageExt(ext)}`),
		consentDir: (videoId: string) => path.join(videoRoot(videoId), "consent"),
		evidencePath: (videoId: string, ext: string) =>
			path.join(
				videoRoot(videoId),
				"consent",
				`evidence.${assertStorageExt(ext)}`,
			),
		jobDir,
		stageDir: (videoId: string, jobId: string, stage: StageName) =>
			path.join(jobDir(videoId, jobId), "stages", stage),
	};
}

export type Storage = ReturnType<typeof createStorage>;
