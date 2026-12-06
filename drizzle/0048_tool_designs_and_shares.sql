CREATE TABLE "tool_designs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"tool" text NOT NULL,
	"name" text NOT NULL,
	"settings" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_designs_tool_valid" CHECK ("tool_designs"."tool" in ('backgrounds', 'effects', 'mockups', 'motion')),
	CONSTRAINT "tool_designs_user_not_blank" CHECK (length(trim("tool_designs"."user_id")) > 0),
	CONSTRAINT "tool_designs_name_valid" CHECK (char_length("tool_designs"."name") between 1 and 60 and "tool_designs"."name" = btrim("tool_designs"."name")),
	CONSTRAINT "tool_designs_settings_object" CHECK (jsonb_typeof("tool_designs"."settings") = 'object')
);
--> statement-breakpoint
CREATE TABLE "tool_shares" (
	"id" text PRIMARY KEY NOT NULL,
	"tool" text NOT NULL,
	"settings" jsonb,
	"title" text,
	"preview_key" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"taken_down_at" timestamp with time zone,
	CONSTRAINT "tool_shares_id_valid" CHECK ("tool_shares"."id" ~ '^[a-z2-7]{16}$'),
	CONSTRAINT "tool_shares_tool_valid" CHECK ("tool_shares"."tool" in ('backgrounds', 'effects', 'mockups', 'motion')),
	CONSTRAINT "tool_shares_live_or_tombstone" CHECK (("tool_shares"."taken_down_at" is null and "tool_shares"."settings" is not null and "tool_shares"."title" is not null and "tool_shares"."preview_key" is not null) or ("tool_shares"."taken_down_at" is not null and "tool_shares"."settings" is null and "tool_shares"."title" is null and "tool_shares"."preview_key" is null)),
	CONSTRAINT "tool_shares_title_valid" CHECK ("tool_shares"."title" is null or char_length("tool_shares"."title") between 1 and 300)
);
--> statement-breakpoint
CREATE INDEX "tool_designs_user_tool_created_idx" ON "tool_designs" USING btree ("user_id","tool","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "tool_shares_created_by_idx" ON "tool_shares" USING btree ("created_by","created_at" DESC NULLS LAST);