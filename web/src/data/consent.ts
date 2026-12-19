import {
	type Consent,
	type ConsentGrantInput,
	type ConsentPolicy,
	consentPolicySchema,
	consentResponseSchema,
} from "@shared/schemas/consent.schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiPath, getJson, postBytes, postEmpty, postJson } from "./http";
import { forgetVideo, videoKeys } from "./videos";

export function useConsentPolicyQuery() {
	return useQuery<ConsentPolicy, Error>({
		queryKey: ["consent-policy"],
		queryFn: ({ signal }) =>
			getJson(apiPath("consent-policy"), consentPolicySchema, signal),
		staleTime: Number.POSITIVE_INFINITY,
	});
}

export function useGrantConsentMutation(videoId: string) {
	const queryClient = useQueryClient();
	return useMutation<Consent, Error, ConsentGrantInput>({
		mutationFn: async (input) =>
			(
				await postJson(
					apiPath("videos", videoId, "consent"),
					input,
					consentResponseSchema,
				)
			).consent,
		onSuccess: () =>
			queryClient.invalidateQueries({ queryKey: videoKeys.detail(videoId) }),
	});
}

/** 同意の証拠（PDF・JPEG・PNG）を送る。 */
export function useUploadEvidenceMutation(videoId: string) {
	const queryClient = useQueryClient();
	return useMutation<Consent, Error, File>({
		mutationFn: async (file) =>
			(
				await postBytes(
					apiPath("videos", videoId, "consent", "evidence"),
					file,
					{ "Content-Type": file.type || "application/octet-stream" },
					consentResponseSchema,
				)
			).consent,
		onSuccess: () =>
			queryClient.invalidateQueries({ queryKey: videoKeys.detail(videoId) }),
	});
}

/** 同意の撤回。動画・同意の記録・解析結果がすべて消える。 */
export function useWithdrawConsentMutation(videoId: string) {
	const queryClient = useQueryClient();
	return useMutation<void, Error, void>({
		mutationFn: () =>
			postEmpty(apiPath("videos", videoId, "consent", "withdraw")),
		onSuccess: () => forgetVideo(queryClient, videoId),
	});
}
