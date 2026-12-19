// FROZEN (F0): 変更禁止。契約 §8。
import type {
	ClaimedJob,
	CreateJobInput,
	Job,
	JobDetail,
} from "../../../shared/schemas/job.schema";
import type { StageResult } from "../../../shared/schemas/stage-result.schema";
import type { StageName } from "../../../shared/schemas/stages";
import type { FileSlice } from "../../lib/files";

/** 消去のために A1（media）が使う部分。 */
export interface JobCanceller {
	cancelAllForVideo(videoId: string): Promise<void>;
	hasRunningForVideo(videoId: string): Promise<boolean>;
}

export interface AnalysisService extends JobCanceller {
	create(
		ownerId: string,
		videoId: string,
		input: CreateJobInput,
	): Promise<JobDetail>;
	listForVideo(ownerId: string, videoId: string): Promise<Job[]>;
	get(ownerId: string, jobId: string): Promise<JobDetail>;
	cancel(ownerId: string, jobId: string): Promise<JobDetail>;
	results(ownerId: string, jobId: string): Promise<StageResult[]>;
	openArtifact(
		ownerId: string,
		jobId: string,
		stage: StageName,
		relativePath: string,
		range?: string,
	): Promise<{ slice: FileSlice; partial: boolean }>;
	/** 登録直後に現在の状態を1回渡し、以後は変化のたびに渡す。戻り値は購読解除。 */
	subscribe(
		ownerId: string,
		jobId: string,
		listener: (job: JobDetail) => void,
	): Promise<() => void>;

	// ランナー向け
	claim(workerId: string): Promise<ClaimedJob | null>;
	heartbeat(
		jobId: string,
		workerId: string,
		input: { stage?: StageName; progress?: number; note?: string },
	): Promise<{ cancelRequested: boolean }>;
	submitStageResult(
		jobId: string,
		workerId: string,
		stage: StageName,
		result: StageResult,
	): Promise<void>;
	complete(
		jobId: string,
		workerId: string,
		input: { status: "succeeded" | "failed" | "canceled"; error?: string },
	): Promise<void>;
}
