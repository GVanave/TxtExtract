CREATE TABLE "budget_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"month" char(7) NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"position" smallint NOT NULL,
	CONSTRAINT "budget_lines_kind" CHECK ("budget_lines"."kind" IN ('income','fixed')),
	CONSTRAINT "budget_lines_amount" CHECK ("budget_lines"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "month_plans" (
	"user_id" uuid NOT NULL,
	"month" char(7) NOT NULL,
	"saving_goal_cents" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "month_plans_user_id_month_pk" PRIMARY KEY("user_id","month"),
	CONSTRAINT "month_plans_saving" CHECK ("month_plans"."saving_goal_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "budget_lines" ADD CONSTRAINT "budget_lines_user_id_month_month_plans_user_id_month_fk" FOREIGN KEY ("user_id","month") REFERENCES "public"."month_plans"("user_id","month") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "month_plans" ADD CONSTRAINT "month_plans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "budget_lines_plan" ON "budget_lines" USING btree ("user_id","month");