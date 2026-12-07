CREATE TABLE "shell_tenant_menus" (
	"tenant_id" text NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"permission" text NOT NULL,
	"parent_key" text,
	"icon" text DEFAULT '' NOT NULL,
	"path" text DEFAULT '' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"visible" boolean DEFAULT true NOT NULL,
	"built_in" boolean DEFAULT false NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "shell_tenant_menus_tenant_id_key_pk" PRIMARY KEY("tenant_id","key")
);
--> statement-breakpoint
CREATE TABLE "shell_tenant_settings" (
	"tenant_id" text PRIMARY KEY NOT NULL,
	"system_name" text NOT NULL,
	"system_subtitle" text DEFAULT '' NOT NULL,
	"logo_type" text DEFAULT 'text' NOT NULL,
	"logo_value" text DEFAULT '' NOT NULL,
	"copyright" text DEFAULT '' NOT NULL,
	"watermark_enabled" boolean DEFAULT false NOT NULL,
	"announcement" text DEFAULT '' NOT NULL,
	"announcement_type" text DEFAULT 'info' NOT NULL,
	"default_primary_color" text DEFAULT '#0052d9' NOT NULL,
	"default_theme_mode" text DEFAULT 'light' NOT NULL,
	"default_nav_mode" text DEFAULT 'top' NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX "shell_tenant_menus_tenant_idx" ON "shell_tenant_menus" USING btree ("tenant_id");