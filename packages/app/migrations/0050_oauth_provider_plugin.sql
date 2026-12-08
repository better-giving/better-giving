-- a hosted site's OpenID provider moves to `@better-auth/oauth-provider`. Better Giving's client
-- becomes that plugin's `oauthClient` model, `auth_oauth_client`, still one row that provisioning
-- writes; `auth_platform_client` goes with it. `auth_oauth_access_token` takes the plugin's shape,
-- dropped and created rather than altered: a `NOT NULL` column cannot be added without a default,
-- and the tokens it held are read by nothing. `auth_oauth_consent` goes, since the one client skips
-- consent. `src/lib/server/db/auth-schema.ts` argues the two tables kept;
-- `src/lib/server/auth/provider-plugins.ts` says why the consent and refresh-token models have
-- no table, and the `the provider’s models` test in `src/lib/server/auth/auth.spec.ts` holds
-- them to none.
--
-- `STRICT` is hand-written onto every table.
CREATE TABLE `auth_oauth_client` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`client_secret` text,
	`disabled` integer DEFAULT false,
	`skip_consent` integer,
	`enable_end_session` integer,
	`subject_type` text,
	`scopes` text,
	`user_id` text,
	`created_at` integer,
	`updated_at` integer,
	`name` text,
	`uri` text,
	`icon` text,
	`contacts` text,
	`tos` text,
	`policy` text,
	`software_id` text,
	`software_version` text,
	`software_statement` text,
	`redirect_uris` text NOT NULL,
	`post_logout_redirect_uris` text,
	`token_endpoint_auth_method` text,
	`grant_types` text,
	`response_types` text,
	`public` integer,
	`type` text,
	`require_pkce` integer,
	`reference_id` text,
	`metadata` text,
	CONSTRAINT "auth_oauth_client_id_check" CHECK("auth_oauth_client"."id" = 'default'),
	CONSTRAINT "auth_oauth_client_client_secret_check" CHECK(length("auth_oauth_client"."client_secret") = 64),
	CONSTRAINT "auth_oauth_client_disabled_bool_check" CHECK("auth_oauth_client"."disabled" in (0, 1)),
	CONSTRAINT "auth_oauth_client_skip_consent_bool_check" CHECK("auth_oauth_client"."skip_consent" in (0, 1)),
	CONSTRAINT "auth_oauth_client_enable_end_session_bool_check" CHECK("auth_oauth_client"."enable_end_session" in (0, 1)),
	CONSTRAINT "auth_oauth_client_public_bool_check" CHECK("auth_oauth_client"."public" in (0, 1)),
	CONSTRAINT "auth_oauth_client_require_pkce_bool_check" CHECK("auth_oauth_client"."require_pkce" in (0, 1))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_oauth_client_client_id_idx` ON `auth_oauth_client` (`client_id`);--> statement-breakpoint
CREATE INDEX `auth_oauth_client_user_id_idx` ON `auth_oauth_client` (`user_id`);--> statement-breakpoint
DROP TABLE `auth_oauth_consent`;--> statement-breakpoint
DROP TABLE `auth_platform_client`;--> statement-breakpoint
DROP TABLE `auth_oauth_access_token`;--> statement-breakpoint
CREATE TABLE `auth_oauth_access_token` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`client_id` text NOT NULL,
	`session_id` text,
	`user_id` text,
	`reference_id` text,
	`refresh_id` text,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`scopes` text NOT NULL
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_oauth_access_token_token_idx` ON `auth_oauth_access_token` (`token`);--> statement-breakpoint
CREATE INDEX `auth_oauth_access_token_client_id_idx` ON `auth_oauth_access_token` (`client_id`);--> statement-breakpoint
CREATE INDEX `auth_oauth_access_token_session_id_idx` ON `auth_oauth_access_token` (`session_id`);--> statement-breakpoint
CREATE INDEX `auth_oauth_access_token_user_id_idx` ON `auth_oauth_access_token` (`user_id`);--> statement-breakpoint
CREATE INDEX `auth_oauth_access_token_refresh_id_idx` ON `auth_oauth_access_token` (`refresh_id`);
