-- Everything up to 0011 for an empty database.
-- The first tables were once made with `drizzle-kit push`, so 0001 onwards only
-- alter tables that no file created. A database that has them skips this file.
DO $baseline$ BEGIN
IF to_regclass('public.tenants') IS NOT NULL THEN RETURN; END IF;

CREATE TYPE "public"."user_role" AS ENUM('owner', 'admin', 'dispatcher', 'driver');
CREATE TYPE "public"."fuel_type" AS ENUM('gasoline', 'diesel', 'electric', 'hybrid', 'cng');
CREATE TYPE "public"."vehicle_type" AS ENUM('car', 'van', 'truck', 'bike', 'motorcycle', 'cargo_bike');
CREATE TYPE "public"."driver_status" AS ENUM('available', 'on_route', 'on_break', 'offline');
CREATE TYPE "public"."order_priority" AS ENUM('low', 'normal', 'high', 'urgent');
CREATE TYPE "public"."order_status" AS ENUM('received', 'assigned', 'in_transit', 'delivered', 'failed', 'returned');
CREATE TYPE "public"."order_type" AS ENUM('delivery', 'pickup', 'pickup_and_delivery');
CREATE TYPE "public"."route_status" AS ENUM('draft', 'planned', 'in_progress', 'completed', 'cancelled');
CREATE TYPE "public"."notification_type" AS ENUM('delivery_completed', 'delivery_failed', 'route_started', 'route_completed', 'driver_offline', 'system', 'team_invite', 'order_received');
CREATE TYPE "public"."notification_channel" AS ENUM('sms', 'email');
CREATE TYPE "public"."notification_trigger" AS ENUM('order_assigned', 'driver_en_route', 'delivery_approaching', 'delivered', 'failed');
CREATE TYPE "public"."customer_notification_status" AS ENUM('queued', 'sent', 'delivered', 'failed');
CREATE TYPE "public"."webhook_delivery_status" AS ENUM('pending', 'success', 'failed');
CREATE TYPE "public"."subscription_plan" AS ENUM('free', 'standard', 'growth', 'scale', 'enterprise');
CREATE TYPE "public"."subscription_status" AS ENUM('trialing', 'active', 'past_due', 'canceled', 'unpaid');
CREATE TYPE "public"."invoice_status" AS ENUM('draft', 'open', 'paid', 'void', 'uncollectible');
CREATE TYPE "public"."integration_platform" AS ENUM('shopify', 'woocommerce', 'dutchie', 'ftd', 'teleflora', 'pioneerrx', 'square', 'toast', 'tookan', 'onfleet', 'optimoroute', 'speedyroute', 'getswift', 'circuit');
CREATE TYPE "public"."sync_status" AS ENUM('idle', 'syncing', 'error');
CREATE TYPE "public"."integration_sync_status" AS ENUM('pending', 'synced', 'failed', 'skipped');
CREATE TYPE "public"."failure_category" AS ENUM('not_home', 'wrong_address', 'access_denied', 'refused', 'damaged', 'business_closed', 'weather', 'vehicle_issue', 'other');
CREATE TYPE "public"."manifest_status" AS ENUM('draft', 'active', 'completed', 'voided');
CREATE TYPE "public"."kit_status" AS ENUM('loading', 'loaded', 'in_transit', 'reconciling', 'reconciled');
CREATE TYPE "public"."location_source" AS ENUM('driver_app', 'samsara', 'motive', 'geotab');
CREATE TYPE "public"."telematics_connection_status" AS ENUM('active', 'pending_reauth', 'error', 'disabled');
CREATE TYPE "public"."telematics_provider" AS ENUM('samsara', 'motive', 'geotab');
CREATE TYPE "public"."telematics_sync_domain" AS ENUM('vehicles', 'drivers', 'positions');
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(255) NOT NULL,
	"slug" varchar(255) NOT NULL,
	"timezone" varchar(100) DEFAULT 'America/Los_Angeles' NOT NULL,
	"currency" varchar(3) DEFAULT 'USD' NOT NULL,
	"units" varchar(10) DEFAULT 'imperial' NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"logo_url" text,
	"primary_color" varchar(7) DEFAULT '#5BA4F5',
	"onboarding_completed_at" timestamp with time zone,
	"onboarding_step" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"org_domain" varchar(255),
	"auto_join_enabled" boolean DEFAULT true NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"industry" varchar(50),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_slug_unique" UNIQUE("slug")
);

