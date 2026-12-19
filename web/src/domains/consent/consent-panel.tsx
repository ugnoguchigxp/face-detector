import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useVideoQuery } from "../../data";
import { ConsentForm } from "./consent-form";
import { ConsentSummary } from "./consent-summary";
import { consentErrorMessage } from "./consent-text";

/** 動画の同意。未同意なら入力フォーム、同意済みなら要約を出す。 */
export function ConsentPanel({ videoId }: { videoId: string }) {
	const videoQuery = useVideoQuery(videoId);
	const navigate = useNavigate();
	const [withdrawn, setWithdrawn] = useState(false);

	const body = () => {
		if (withdrawn) {
			return <p role="status">同意を撤回しました。動画の一覧へ移動します。</p>;
		}
		if (videoQuery.isPending) return <p className="muted">読み込み中…</p>;
		if (videoQuery.error) {
			return (
				<p role="alert" className="status error">
					{consentErrorMessage(videoQuery.error)}
				</p>
			);
		}
		const { consent } = videoQuery.data;
		return consent ? (
			<ConsentSummary
				videoId={videoId}
				consent={consent}
				onWithdrawn={() => {
					setWithdrawn(true);
					void navigate({ to: "/videos" });
				}}
			/>
		) : (
			<ConsentForm videoId={videoId} />
		);
	};

	return (
		<section aria-label="同意" data-video-id={videoId}>
			<h2>同意</h2>
			{body()}
		</section>
	);
}
