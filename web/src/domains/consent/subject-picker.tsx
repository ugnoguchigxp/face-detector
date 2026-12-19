import type { SubjectHint } from "@shared/schemas/consent.schema";
import { type MouseEvent, useRef, useState } from "react";
import { videoFileUrl } from "../../data";
import { SUBJECT_PICKER_NOTICE } from "./consent-text";
import { pointToRatio } from "./subject-picker-math";

type SubjectPickerProps = {
	videoId: string;
	value: SubjectHint | null;
	onChange: (hint: SubjectHint | null) => void;
};

// 印を、指定した時刻の近くだけに出す（秒）。
const MARKER_WINDOW_SEC = 0.5;
const DEFAULT_ASPECT = "16 / 9";

/** 動画の1コマ上で、対象者の顔をクリックして指定する。 */
export function SubjectPicker({
	videoId,
	value,
	onChange,
}: SubjectPickerProps) {
	const videoRef = useRef<HTMLVideoElement>(null);
	const [time, setTime] = useState(0);
	const [duration, setDuration] = useState(0);
	const [aspect, setAspect] = useState(DEFAULT_ASPECT);

	const pick = (event: MouseEvent<HTMLVideoElement>) => {
		const element = event.currentTarget;
		const rect = element.getBoundingClientRect();
		const ratio = pointToRatio(
			{ x: event.clientX - rect.left, y: event.clientY - rect.top },
			{ width: rect.width, height: rect.height },
			{ width: element.videoWidth, height: element.videoHeight },
		);
		if (ratio) onChange({ t: element.currentTime, ...ratio });
	};

	const seek = (seconds: number) => {
		(videoRef.current as HTMLVideoElement).currentTime = seconds;
		setTime(seconds);
	};

	const showMarker = value && Math.abs(value.t - time) <= MARKER_WINDOW_SEC;

	return (
		<div className="subject-picker">
			<p className="muted">{SUBJECT_PICKER_NOTICE}</p>
			<div
				style={{
					position: "relative",
					width: "100%",
					aspectRatio: aspect,
					background: "#000",
				}}
			>
				<video
					ref={videoRef}
					src={videoFileUrl(videoId)}
					preload="metadata"
					muted
					playsInline
					aria-label="対象者を指定する動画。顔の位置をクリックします。"
					style={{
						display: "block",
						width: "100%",
						height: "100%",
						objectFit: "contain",
						cursor: "crosshair",
					}}
					onLoadedMetadata={(event) => {
						const { videoWidth, videoHeight } = event.currentTarget;
						setDuration(event.currentTarget.duration);
						if (videoWidth > 0 && videoHeight > 0) {
							setAspect(`${videoWidth} / ${videoHeight}`);
						}
					}}
					onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
					onClick={pick}
				/>
				{showMarker && (
					<span
						role="img"
						aria-label="指定した顔の位置"
						data-testid="subject-marker"
						style={{
							position: "absolute",
							left: `${value.x * 100}%`,
							top: `${value.y * 100}%`,
							width: 24,
							height: 24,
							transform: "translate(-50%, -50%)",
							border: "3px solid #ff3b30",
							borderRadius: "50%",
							boxShadow: "0 0 0 2px #fff",
							pointerEvents: "none",
						}}
					/>
				)}
			</div>
			<label htmlFor={`subject-time-${videoId}`}>
				指定する時刻（{time.toFixed(1)} 秒）
			</label>
			<input
				id={`subject-time-${videoId}`}
				type="range"
				min={0}
				max={duration}
				step={0.1}
				value={time}
				disabled={duration <= 0}
				onChange={(event) => seek(Number(event.target.value))}
			/>
			{value ? (
				<p className="job-status">
					指定済み: {value.t.toFixed(1)} 秒の位置
					<button
						type="button"
						className="auth-open-button"
						onClick={() => onChange(null)}
					>
						指定を取り消す
					</button>
				</p>
			) : (
				<p className="muted">指定していません（任意）。</p>
			)}
		</div>
	);
}
