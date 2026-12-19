// 動画の一覧・録画で使う表示用の純粋な関数。

const MB = 1024 * 1024;

/** 秒を `m:ss` にする。負の値・非数は 0:00。 */
export function formatDuration(seconds: number): string {
	const total =
		Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
	const minutes = Math.floor(total / 60);
	const rest = total % 60;
	return `${minutes}:${String(rest).padStart(2, "0")}`;
}

/** バイト数を MB（小数1桁）にする。 */
export function formatSizeMb(bytes: number): string {
	const value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
	return `${(value / MB).toFixed(1)} MB`;
}

function pad2(value: number): string {
	return String(value).padStart(2, "0");
}

/** ISO 8601 の日時を、端末の時刻で `YYYY/MM/DD HH:mm` にする。読めない値は「—」。 */
export function formatDateTime(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "—";
	return `${date.getFullYear()}/${pad2(date.getMonth() + 1)}/${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** 解像度の表示（例: `1280×720`）。 */
export function formatResolution(width: number, height: number): string {
	if (!(width > 0) || !(height > 0)) return "—";
	return `${width}×${height}`;
}

/** 録画ファイルの名前: `recording-YYYYMMDD-HHmmss.<拡張子>`（端末の時刻）。 */
export function recordingFileName(date: Date, extension: string): string {
	const day = `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;
	const time = `${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
	return `recording-${day}-${time}.${extension}`;
}
