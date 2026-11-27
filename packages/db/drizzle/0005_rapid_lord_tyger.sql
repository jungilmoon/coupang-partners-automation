CREATE TYPE "public"."product_source" AS ENUM('api', 'manual');--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "source" "product_source" DEFAULT 'api' NOT NULL;