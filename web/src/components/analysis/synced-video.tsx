import { useCallback, useRef } from "react";
import type { SyncedVideoProps } from "./types";

/** 動画。`clock` に結び付き、再生位置が図の縦線と連動する。 */
export function SyncedVideo({ src, clock, className }: SyncedVideoProps) {
	// clock の関数が毎回違っても、`ref` が付け外しされないようにする。
	const clockRef = useRef(clock);
	clockRef.current = clock;
	const bindVideo = useCallback((element: HTMLVideoElement | null) => {
		clockRef.current.bind(element);
	}, []);
	return (
		// biome-ignore lint/a11y/useMediaCaption: 利用者が持ち込む動画で、字幕は無い。
		<video ref={bindVideo} src={src} className={className} controls />
	);
}
