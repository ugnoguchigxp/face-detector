import { useVideosQuery } from "../data";
import { RecordPanel } from "../domains/videos/record-panel";
import { UploadPanel } from "../domains/videos/upload-panel";
import { describeApiError } from "../domains/videos/upload-rules";
import { VideoList } from "../domains/videos/video-list";

export function VideosView() {
	const videos = useVideosQuery();
	return (
		<main className="detail-shell">
			<h1>動画</h1>
			<div className="detail-grid">
				<UploadPanel />
				<RecordPanel />
			</div>
			<section aria-labelledby="video-list-heading">
				<h2 id="video-list-heading">登録した動画</h2>
				{videos.isPending && <p className="muted">読み込み中…</p>}
				{videos.error && (
					<p role="alert" className="status error">
						動画の一覧を読み込めませんでした。{describeApiError(videos.error)}
					</p>
				)}
				{videos.data && <VideoList videos={videos.data} />}
			</section>
		</main>
	);
}
