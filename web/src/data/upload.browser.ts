// 進捗付きの送信（XMLHttpRequest）。試験できる判断は videos.ts に置く。
export type UploadRequest = {
	url: string;
	file: Blob;
	headers: Record<string, string>;
	onProgress?: (ratio: number) => void;
	signal?: AbortSignal;
};
export type UploadResponse = { status: number; body: unknown };

export function sendUpload(request: UploadRequest): Promise<UploadResponse> {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		if (request.signal?.aborted) {
			reject(new DOMException("Aborted", "AbortError"));
			return;
		}
		request.signal?.addEventListener("abort", () => xhr.abort(), {
			once: true,
		});
		xhr.open("POST", request.url);
		xhr.withCredentials = true;
		for (const [name, value] of Object.entries(request.headers)) {
			xhr.setRequestHeader(name, value);
		}
		xhr.upload.onprogress = (event) => {
			if (event.lengthComputable && event.total > 0) {
				request.onProgress?.(event.loaded / event.total);
			}
		};
		xhr.onerror = () => reject(new TypeError("Network request failed"));
		xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
		xhr.onload = () => {
			let body: unknown = null;
			try {
				body = JSON.parse(xhr.responseText);
			} catch {
				// JSON でない応答は null のまま返す。
			}
			resolve({ status: xhr.status, body });
		};
		xhr.send(request.file);
	});
}