CREATE TABLE "refresh_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" varchar(255) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" varchar(255),
	"name" varchar(255) NOT NULL,
	"role" "user_role" DEFAULT 'driver' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"email_verification_token" varchar(255),
	"failed_login_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"google_id" varchar(255),
	"avatar_url" varchar(500),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_google_id_unique" UNIQUE("google_id")
);

CREATE TABLE "vehicles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"type" "vehicle_type" NOT NULL,
	"license_plate" varchar(20),
	"fuel_type" "fuel_type" DEFAULT 'gasoline' NOT NULL,
	"capacity_weight" numeric(10, 2),
	"capacity_volume" numeric(10, 2),
	"capacity_count" integer,
	"ev_range" numeric(10, 2),
	"external_id" varchar(255),
	"is_active" boolean DEFAULT true NOT NULL,
	"last_lat" numeric(10, 7),
	"last_lng" numeric(10, 7),
	"last_location_at" timestamp with time zone,
	"last_location_source" "location_source",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "drivers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid,
	"name" varchar(255) NOT NULL,
	"email" varchar(255),
	"phone" varchar(20),
	"license_number" varchar(50),
	"status" "driver_status" DEFAULT 'offline' NOT NULL,
	"current_vehicle_id" uuid,
	"external_id" varchar(255),
	"skill_tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"current_lat" numeric(10, 7),
	"current_lng" numeric(10, 7),
	"last_location_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"external_id" varchar(255),
	"status" "order_status" DEFAULT 'received' NOT NULL,
	"priority" "order_priority" DEFAULT 'normal' NOT NULL,
	"recipient_name" varchar(255) NOT NULL,
	"recipient_phone" varchar(20),
	"recipient_email" varchar(255),
	"pickup_address" jsonb,
	"delivery_address" jsonb NOT NULL,
	"delivery_lat" numeric(10, 7),
	"delivery_lng" numeric(10, 7),
	"package_count" integer DEFAULT 1 NOT NULL,
	"weight" numeric(10, 2),
	"volume" numeric(10, 2),
	"time_window_start" timestamp with time zone,
	"time_window_end" timestamp with time zone,
	"service_duration_minutes" integer,
	"order_type" "order_type" DEFAULT 'delivery' NOT NULL,
	"barcodes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"custom_fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notes" text,
	"requires_signature" boolean DEFAULT false NOT NULL,
	"requires_photo" boolean DEFAULT false NOT NULL,
	"failure_reason" text,
	"failure_category" "failure_category",
	"route_id" uuid,
	"stop_sequence" integer,
	"completed_at" timestamp with time zone,
	"sender_name" varchar(255),
	"sender_email" varchar(255),
	"sender_phone" varchar(20),
	"gift_message" text,
	"is_gift" boolean DEFAULT false NOT NULL,
	"is_controlled_substance" boolean DEFAULT false NOT NULL,
	"controlled_schedule" varchar(10),
	"is_cold_chain" boolean DEFAULT false NOT NULL,
	"cold_chain_confirmed" boolean DEFAULT false,
	"patient_dob" date,
	"patient_dob_verified" boolean DEFAULT false,
	"prescriber_name" varchar(255),
	"prescriber_npi" varchar(20),
	"hipaa_safe_notes" text,
	"substitution_allowed" boolean DEFAULT true NOT NULL,
	"substitution_notes" text,
	"temperature_zone" varchar(20),
	"crew_size" integer DEFAULT 1,
	"assembly_required" boolean DEFAULT false NOT NULL,
	"haul_away" boolean DEFAULT false NOT NULL,
	"cash_amount" numeric(10, 2),
	"cash_collected" numeric(10, 2),
	"payment_method" varchar(20),
	"payment_collected_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "routes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"status" "route_status" DEFAULT 'draft' NOT NULL,
	"driver_id" uuid,
	"vehicle_id" uuid,
	"depot_address" jsonb,
	"depot_lat" numeric(10, 7),
	"depot_lng" numeric(10, 7),
	"planned_start_at" timestamp with time zone,
	"planned_end_at" timestamp with time zone,
	"actual_start_at" timestamp with time zone,
	"actual_end_at" timestamp with time zone,
	"total_stops" integer DEFAULT 0 NOT NULL,
	"completed_stops" integer DEFAULT 0 NOT NULL,
	"total_distance" numeric(10, 2),
	"total_duration" integer,
	"optimization_notes" text,
	"waypoints" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"key_hash" varchar(255) NOT NULL,
	"key_prefix" varchar(10) NOT NULL,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_used_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"type" "notification_type" NOT NULL,
	"title" varchar(255) NOT NULL,
	"body" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "org_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"timezone" varchar(100) DEFAULT 'America/Los_Angeles' NOT NULL,
	"units" varchar(10) DEFAULT 'imperial' NOT NULL,
	"branding" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notification_prefs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_settings_tenant_id_unique" UNIQUE("tenant_id")
);

