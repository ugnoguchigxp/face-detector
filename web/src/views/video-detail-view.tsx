import { Link } from "@tanstack/react-router";
import { ApiStatusError, useVideoQuery, videoFileUrl } from "../data";
import { AnalysisPanel } from "../domains/analysis/analysis-panel";
import { ConsentPanel } from "../domains/consent/consent-panel";
import { DeleteVideoButton } from "../domains/videos/delete-video-button";

// 合成だけの view（F0）。中身は各パネル（U1〜U3）が持つ。
export function VideoDetailView({
	videoId,
	onDeleted,
}: {
	videoId: string;
	onDeleted: () => void;
}) {
	const videoQuery = useVideoQuery(videoId);

	if (videoQuery.isPending) {
		return (
			<main className="center-shell">
				<div className="muted">読み込み中…</div>
			</main>
		);
	}

	if (videoQuery.error) {
		const notFound =
			videoQuery.error instanceof ApiStatusError &&
			videoQuery.error.status === 404;
		return (
			<main className="center-shell">
				<section className="signed-in-panel">
					<h1>
						{notFound ? "動画が見つかりません" : "動画を読み込めませんでした"}
					</h1>
					<Link to="/videos" className="auth-open-button">
						動画の一覧へ
					</Link>
				</section>
			</main>
		);
	}

	const { video } = videoQuery.data;
	return (
		<main className="detail-shell">
			<header className="detail-header">
				<div>
					<Link to="/videos" className="muted">
						← 動画の一覧
					</Link>
					<h1>{video.originalName}</h1>
				</div>
				<DeleteVideoButton videoId={video.id} onDeleted={onDeleted} />
			</header>
			<div className="detail-grid">
				{/* biome-ignore lint/a11y/useMediaCaption: 利用者が持ち込む動画で、字幕は無い。 */}
				<video
					className="detail-video"
					src={videoFileUrl(video.id)}
					controls
					preload="metadata"
				/>
				<div className="detail-panels">
					<ConsentPanel videoId={video.id} />
					<AnalysisPanel videoId={video.id} />
				</div>
			</div>
		</main>
	);
}
