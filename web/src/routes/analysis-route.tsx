import { createRoute } from "@tanstack/react-router";
import { RequireAuth } from "../components/require-auth";
import { AnalysisLayout } from "../views/analysis-layout";
import { FacePartsView } from "../views/faceparts-view";
import { ResultsView } from "../views/results-view";
import { SpeechView } from "../views/speech-view";
import { rootRoute } from "./root-route";

function AnalysisPage() {
	const { jobId } = analysisRoute.useParams();
	return (
		<RequireAuth>
			<AnalysisLayout jobId={jobId} />
		</RequireAuth>
	);
}

function ResultsPage() {
	return <ResultsView jobId={analysisRoute.useParams().jobId} />;
}

function SpeechPage() {
	return <SpeechView jobId={analysisRoute.useParams().jobId} />;
}

function FacePartsPage() {
	return <FacePartsView jobId={analysisRoute.useParams().jobId} />;
}

export const analysisRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/analyses/$jobId",
	component: AnalysisPage,
});

export const analysisResultsRoute = createRoute({
	getParentRoute: () => analysisRoute,
	path: "/",
	component: ResultsPage,
});

export const analysisSpeechRoute = createRoute({
	getParentRoute: () => analysisRoute,
	path: "speech",
	component: SpeechPage,
});

export const analysisFacePartsRoute = createRoute({
	getParentRoute: () => analysisRoute,
	path: "faceparts",
	component: FacePartsPage,
});
