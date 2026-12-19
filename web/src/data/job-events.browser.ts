// 解析ジョブの状態の通知（EventSource）。受け取った文字列の解釈は jobs.ts に置く。
export function openJobEvents(
	url: string,
	onData: (raw: string) => void,
): () => void {
	const source = new EventSource(url, { withCredentials: true });
	source.addEventListener("job", (event) => {
		onData((event as MessageEvent<string>).data);
	});
	return () => source.close();
}
