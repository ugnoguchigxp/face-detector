import { createRoute, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { RequireAuth } from "../components/require-auth";
import { VideoDetailView } from "../views/video-detail-view";
import { rootRoute } from "./root-route";

const VideosView = lazy(async () => {
	const module = await import("../views/videos-view");
	return { default: module.VideosView };
});

function VideosPage() {
	return (
		<RequireAuth>
			<Suspense
				fallback={<main aria-busy="true">動画の一覧を読み込み中…</main>}
			>
				<VideosView />
			</Suspense>
		</RequireAuth>
	);
}

function VideoDetailPage() {
	const { videoId } = videoDetailRoute.useParams();
	const navigate = useNavigate();
	return (
		<RequireAuth>
			<VideoDetailView
				videoId={videoId}
				onDeleted={() => void navigate({ to: "/videos" })}
			/>
		</RequireAuth>
	);
}

export const videosRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/videos",
	component: VideosPage,
});

export const videoDetailRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/videos/$videoId",
	component: VideoDetailPage,
});