CREATE TABLE "activity_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid,
	"action" varchar(100) NOT NULL,
	"entity_type" varchar(50) NOT NULL,
	"entity_id" uuid,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "location_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"driver_id" uuid NOT NULL,
	"lat" numeric(10, 7) NOT NULL,
	"lng" numeric(10, 7) NOT NULL,
	"speed" numeric(6, 2),
	"heading" integer,
	"accuracy" numeric(8, 2),
	"source" "location_source" DEFAULT 'driver_app' NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "proof_of_delivery" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"route_id" uuid,
	"driver_id" uuid,
	"signature_url" text,
	"photo_urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"recipient_name_signed" varchar(255),
	"location_lat" numeric(10, 7),
	"location_lng" numeric(10, 7),
	"id_photo_url" text,
	"id_number" varchar(50),
	"id_dob" date,
	"id_expiration_date" date,
	"id_name_on_id" varchar(255),
	"id_verified_at" timestamp with time zone,
	"age_verified" boolean DEFAULT false NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proof_of_delivery_order_id_unique" UNIQUE("order_id")
);

CREATE TABLE "notification_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"trigger" "notification_trigger" NOT NULL,
	"channel" "notification_channel" NOT NULL,
	"subject" text,
	"body_template" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"recipient_type" varchar(20) DEFAULT 'recipient' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "customer_notifications_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"channel" varchar(10) NOT NULL,
	"trigger" varchar(50) NOT NULL,
	"recipient" varchar(255) NOT NULL,
	"subject" text,
	"body" text NOT NULL,
	"status" "customer_notification_status" DEFAULT 'queued' NOT NULL,
	"provider_id" varchar(255),
	"error_message" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "webhook_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"url" text NOT NULL,
	"events" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"secret" varchar(255) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"description" varchar(255),
	"failure_count" integer DEFAULT 0 NOT NULL,
	"last_success_at" timestamp with time zone,
	"last_failure_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "webhook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"event" varchar(100) NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "webhook_delivery_status" DEFAULT 'pending' NOT NULL,
	"http_status" integer,
	"response_body" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_retry_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"stripe_customer_id" varchar(255) NOT NULL,
	"stripe_subscription_id" varchar(255),
	"plan" "subscription_plan" DEFAULT 'free' NOT NULL,
	"status" "subscription_status" DEFAULT 'trialing' NOT NULL,
	"pay_as_you_go_enabled" boolean DEFAULT false NOT NULL,
	"current_period_start" timestamp with time zone,
	"current_period_end" timestamp with time zone,
	"trial_ends_at" timestamp with time zone,
	"canceled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_tenant_id_unique" UNIQUE("tenant_id")
);

CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"stripe_invoice_id" varchar(255) NOT NULL,
	"status" "invoice_status" DEFAULT 'draft' NOT NULL,
	"amount_due" integer DEFAULT 0 NOT NULL,
	"amount_paid" integer DEFAULT 0 NOT NULL,
	"currency" varchar(3) DEFAULT 'usd' NOT NULL,
	"invoice_url" text,
	"invoice_pdf" text,
	"period_start" timestamp with time zone,
	"period_end" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_stripe_invoice_id_unique" UNIQUE("stripe_invoice_id")
);

