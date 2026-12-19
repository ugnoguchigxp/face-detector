import { useEffect, useReducer, useRef, useState } from "react";
import { useUploadVideoMutation } from "../../data";
import { ConsentNote } from "./consent-note";
import { formatDuration, recordingFileName } from "./format";
import {
	classifyMediaError,
	initialRecordState,
	MAX_RECORD_SECONDS,
	RECORD_FAILURE_MESSAGES,
	type RecordFormat,
	recordReducer,
} from "./record-state";
import {
	type ActiveRecorder,
	browserRecorder,
	type RecorderDevice,
} from "./recorder.browser";
import { describeApiError } from "./upload-rules";

export const RECORD_ADVICE_TEXT =
	"顔が明るく映り、肩まで入るようにしてください。録画中はできるだけ動かずにいると、心拍などの測定が安定します。";
export const MIRROR_NOTE_TEXT =
	"プレビューは鏡のように左右反転して表示しています。記録される動画は反転しません。";

function stopStream(stream: MediaStream | null) {
	for (const track of stream?.getTracks() ?? []) track.stop();
}

/** 録画の画面。`device` は試験で差し替える。 */
export function RecordPanel({
	device = browserRecorder,
}: {
	device?: RecorderDevice;
}) {
	const [state, dispatch] = useReducer(recordReducer, initialRecordState);
	const [stream, setStream] = useState<MediaStream | null>(null);
	const [previewUrl, setPreviewUrl] = useState<string | null>(null);
	const [ratio, setRatio] = useState(0);
	const mutation = useUploadVideoMutation();

	const mounted = useRef(true);
	const streamRef = useRef<MediaStream | null>(null);
	const recorderRef = useRef<ActiveRecorder | null>(null);
	const formatRef = useRef<RecordFormat | null>(null);
	const blobRef = useRef<Blob | null>(null);
	const urlRef = useRef<string | null>(null);
	const startedAtRef = useRef(0);
	const requestRef = useRef(0);
	const stopRef = useRef<(auto: boolean) => void>(() => undefined);

	const releaseCamera = () => {
		stopStream(streamRef.current);
		streamRef.current = null;
		setStream(null);
	};
	const releaseRecording = () => {
		if (urlRef.current) URL.revokeObjectURL(urlRef.current);
		urlRef.current = null;
		blobRef.current = null;
		setPreviewUrl(null);
	};

	// 画面を離れるときに、カメラの停止と確認再生の URL の破棄を必ず行う。
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			requestRef.current += 1;
			recorderRef.current?.stop().catch(() => undefined);
			recorderRef.current = null;
			stopStream(streamRef.current);
			streamRef.current = null;
			if (urlRef.current) URL.revokeObjectURL(urlRef.current);
			urlRef.current = null;
		};
	}, []);

	const requestCamera = async (again = false) => {
		releaseRecording();
		dispatch({ type: again ? "retake" : "request" });
		if (!device.isSupported()) {
			dispatch({ type: "failed", reason: "unsupported" });
			return;
		}
		const format = device.pickFormat();
		if (!format) {
			dispatch({ type: "failed", reason: "unsupported" });
			return;
		}
		const current = ++requestRef.current;
		let opened: MediaStream;
		try {
			opened = await device.open();
		} catch (error) {
			if (requestRef.current === current) {
				dispatch({ type: "failed", reason: classifyMediaError(error) });
			}
			return;
		}
		if (requestRef.current !== current) {
			stopStream(opened);
			return;
		}
		formatRef.current = format;
		streamRef.current = opened;
		setStream(opened);
		dispatch({ type: "granted" });
	};

	const closeCamera = () => {
		requestRef.current += 1;
		releaseCamera();
		dispatch({ type: "close" });
	};

	const startRecording = () => {
		const active = streamRef.current;
		const format = formatRef.current;
		if (!active || !format) return;
		try {
			const recorder = device.createRecorder(active, format);
			recorder.start();
			recorderRef.current = recorder;
		} catch {
			releaseCamera();
			dispatch({ type: "failed", reason: "failed" });
			return;
		}
		startedAtRef.current = Date.now();
		dispatch({ type: "start" });
	};

	stopRef.current = (auto: boolean) => {
		const recorder = recorderRef.current;
		const format = formatRef.current;
		if (!recorder || !format) return;
		recorderRef.current = null;
		const elapsed = Math.min(
			(Date.now() - startedAtRef.current) / 1000,
			MAX_RECORD_SECONDS,
		);
		recorder.stop().then(
			(blob) => {
				releaseCamera();
				if (!mounted.current) return;
				blobRef.current = blob;
				const url = URL.createObjectURL(blob);
				urlRef.current = url;
				setPreviewUrl(url);
				dispatch({
					type: "stopped",
					durationSec: auto ? MAX_RECORD_SECONDS : elapsed,
					autoStopped: auto,
				});
			},
			() => {
				releaseCamera();
				if (mounted.current) dispatch({ type: "failed", reason: "failed" });
			},
		);
	};

	const recording = state.phase === "recording";
	useEffect(() => {
		if (!recording) return;
		const timer = setInterval(() => {
			const elapsedSec = (Date.now() - startedAtRef.current) / 1000;
			if (elapsedSec >= MAX_RECORD_SECONDS) {
				clearInterval(timer);
				stopRef.current(true);
				return;
			}
			dispatch({ type: "tick", elapsedSec });
		}, 250);
		return () => clearInterval(timer);
	}, [recording]);

	const submit = async () => {
		const blob = blobRef.current;
		const format = formatRef.current;
		if (!blob || !format) return;
		const file = new File(
			[blob],
			recordingFileName(new Date(), format.extension),
			{ type: format.contentType },
		);
		setRatio(0);
		dispatch({ type: "submit" });
		try {
			await mutation.mutateAsync({ file, onProgress: setRatio });
		} catch (error) {
			if (mounted.current) {
				dispatch({ type: "uploadFailed", message: describeApiError(error) });
			}
			return;
		}
		releaseRecording();
		if (mounted.current) dispatch({ type: "uploaded" });
	};

	const live = state.phase === "ready" || state.phase === "recording";
	return (
		<section aria-labelledby="record-heading" className="detail-panels">
			<h2 id="record-heading">カメラで録画</h2>
			<ConsentNote />
			<p className="muted">{RECORD_ADVICE_TEXT}</p>
			{(state.phase === "requesting" || live) && (
				<PreviewVideo stream={stream} />
			)}
			{live && <p className="muted">{MIRROR_NOTE_TEXT}</p>}
			{state.phase === "idle" && (
				<button
					type="button"
					className="auth-open-button"
					onClick={() => void requestCamera()}
				>
					カメラを使う
				</button>
			)}
			{state.phase === "requesting" && (
				<p role="status" className="muted">
					カメラとマイクの許可を待っています…
				</p>
			)}
			{state.phase === "ready" && (
				<div>
					<button
						type="button"
						className="auth-open-button"
						onClick={startRecording}
					>
						録画開始
					</button>{" "}
					<button
						type="button"
						className="auth-open-button"
						onClick={closeCamera}
					>
						カメラを止める
					</button>
				</div>
			)}
			{state.phase === "recording" && (
				<div>
					<p role="timer" aria-label="経過時間">
						{formatDuration(state.elapsedSec)} /{" "}
						{formatDuration(MAX_RECORD_SECONDS)}
					</p>
					<button
						type="button"
						className="auth-open-button"
						onClick={() => stopRef.current(false)}
					>
						停止
					</button>
				</div>
			)}
			{(state.phase === "review" || state.phase === "uploading") && (
				<div>
					{state.autoStopped && (
						<p role="status">
							録画の上限（{formatDuration(MAX_RECORD_SECONDS)}
							）に達したため、自動で停止しました。
						</p>
					)}
					{previewUrl && (
						// biome-ignore lint/a11y/useMediaCaption: 利用者が撮った動画で、字幕は無い。
						<video
							className="detail-video"
							src={previewUrl}
							controls
							aria-label="録画の確認"
						/>
					)}
					<p className="muted">
						録画の長さ: {formatDuration(state.durationSec)}
					</p>
					{state.phase === "review" && state.uploadError && (
						<p role="alert" className="status error">
							{state.uploadError}
						</p>
					)}
					{state.phase === "uploading" && (
						<p>
							<progress aria-label="登録の進捗" value={ratio} max={1} />{" "}
							{Math.round(ratio * 100)}%
						</p>
					)}
					<button
						type="button"
						className="auth-open-button"
						onClick={() => void requestCamera(true)}
						disabled={state.phase === "uploading"}
					>
						撮り直し
					</button>{" "}
					<button
						type="button"
						className="auth-open-button"
						onClick={() => void submit()}
						disabled={state.phase === "uploading"}
					>
						この動画を登録
					</button>
				</div>
			)}
			{state.phase === "done" && (
				<div>
					<p role="status">登録しました。一覧に表示されます。</p>
					<button
						type="button"
						className="auth-open-button"
						onClick={() => dispatch({ type: "reset" })}
					>
						続けて録画する
					</button>
				</div>
			)}
			{state.phase === "error" && (
				<div>
					<p role="alert" className="status error">
						{RECORD_FAILURE_MESSAGES[state.reason]}
					</p>
					{state.reason !== "unsupported" && (
						<button
							type="button"
							className="auth-open-button"
							onClick={() => void requestCamera()}
						>
							もう一度試す
						</button>
					)}
				</div>
			)}
		</section>
	);
}

function PreviewVideo({ stream }: { stream: MediaStream | null }) {
	const ref = useRef<HTMLVideoElement>(null);
	useEffect(() => {
		if (ref.current) ref.current.srcObject = stream;
	}, [stream]);
	return (
		<video
			ref={ref}
			className="detail-video"
			autoPlay
			muted
			playsInline
			aria-label="カメラのプレビュー"
			style={{ transform: "scaleX(-1)" }}
		/>
	);
}
