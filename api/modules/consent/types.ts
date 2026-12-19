// FROZEN (F0): 変更禁止。契約 §8。
import type {
	Consent,
	ConsentGrantInput,
	ConsentPolicy,
} from "../../../shared/schemas/consent.schema";

export interface ConsentService {
	policy(): ConsentPolicy;
	/** 動画が存在しない・他人のものなら HttpError(404)。同意が無ければ null。 */
	get(ownerId: string, videoId: string): Promise<Consent | null>;
	grant(
		ownerId: string,
		videoId: string,
		input: ConsentGrantInput,
	): Promise<Consent>;
	attachEvidence(
		ownerId: string,
		videoId: string,
		file: { mediaType: string; stream: ReadableStream<Uint8Array> },
	): Promise<Consent>;
}