CREATE TABLE "usage_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"period" varchar(7) NOT NULL,
	"driver_count" integer DEFAULT 0 NOT NULL,
	"order_count" integer DEFAULT 0 NOT NULL,
	"route_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "metered_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"period" varchar(7) NOT NULL,
	"ai_optimizations" integer DEFAULT 0 NOT NULL,
	"ai_dispatches" integer DEFAULT 0 NOT NULL,
	"ai_chat_messages" integer DEFAULT 0 NOT NULL,
	"sms_sent" integer DEFAULT 0 NOT NULL,
	"emails_sent" integer DEFAULT 0 NOT NULL,
	"pod_storage_mb" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "integration_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"platform" "integration_platform" NOT NULL,
	"store_url" varchar(500) NOT NULL,
	"credentials" jsonb NOT NULL,
	"webhook_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"webhook_secret" varchar(64),
	"auto_import" boolean DEFAULT true NOT NULL,
	"sync_status" "sync_status" DEFAULT 'idle' NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_sync_error" varchar(1000),
	"order_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "integration_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"order_id" uuid,
	"external_order_id" varchar(255) NOT NULL,
	"platform" varchar(50) NOT NULL,
	"raw_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sync_status" "integration_sync_status" DEFAULT 'pending' NOT NULL,
	"sync_error" varchar(1000),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "password_reset_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" varchar(255) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "email_link_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" varchar(255) NOT NULL,
	"work_email" varchar(255) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "route_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"description" text,
	"depot_address" jsonb,
	"depot_lat" numeric(10, 7),
	"depot_lng" numeric(10, 7),
	"driver_id" uuid,
	"vehicle_id" uuid,
	"recurrence_rule" varchar(255) NOT NULL,
	"recurrence_timezone" varchar(100) DEFAULT 'UTC' NOT NULL,
	"order_template" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_generated_at" timestamp with time zone,
	"next_generate_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"route_id" uuid,
	"sender_id" uuid NOT NULL,
	"recipient_id" uuid,
	"body" text NOT NULL,
	"attachment_url" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "data_deletion_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"confirmation_token" varchar(255),
	"scheduled_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "data_export_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"status" varchar(20) DEFAULT 'queued' NOT NULL,
	"file_url" text,
	"expires_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "address_intelligence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"address_hash" varchar(64) NOT NULL,
	"address_normalized" jsonb NOT NULL,
	"delivery_lat" numeric(10, 7),
	"delivery_lng" numeric(10, 7),
	"avg_service_time_seconds" numeric(10, 2),
	"successful_deliveries" integer DEFAULT 0 NOT NULL,
	"failed_deliveries" integer DEFAULT 0 NOT NULL,
	"total_deliveries" integer DEFAULT 0 NOT NULL,
	"best_delivery_hours" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"access_instructions" jsonb,
	"parking_notes" jsonb,
	"customer_preferences" jsonb,
	"common_failure_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_delivery_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "delivery_metrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"route_id" uuid,
	"address_intelligence_id" uuid,
	"estimated_arrival_at" timestamp with time zone,
	"actual_arrival_at" timestamp with time zone,
	"service_time_seconds" integer,
	"eta_error_minutes" numeric(8, 2),
	"estimated_distance_km" numeric(10, 3),
	"actual_distance_km" numeric(10, 3),
	"delivery_status" varchar(20) NOT NULL,
	"failure_category" "failure_category",
	"completed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "migration_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"source_platform" varchar(50) NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"progress" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"error_log" jsonb DEFAULT '[]'::jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "integration_drivers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"migration_job_id" uuid NOT NULL,
	"driver_id" uuid,
	"external_driver_id" varchar(255) NOT NULL,
	"platform" varchar(50) NOT NULL,
	"raw_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sync_status" "integration_sync_status" DEFAULT 'pending' NOT NULL,
	"sync_error" varchar(1000),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "integration_vehicles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"migration_job_id" uuid NOT NULL,
	"vehicle_id" uuid,
	"external_vehicle_id" varchar(255) NOT NULL,
	"platform" varchar(50) NOT NULL,
	"raw_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sync_status" "integration_sync_status" DEFAULT 'pending' NOT NULL,
	"sync_error" varchar(1000),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "device_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"token" varchar(500) NOT NULL,
	"platform" varchar(10) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "device_tokens_token_unique" UNIQUE("token")
);

