import { useState } from "react";
import { copyText } from "./copy-text";

type CopyState = "idle" | "done" | "failed";

/** 文字をコピーするボタン。結果を文字で知らせる。 */
export function CopyButton({ text, label }: { text: string; label: string }) {
	const [state, setState] = useState<CopyState>("idle");
	const onClick = async () => {
		setState((await copyText(text)) ? "done" : "failed");
	};
	return (
		<span className="inline-flex flex-wrap items-center gap-2">
			<button
				type="button"
				onClick={onClick}
				className="cursor-pointer rounded-control border border-border-strong bg-surface px-3 py-1 text-sm text-ink hover:bg-page"
			>
				{label}
			</button>
			<span role="status" className="text-xs text-muted-strong">
				{state === "done" ? "コピーしました" : null}
				{state === "failed" ? "コピーできませんでした" : null}
			</span>
		</span>
	);
}
