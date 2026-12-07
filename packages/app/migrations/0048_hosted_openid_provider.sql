-- a hosted site as Better Giving's OpenID provider. `auth_jwks`, `auth_oauth_access_token` and
-- `auth_oauth_consent` are better-auth's jwt and oidc-provider models; `auth_platform_client` is
-- Better Giving's client as provisioning stores it, kept to one row by
-- `auth_platform_client_id_check`, and no row is seeded: no row means no provider.
-- `src/lib/server/db/auth-schema.ts` argues each, including why the two oauth tables carry no
-- foreign key.
--
-- `STRICT` is hand-written onto every table.
CREATE TABLE `auth_jwks` (
	`id` text PRIMARY KEY NOT NULL,
	`public_key` text NOT NULL,
	`private_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer
) STRICT;
--> statement-breakpoint
CREATE TABLE `auth_oauth_access_token` (
	`id` text PRIMARY KEY NOT NULL,
	`access_token` text NOT NULL,
	`refresh_token` text NOT NULL,
	`access_token_expires_at` integer NOT NULL,
	`refresh_token_expires_at` integer NOT NULL,
	`client_id` text NOT NULL,
	`user_id` text,
	`scopes` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_oauth_access_token_access_token_idx` ON `auth_oauth_access_token` (`access_token`);--> statement-breakpoint
CREATE UNIQUE INDEX `auth_oauth_access_token_refresh_token_idx` ON `auth_oauth_access_token` (`refresh_token`);--> statement-breakpoint
CREATE INDEX `auth_oauth_access_token_user_id_idx` ON `auth_oauth_access_token` (`user_id`);--> statement-breakpoint
CREATE TABLE `auth_oauth_consent` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`user_id` text NOT NULL,
	`scopes` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`consent_given` integer NOT NULL,
	CONSTRAINT "auth_oauth_consent_consent_given_bool_check" CHECK("auth_oauth_consent"."consent_given" in (0, 1))
) STRICT;
--> statement-breakpoint
CREATE INDEX `auth_oauth_consent_user_id_idx` ON `auth_oauth_consent` (`user_id`);--> statement-breakpoint
CREATE TABLE `auth_platform_client` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`secret_hash` text NOT NULL,
	`platform_url` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "auth_platform_client_id_check" CHECK("auth_platform_client"."id" = 'default'),
	CONSTRAINT "auth_platform_client_secret_hash_check" CHECK(length("auth_platform_client"."secret_hash") = 64)
) STRICT;
