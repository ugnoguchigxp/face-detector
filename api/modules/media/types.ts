// FROZEN (F0): 変更禁止。契約 §8。
import type { Video } from "../../../shared/schemas/video.schema";
import type { FileSlice } from "../../lib/files";

export type EraseReason = "user_delete" | "consent_withdrawn";

export interface MediaService {
	list(ownerId: string): Promise<Video[]>;
	get(ownerId: string, videoId: string): Promise<Video>;
	create(
		ownerId: string,
		upload: {
			filename: string;
			mediaType: string;
			stream: ReadableStream<Uint8Array>;
		},
	): Promise<Video>;
	openFile(
		ownerId: string,
		videoId: string,
		range?: string,
	): Promise<{ slice: FileSlice; partial: boolean }>;
	erase(ownerId: string, videoId: string, reason: EraseReason): Promise<void>;
}