CREATE TABLE "delivery_manifests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"route_id" uuid,
	"driver_id" uuid,
	"vehicle_id" uuid,
	"manifest_number" varchar(50) NOT NULL,
	"status" "manifest_status" DEFAULT 'draft' NOT NULL,
	"license_number" varchar(100),
	"driver_license_number" varchar(50),
	"vehicle_license_plate" varchar(20),
	"departed_at" timestamp with time zone,
	"returned_at" timestamp with time zone,
	"total_items" integer DEFAULT 0,
	"total_value" numeric(10, 2),
	"total_weight" numeric(10, 2),
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pdf_url" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "driver_kits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"route_id" uuid,
	"driver_id" uuid,
	"manifest_id" uuid,
	"status" "kit_status" DEFAULT 'loading' NOT NULL,
	"loaded_at" timestamp with time zone,
	"reconciled_at" timestamp with time zone,
	"total_items_loaded" integer DEFAULT 0,
	"total_value_loaded" numeric(10, 2),
	"total_weight_loaded" numeric(10, 2),
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"returned_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reconciled_by" uuid,
	"discrepancies" jsonb DEFAULT '[]'::jsonb,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "driver_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"token" varchar(64) NOT NULL,
	"created_by" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"redeemed_at" timestamp with time zone,
	"redeemed_by_user_id" uuid,
	"redeemed_by_driver_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "driver_invites_token_unique" UNIQUE("token")
);

