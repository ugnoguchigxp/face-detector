CREATE TABLE `analysis_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`video_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`consent_id` text NOT NULL,
	`scopes` text NOT NULL,
	`language` text NOT NULL,
	`status` text NOT NULL,
	`error` text,
	`worker_id` text,
	`lease_expires_at` integer,
	`cancel_requested` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `analysis_jobs_video_id_idx` ON `analysis_jobs` (`video_id`);--> statement-breakpoint
CREATE INDEX `analysis_jobs_status_idx` ON `analysis_jobs` (`status`);--> statement-breakpoint
CREATE TABLE `artifacts` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`stage` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`path` text NOT NULL,
	`media_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`description` text NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `analysis_jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `artifacts_job_stage_idx` ON `artifacts` (`job_id`,`stage`);--> statement-breakpoint
CREATE TABLE `consents` (
	`id` text PRIMARY KEY NOT NULL,
	`video_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`policy_version` text NOT NULL,
	`scopes` text NOT NULL,
	`method` text NOT NULL,
	`subject_name` text,
	`subject_hint` text,
	`evidence_ext` text,
	`granted_at` integer NOT NULL,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `consents_video_id_unique` ON `consents` (`video_id`);--> statement-breakpoint
CREATE TABLE `erasure_log` (
	`id` text PRIMARY KEY NOT NULL,
	`video_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`reason` text NOT NULL,
	`policy_version` text,
	`scopes` text,
	`granted_at` integer,
	`erased_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `job_stages` (
	`job_id` text NOT NULL,
	`stage` text NOT NULL,
	`position` integer NOT NULL,
	`status` text NOT NULL,
	`progress` real DEFAULT 0 NOT NULL,
	`note` text,
	`result` text,
	`started_at` integer,
	`finished_at` integer,
	PRIMARY KEY(`job_id`, `stage`),
	FOREIGN KEY (`job_id`) REFERENCES `analysis_jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `videos` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`original_name` text NOT NULL,
	`ext` text NOT NULL,
	`media_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`duration_sec` real NOT NULL,
	`fps` real NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`has_audio` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `videos_owner_id_idx` ON `videos` (`owner_id`);