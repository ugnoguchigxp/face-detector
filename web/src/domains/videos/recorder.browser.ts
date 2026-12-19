// カメラ・マイクの取得と MediaRecorder の操作だけ（判断は record-state.ts）。
import { pickRecordFormat, type RecordFormat } from "./record-state";

export type ActiveRecorder = {
	start(): void;
	/** 録画を止めて、できた動画を返す。 */
	stop(): Promise<Blob>;
};

export type RecorderDevice = {
	isSupported(): boolean;
	pickFormat(): RecordFormat | null;
	open(): Promise<MediaStream>;
	createRecorder(stream: MediaStream, format: RecordFormat): ActiveRecorder;
};

export const browserRecorder: RecorderDevice = {
	isSupported() {
		return (
			typeof MediaRecorder !== "undefined" &&
			typeof navigator !== "undefined" &&
			Boolean(navigator.mediaDevices?.getUserMedia)
		);
	},
	pickFormat() {
		return pickRecordFormat((type) => MediaRecorder.isTypeSupported(type));
	},
	open() {
		return navigator.mediaDevices.getUserMedia({
			video: {
				width: { ideal: 1280 },
				height: { ideal: 720 },
				frameRate: { ideal: 30 },
			},
			audio: true,
		});
	},
	createRecorder(stream, format) {
		const recorder = new MediaRecorder(stream, { mimeType: format.mimeType });
		const chunks: Blob[] = [];
		recorder.ondataavailable = (event) => {
			if (event.data.size > 0) chunks.push(event.data);
		};
		return {
			start: () => recorder.start(1000),
			stop: () =>
				new Promise<Blob>((resolve, reject) => {
					recorder.onerror = () => reject(new Error("recorder_error"));
					recorder.onstop = () =>
						resolve(new Blob(chunks, { type: format.contentType }));
					if (recorder.state === "inactive") recorder.onstop(new Event("stop"));
					else recorder.stop();
				}),
		};
	},
};
