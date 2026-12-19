import { createRouter } from "@tanstack/react-router";
import {
	analysisFacePartsRoute,
	analysisResultsRoute,
	analysisRoute,
	analysisSpeechRoute,
} from "./routes/analysis-route";
import { homeRoute } from "./routes/home-route";
import { loginRoute } from "./routes/login-route";
import { protectedRoute } from "./routes/protected-route";
import { rootRoute } from "./routes/root-route";
import { showcaseRoute } from "./routes/showcase-route";
import { videoDetailRoute, videosRoute } from "./routes/videos-route";

const routeTree = rootRoute.addChildren([
	homeRoute,
	showcaseRoute,
	loginRoute,
	protectedRoute,
	videosRoute,
	videoDetailRoute,
	analysisRoute.addChildren([
		analysisResultsRoute,
		analysisSpeechRoute,
		analysisFacePartsRoute,
	]),
]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
	interface Register {
		router: typeof router;
	}
}
