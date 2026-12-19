import type { StageName } from "@shared/schemas/stages";
import { useQuery } from "@tanstack/react-query";
import type { ZodType } from "zod";
import { apiPath, getJson, getText } from "./http";

/** 成果物の URL。path は結果の `artifacts[].path`（段階のディレクトリからの相対パス）。 */
export function artifactUrl(
	jobId: string,
	stage: StageName,
	path: string,
): string {
	return apiPath("analyses", jobId, "artifacts", stage, ...path.split("/"));
}

type ArtifactOptions = { enabled?: boolean };

/** JSON の成果物を取得して schema で検証する。path が無ければ取得しない。 */
export function useArtifactJson<T>(
	jobId: string,
	stage: StageName,
	path: string | null | undefined,
	schema: ZodType<T>,
	options: ArtifactOptions = {},
) {
	return useQuery<T, Error>({
		queryKey: ["artifacts", jobId, stage, path ?? null, "json"],
		queryFn: ({ signal }) =>
			getJson(artifactUrl(jobId, stage, path as string), schema, signal),
		enabled: Boolean(path) && (options.enabled ?? true),
		staleTime: Number.POSITIVE_INFINITY,
	});
}

/** 文字の成果物（Markdown など）を取得する。path が無ければ取得しない。 */
export function useArtifactText(
	jobId: string,
	stage: StageName,
	path: string | null | undefined,
	options: ArtifactOptions = {},
) {
	return useQuery<string, Error>({
		queryKey: ["artifacts", jobId, stage, path ?? null, "text"],
		queryFn: ({ signal }) =>
			getText(artifactUrl(jobId, stage, path as string), signal),
		enabled: Boolean(path) && (options.enabled ?? true),
		staleTime: Number.POSITIVE_INFINITY,
	});
}
