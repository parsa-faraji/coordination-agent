CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`timestamp` text NOT NULL,
	`event_type` text NOT NULL,
	`entity_type` text,
	`entity_id` text,
	`details` text NOT NULL,
	`llm_model` text,
	`llm_tokens_used` integer,
	`llm_latency_ms` integer,
	`caused_by` text,
	`source_message_id` text
);
--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`source_channel` text NOT NULL,
	`source_message_id` text NOT NULL,
	`source_thread_id` text,
	`timestamp` text NOT NULL,
	`ingested_at` text NOT NULL,
	`sender_email` text,
	`sender_name` text,
	`sender_person_id` text,
	`recipients` text,
	`subject` text,
	`body` text NOT NULL,
	`snippet` text,
	`is_read` integer DEFAULT false,
	`labels` text,
	`raw_payload` text,
	FOREIGN KEY (`sender_person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `messages_source_message_id_unique` ON `messages` (`source_message_id`);--> statement-breakpoint
CREATE TABLE `people` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text,
	`channel` text NOT NULL,
	`channel_identifier` text NOT NULL,
	`organization` text,
	`role` text,
	`first_seen` text NOT NULL,
	`last_seen` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`type` text NOT NULL,
	`priority` text DEFAULT 'P2_medium' NOT NULL,
	`title` text NOT NULL,
	`summary` text,
	`suggested_response` text,
	`source_message_id` text,
	`classification_reasoning` text,
	`classification_confidence` real,
	`classification_raw` text,
	`created_by` text DEFAULT 'system' NOT NULL,
	`person_ids` text,
	`topic_label` text,
	`commitments` text,
	`response_channel` text,
	`response_thread_id` text,
	`response_recipients` text,
	`due_date` text,
	`snoozed_until` text,
	`completed_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`source_message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE no action
);
