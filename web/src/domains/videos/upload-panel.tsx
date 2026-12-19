import { type ChangeEvent, type DragEvent, useRef, useState } from "react";
import { useUploadVideoMutation } from "../../data";
import { ConsentNote } from "./consent-note";
import {
	describeApiError,
	MAX_VIDEO_BYTES,
	uploadErrorText,
	validateVideoFile,
} from "./upload-rules";

export const UPLOAD_BUSY_TEXT =
	"送信中です。完了するか中止してから、もう一度選んでください。";
export const UPLOAD_CANCELLED_TEXT = "送信を中止しました。";

type Status =
	| { kind: "idle" }
	| { kind: "uploading"; ratio: number }
	| { kind: "success"; name: string }
	| { kind: "error"; message: string }
	| { kind: "cancelled" };

export function UploadPanel() {
	const mutation = useUploadVideoMutation();
	const [status, setStatus] = useState<Status>({ kind: "idle" });
	const [dragging, setDragging] = useState(false);
	const [busyNotice, setBusyNotice] = useState(false);
	const attempt = useRef(0);
	const abort = useRef<AbortController | null>(null);
	const uploading = status.kind === "uploading";

	const startUpload = async (file: File) => {
		const rejected = validateVideoFile(file);
		if (rejected) {
			setStatus({ kind: "error", message: uploadErrorText(rejected) });
			return;
		}
		const current = ++attempt.current;
		const isCurrent = () => attempt.current === current;
		const controller = new AbortController();
		abort.current = controller;
		setStatus({ kind: "uploading", ratio: 0 });
		try {
			await mutation.mutateAsync({
				file,
				signal: controller.signal,
				onProgress: (ratio) => {
					if (isCurrent()) setStatus({ kind: "uploading", ratio });
				},
			});
			if (isCurrent()) setStatus({ kind: "success", name: file.name });
		} catch (error) {
			if (isCurrent()) {
				setStatus({ kind: "error", message: describeApiError(error) });
			}
		}
	};

	const accept = (file: File | undefined) => {
		if (!file) return;
		if (uploading) {
			setBusyNotice(true);
			return;
		}
		setBusyNotice(false);
		void startUpload(file);
	};

	const onChange = (event: ChangeEvent<HTMLInputElement>) => {
		const file = event.target.files?.[0];
		// 同じファイルをもう一度選べるように、選択を空に戻す。
		event.target.value = "";
		accept(file);
	};

	const onDrop = (event: DragEvent<HTMLFieldSetElement>) => {
		event.preventDefault();
		setDragging(false);
		accept(event.dataTransfer.files[0]);
	};

	const cancel = () => {
		attempt.current += 1;
		// 送信そのものを止める。
		abort.current?.abort();
		mutation.reset();
		setBusyNotice(false);
		setStatus({ kind: "cancelled" });
	};

	return (
		<section aria-labelledby="upload-heading" className="detail-panels">
			<h2 id="upload-heading">ファイルをアップロード</h2>
			<ConsentNote />
			<fieldset
				aria-label="動画のドロップ領域"
				className="table-panel"
				data-dragging={dragging || undefined}
				onDragOver={(event) => {
					event.preventDefault();
					setDragging(true);
				}}
				onDragLeave={() => setDragging(false)}
				onDrop={onDrop}
				style={{
					padding: "1rem",
					borderStyle: "dashed",
					textAlign: "center",
					outline: dragging ? "2px solid currentColor" : undefined,
				}}
			>
				<p className="muted">
					ここに動画をドロップするか、ファイルを選んでください（mp4・mov・webm、
					{Math.floor(MAX_VIDEO_BYTES / (1024 * 1024))}MB 以内）。
				</p>
				<input
					type="file"
					aria-label="動画ファイルを選ぶ"
					accept="video/mp4,video/quicktime,video/webm"
					onChange={onChange}
				/>
			</fieldset>
			{busyNotice && uploading && (
				<p role="status" className="muted">
					{UPLOAD_BUSY_TEXT}
				</p>
			)}
			{status.kind === "uploading" && (
				<div>
					<progress
						aria-label="アップロードの進捗"
						value={status.ratio}
						max={1}
					/>{" "}
					<span>{Math.round(status.ratio * 100)}%</span>{" "}
					<button type="button" className="auth-open-button" onClick={cancel}>
						中止
					</button>
				</div>
			)}
			{status.kind === "success" && (
				<p role="status">登録しました: {status.name}</p>
			)}
			{status.kind === "cancelled" && (
				<p role="status" className="muted">
					{UPLOAD_CANCELLED_TEXT}
				</p>
			)}
			{status.kind === "error" && (
				<p role="alert" className="status error">
					{status.message}
				</p>
			)}
		</section>
	);
}