CREATE TABLE "location_conflicts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"driver_id" uuid,
	"vehicle_id" uuid,
	"source_a" "location_source" NOT NULL,
	"source_b" "location_source" NOT NULL,
	"distance_meters" numeric(10, 2) NOT NULL,
	"lat_a" numeric(10, 7) NOT NULL,
	"lng_a" numeric(10, 7) NOT NULL,
	"lat_b" numeric(10, 7) NOT NULL,
	"lng_b" numeric(10, 7) NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "telematics_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider" "telematics_provider" NOT NULL,
	"auth_material" jsonb NOT NULL,
	"refresh_token_expires_at" timestamp with time zone,
	"external_org_id" varchar(255),
	"account_name" varchar(255),
	"status" "telematics_connection_status" DEFAULT 'active' NOT NULL,
	"disabled_reason" varchar(500),
	"last_sync_at" timestamp with time zone,
	"webhook_id" varchar(255),
	"webhook_secret" varchar(128),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "telematics_external_vehicles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"external_vehicle_id" varchar(255) NOT NULL,
	"mapped_vehicle_id" uuid,
	"vin" varchar(32),
	"plate" varchar(32),
	"name" varchar(255),
	"make" varchar(100),
	"model" varchar(100),
	"year" integer,
	"raw_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "telematics_external_drivers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"external_driver_id" varchar(255) NOT NULL,
	"mapped_driver_id" uuid,
	"name" varchar(255),
	"email" varchar(255),
	"phone" varchar(32),
	"license_number" varchar(64),
	"raw_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "telematics_positions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"connection_id" uuid NOT NULL,
	"external_vehicle_id" varchar(255) NOT NULL,
	"lat" numeric(10, 7) NOT NULL,
	"lng" numeric(10, 7) NOT NULL,
	"speed" numeric(6, 2),
	"heading" integer,
	"recorded_at" timestamp with time zone NOT NULL,
	"ingested_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "telematics_sync_state" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"domain" "telematics_sync_domain" NOT NULL,
	"cursor" varchar(500),
	"watermark" timestamp with time zone,
	"last_run_at" timestamp with time zone,
	"last_error" varchar(1000),
	"next_due_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_current_vehicle_id_vehicles_id_fk" FOREIGN KEY ("current_vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "orders" ADD CONSTRAINT "orders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "orders" ADD CONSTRAINT "orders_route_id_routes_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."routes"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "routes" ADD CONSTRAINT "routes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "routes" ADD CONSTRAINT "routes_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "routes" ADD CONSTRAINT "routes_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "org_settings" ADD CONSTRAINT "org_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "activity_log" ADD CONSTRAINT "activity_log_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "activity_log" ADD CONSTRAINT "activity_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "location_history" ADD CONSTRAINT "location_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "location_history" ADD CONSTRAINT "location_history_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "proof_of_delivery" ADD CONSTRAINT "proof_of_delivery_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "proof_of_delivery" ADD CONSTRAINT "proof_of_delivery_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "proof_of_delivery" ADD CONSTRAINT "proof_of_delivery_route_id_routes_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."routes"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "proof_of_delivery" ADD CONSTRAINT "proof_of_delivery_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "notification_templates" ADD CONSTRAINT "notification_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "customer_notifications_log" ADD CONSTRAINT "customer_notifications_log_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "customer_notifications_log" ADD CONSTRAINT "customer_notifications_log_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_endpoint_id_webhook_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "public"."webhook_endpoints"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "metered_usage" ADD CONSTRAINT "metered_usage_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "integration_orders" ADD CONSTRAINT "integration_orders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "integration_orders" ADD CONSTRAINT "integration_orders_connection_id_integration_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."integration_connections"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "integration_orders" ADD CONSTRAINT "integration_orders_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "email_link_tokens" ADD CONSTRAINT "email_link_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "route_templates" ADD CONSTRAINT "route_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "route_templates" ADD CONSTRAINT "route_templates_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "route_templates" ADD CONSTRAINT "route_templates_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "messages" ADD CONSTRAINT "messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "messages" ADD CONSTRAINT "messages_route_id_routes_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."routes"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_id_users_id_fk" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "messages" ADD CONSTRAINT "messages_recipient_id_users_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "data_deletion_requests" ADD CONSTRAINT "data_deletion_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "data_deletion_requests" ADD CONSTRAINT "data_deletion_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "data_export_requests" ADD CONSTRAINT "data_export_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "data_export_requests" ADD CONSTRAINT "data_export_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "address_intelligence" ADD CONSTRAINT "address_intelligence_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "delivery_metrics" ADD CONSTRAINT "delivery_metrics_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "delivery_metrics" ADD CONSTRAINT "delivery_metrics_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "delivery_metrics" ADD CONSTRAINT "delivery_metrics_route_id_routes_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."routes"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "delivery_metrics" ADD CONSTRAINT "delivery_metrics_address_intelligence_id_address_intelligence_id_fk" FOREIGN KEY ("address_intelligence_id") REFERENCES "public"."address_intelligence"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "migration_jobs" ADD CONSTRAINT "migration_jobs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "integration_drivers" ADD CONSTRAINT "integration_drivers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "integration_drivers" ADD CONSTRAINT "integration_drivers_migration_job_id_migration_jobs_id_fk" FOREIGN KEY ("migration_job_id") REFERENCES "public"."migration_jobs"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "integration_drivers" ADD CONSTRAINT "integration_drivers_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "integration_vehicles" ADD CONSTRAINT "integration_vehicles_migration_job_id_migration_jobs_id_fk" FOREIGN KEY ("migration_job_id") REFERENCES "public"."migration_jobs"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "integration_vehicles" ADD CONSTRAINT "integration_vehicles_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "delivery_manifests" ADD CONSTRAINT "delivery_manifests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "delivery_manifests" ADD CONSTRAINT "delivery_manifests_route_id_routes_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."routes"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "delivery_manifests" ADD CONSTRAINT "delivery_manifests_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "delivery_manifests" ADD CONSTRAINT "delivery_manifests_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "driver_kits" ADD CONSTRAINT "driver_kits_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "driver_kits" ADD CONSTRAINT "driver_kits_route_id_routes_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."routes"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "driver_kits" ADD CONSTRAINT "driver_kits_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "driver_kits" ADD CONSTRAINT "driver_kits_manifest_id_delivery_manifests_id_fk" FOREIGN KEY ("manifest_id") REFERENCES "public"."delivery_manifests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "driver_invites" ADD CONSTRAINT "driver_invites_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "location_conflicts" ADD CONSTRAINT "location_conflicts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "location_conflicts" ADD CONSTRAINT "location_conflicts_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "location_conflicts" ADD CONSTRAINT "location_conflicts_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "telematics_connections" ADD CONSTRAINT "telematics_connections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "telematics_external_vehicles" ADD CONSTRAINT "telematics_external_vehicles_connection_id_telematics_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."telematics_connections"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "telematics_external_vehicles" ADD CONSTRAINT "telematics_external_vehicles_mapped_vehicle_id_vehicles_id_fk" FOREIGN KEY ("mapped_vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "telematics_external_drivers" ADD CONSTRAINT "telematics_external_drivers_connection_id_telematics_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."telematics_connections"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "telematics_external_drivers" ADD CONSTRAINT "telematics_external_drivers_mapped_driver_id_drivers_id_fk" FOREIGN KEY ("mapped_driver_id") REFERENCES "public"."drivers"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "telematics_positions" ADD CONSTRAINT "telematics_positions_connection_id_telematics_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."telematics_connections"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "telematics_sync_state" ADD CONSTRAINT "telematics_sync_state_connection_id_telematics_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."telematics_connections"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "idx_tenants_org_domain" ON "tenants" USING btree ("org_domain");
CREATE INDEX "idx_refresh_tokens_token_hash" ON "refresh_tokens" USING btree ("token_hash");
CREATE INDEX "idx_users_tenant_id" ON "users" USING btree ("tenant_id");
CREATE INDEX "idx_users_email_verification_token" ON "users" USING btree ("email_verification_token");
CREATE INDEX "idx_vehicles_tenant" ON "vehicles" USING btree ("tenant_id");
CREATE INDEX "idx_drivers_tenant_status" ON "drivers" USING btree ("tenant_id","status");
CREATE INDEX "idx_drivers_tenant_user" ON "drivers" USING btree ("tenant_id","user_id");
CREATE INDEX "idx_orders_tenant_status" ON "orders" USING btree ("tenant_id","status");
CREATE INDEX "idx_orders_tenant_route" ON "orders" USING btree ("tenant_id","route_id");
CREATE INDEX "idx_orders_tenant_status_route" ON "orders" USING btree ("tenant_id","status","route_id");
CREATE INDEX "idx_orders_tenant_created" ON "orders" USING btree ("tenant_id","created_at");
CREATE INDEX "idx_routes_tenant_status" ON "routes" USING btree ("tenant_id","status");
CREATE INDEX "idx_routes_tenant_driver_status" ON "routes" USING btree ("tenant_id","driver_id","status");
CREATE INDEX "idx_routes_tenant_created" ON "routes" USING btree ("tenant_id","created_at");
CREATE INDEX "idx_api_keys_key_hash" ON "api_keys" USING btree ("key_hash");
CREATE INDEX "idx_api_keys_tenant" ON "api_keys" USING btree ("tenant_id");
CREATE INDEX "idx_notifications_user_read" ON "notifications" USING btree ("user_id","read_at");
CREATE INDEX "idx_notifications_tenant_created" ON "notifications" USING btree ("tenant_id","created_at");
CREATE INDEX "idx_activity_log_tenant_created" ON "activity_log" USING btree ("tenant_id","created_at");
CREATE INDEX "idx_location_history_tenant_driver_ts" ON "location_history" USING btree ("tenant_id","driver_id","timestamp");
CREATE INDEX "idx_pod_tenant" ON "proof_of_delivery" USING btree ("tenant_id");
CREATE INDEX "idx_pod_route" ON "proof_of_delivery" USING btree ("route_id");
CREATE INDEX "idx_notification_templates_tenant_trigger" ON "notification_templates" USING btree ("tenant_id","trigger");
CREATE INDEX "idx_customer_notifications_tenant_created" ON "customer_notifications_log" USING btree ("tenant_id","created_at");
CREATE INDEX "idx_customer_notifications_order" ON "customer_notifications_log" USING btree ("order_id");
CREATE INDEX "idx_webhook_endpoints_tenant" ON "webhook_endpoints" USING btree ("tenant_id");
CREATE INDEX "idx_webhook_deliveries_endpoint_created" ON "webhook_deliveries" USING btree ("endpoint_id","created_at");
CREATE UNIQUE INDEX "metered_usage_tenant_period_idx" ON "metered_usage" USING btree ("tenant_id","period");
CREATE UNIQUE INDEX "uq_connection_tenant_platform_store" ON "integration_connections" USING btree ("tenant_id","platform","store_url");
CREATE UNIQUE INDEX "uq_integration_order_dedup" ON "integration_orders" USING btree ("connection_id","external_order_id");
CREATE INDEX "idx_password_reset_token_hash" ON "password_reset_tokens" USING btree ("token_hash");
CREATE INDEX "idx_email_link_tokens_token_hash" ON "email_link_tokens" USING btree ("token_hash");
CREATE INDEX "idx_email_link_tokens_user_id" ON "email_link_tokens" USING btree ("user_id");
CREATE INDEX "idx_route_templates_tenant_active" ON "route_templates" USING btree ("tenant_id","is_active");
CREATE INDEX "idx_route_templates_next_generate" ON "route_templates" USING btree ("next_generate_at");
CREATE INDEX "idx_messages_tenant_route_created" ON "messages" USING btree ("tenant_id","route_id","created_at");
CREATE INDEX "idx_messages_tenant_recipient_created" ON "messages" USING btree ("tenant_id","recipient_id","created_at");
CREATE INDEX "idx_data_deletion_tenant" ON "data_deletion_requests" USING btree ("tenant_id");
CREATE INDEX "idx_data_export_tenant" ON "data_export_requests" USING btree ("tenant_id");
CREATE UNIQUE INDEX "idx_address_intelligence_tenant_hash" ON "address_intelligence" USING btree ("tenant_id","address_hash");
CREATE INDEX "idx_address_intelligence_tenant" ON "address_intelligence" USING btree ("tenant_id");
CREATE INDEX "idx_address_intelligence_coords" ON "address_intelligence" USING btree ("delivery_lat","delivery_lng");
CREATE INDEX "idx_delivery_metrics_tenant" ON "delivery_metrics" USING btree ("tenant_id");
CREATE INDEX "idx_delivery_metrics_order" ON "delivery_metrics" USING btree ("order_id");
CREATE INDEX "idx_delivery_metrics_address_intel" ON "delivery_metrics" USING btree ("address_intelligence_id");
CREATE INDEX "idx_delivery_metrics_tenant_completed" ON "delivery_metrics" USING btree ("tenant_id","completed_at");
CREATE UNIQUE INDEX "uq_integration_driver_dedup" ON "integration_drivers" USING btree ("migration_job_id","external_driver_id");
CREATE UNIQUE INDEX "uq_integration_vehicle_dedup" ON "integration_vehicles" USING btree ("migration_job_id","external_vehicle_id");
CREATE INDEX "idx_device_tokens_user_id" ON "device_tokens" USING btree ("user_id");
CREATE INDEX "idx_device_tokens_tenant_id" ON "device_tokens" USING btree ("tenant_id");
CREATE UNIQUE INDEX "idx_manifests_tenant_number" ON "delivery_manifests" USING btree ("tenant_id","manifest_number");
CREATE INDEX "idx_manifests_tenant_route" ON "delivery_manifests" USING btree ("tenant_id","route_id");
CREATE INDEX "idx_kits_tenant_route" ON "driver_kits" USING btree ("tenant_id","route_id");
CREATE INDEX "idx_kits_tenant_driver" ON "driver_kits" USING btree ("tenant_id","driver_id");
CREATE INDEX "idx_driver_invites_token" ON "driver_invites" USING btree ("token");
CREATE INDEX "idx_driver_invites_tenant" ON "driver_invites" USING btree ("tenant_id");
CREATE INDEX "idx_location_conflicts_tenant_ts" ON "location_conflicts" USING btree ("tenant_id","recorded_at");
CREATE UNIQUE INDEX "uq_telematics_connection_tenant_provider" ON "telematics_connections" USING btree ("tenant_id","provider");
CREATE INDEX "idx_telematics_connections_status" ON "telematics_connections" USING btree ("status");
CREATE UNIQUE INDEX "uq_telematics_external_vehicle" ON "telematics_external_vehicles" USING btree ("connection_id","external_vehicle_id");
CREATE INDEX "idx_telematics_external_vehicles_mapped" ON "telematics_external_vehicles" USING btree ("mapped_vehicle_id");
CREATE INDEX "idx_telematics_external_vehicles_vin" ON "telematics_external_vehicles" USING btree ("vin");
CREATE UNIQUE INDEX "uq_telematics_external_driver" ON "telematics_external_drivers" USING btree ("connection_id","external_driver_id");
CREATE INDEX "idx_telematics_external_drivers_mapped" ON "telematics_external_drivers" USING btree ("mapped_driver_id");
CREATE INDEX "idx_telematics_positions_conn_vehicle_ts" ON "telematics_positions" USING btree ("connection_id","external_vehicle_id","recorded_at");
CREATE INDEX "idx_telematics_positions_recorded_at" ON "telematics_positions" USING btree ("recorded_at");
CREATE UNIQUE INDEX "uq_telematics_sync_state" ON "telematics_sync_state" USING btree ("connection_id","domain");
CREATE INDEX "idx_telematics_sync_state_due" ON "telematics_sync_state" USING btree ("next_due_at");

END $baseline$;
