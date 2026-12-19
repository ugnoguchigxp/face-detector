import type { JobDetail } from "../../../shared/schemas/job.schema";

export type JobListener = (job: JobDetail) => void;

/** プロセス内の購読者の表（jobId → listener）。プロセスをまたいだ配信はしない。 */
export function createJobHub() {
	const listeners = new Map<string, Set<JobListener>>();
	return {
		subscribe(jobId: string, listener: JobListener): () => void {
			const set = listeners.get(jobId) ?? new Set<JobListener>();
			set.add(listener);
			listeners.set(jobId, set);
			return () => {
				const current = listeners.get(jobId);
				if (!current) return;
				current.delete(listener);
				if (current.size === 0) listeners.delete(jobId);
			};
		},
		has(jobId: string): boolean {
			return listeners.has(jobId);
		},
		publish(jobId: string, job: JobDetail): void {
			for (const listener of [...(listeners.get(jobId) ?? [])]) {
				try {
					listener(job);
				} catch {
					// 1人の購読者の失敗で、他の購読者への通知を止めない。
				}
			}
		},
		size(): number {
			return listeners.size;
		},
	};
}
