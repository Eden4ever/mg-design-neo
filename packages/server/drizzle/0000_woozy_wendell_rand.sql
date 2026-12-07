CREATE TABLE "shell_audits" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"operator" text NOT NULL,
	"operator_name" text DEFAULT '' NOT NULL,
	"action" text NOT NULL,
	"target" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shell_dict_items" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"dict_code" text NOT NULL,
	"label" text NOT NULL,
	"value" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"tag_color" text DEFAULT 'default' NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"remark" text DEFAULT '' NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shell_dict_types" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"remark" text DEFAULT '' NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shell_ephemeral_states" (
	"kind" text NOT NULL,
	"state" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"expires_at" bigint NOT NULL,
	CONSTRAINT "shell_ephemeral_states_kind_state_pk" PRIMARY KEY("kind","state")
);
--> statement-breakpoint
CREATE TABLE "shell_jti_records" (
	"kind" text NOT NULL,
	"jti" text NOT NULL,
	"expires_at" bigint NOT NULL,
	CONSTRAINT "shell_jti_records_kind_jti_pk" PRIMARY KEY("kind","jti")
);
--> statement-breakpoint
CREATE TABLE "shell_roles" (
	"tenant_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"built_in" boolean DEFAULT false NOT NULL,
	"permission_codes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "shell_roles_tenant_id_code_pk" PRIMARY KEY("tenant_id","code")
);
--> statement-breakpoint
CREATE TABLE "shell_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"embedded" boolean DEFAULT false NOT NULL,
	"metaos_sid" text,
	"delegation_grant" text,
	"user_access_token" text,
	"user_access_token_expires_at" bigint,
	"refresh_token" text,
	"id_token" text,
	"host_session" jsonb,
	"session_policy" jsonb,
	"last_rechecked_at" bigint,
	"created_at" bigint NOT NULL,
	"revoked_at" bigint
);
--> statement-breakpoint
CREATE TABLE "shell_users" (
	"id" text PRIMARY KEY NOT NULL,
	"issuer" text NOT NULL,
	"tenant_id" text NOT NULL,
	"subject_id" text NOT NULL,
	"business_user_id" text NOT NULL,
	"username" text NOT NULL,
	"display_name" text NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"tenant_admin" boolean DEFAULT false NOT NULL,
	"role_codes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX "shell_audits_tenant_at_idx" ON "shell_audits" USING btree ("tenant_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "shell_dict_items_tenant_dict_val_uidx" ON "shell_dict_items" USING btree ("tenant_id","dict_code","value");--> statement-breakpoint
CREATE INDEX "shell_dict_items_tenant_dict_idx" ON "shell_dict_items" USING btree ("tenant_id","dict_code");--> statement-breakpoint
CREATE UNIQUE INDEX "shell_dict_types_tenant_code_uidx" ON "shell_dict_types" USING btree ("tenant_id","code");--> statement-breakpoint
CREATE INDEX "shell_dict_types_tenant_idx" ON "shell_dict_types" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "shell_ephemeral_states_exp_idx" ON "shell_ephemeral_states" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "shell_jti_records_exp_idx" ON "shell_jti_records" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "shell_roles_tenant_idx" ON "shell_roles" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "shell_sessions_user_idx" ON "shell_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "shell_sessions_metaos_sid_idx" ON "shell_sessions" USING btree ("metaos_sid");--> statement-breakpoint
CREATE UNIQUE INDEX "shell_users_identity_uidx" ON "shell_users" USING btree ("issuer","tenant_id","subject_id");--> statement-breakpoint
CREATE INDEX "shell_users_tenant_idx" ON "shell_users" USING btree ("tenant_id");