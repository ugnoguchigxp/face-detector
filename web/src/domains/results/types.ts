import type { Scope } from "@shared/schemas/consent.schema";
import type { StageResult } from "@shared/schemas/stage-result.schema";
import type { MediaClock } from "../../components/analysis";

/** 図と帯が使う時計の部分。動画と全ての図で共有する。 */
export type SectionClock = Pick<MediaClock, "time" | "duration" | "seek">;

/** 各セクションの共通の props。 */
export type SectionProps = {
	jobId: string;
	results: StageResult[];
	/** ジョブの同意項目。 */
	scopes: readonly Scope[];
	clock: SectionClock;
};
