<?php
/**
 * Cleans up plugin options and cached transients when Better Giving Donation Form is uninstalled.
 */

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

require_once __DIR__ . '/includes/class-settings.php';
require_once __DIR__ . '/includes/class-api-client.php';

/**
 * Deletes the stored site option and its forms transients for the current site.
 */
if ( ! function_exists( 'better_giving_uninstall_site' ) ) {
	function better_giving_uninstall_site() {
		$site_url = get_option( Better_Giving_Settings::OPTION_SITE_URL, '' );
		if ( is_string( $site_url ) && '' !== trim( $site_url ) ) {
			delete_transient( Better_Giving_API_Client::cache_key( trim( $site_url ) ) );
			delete_transient( Better_Giving_API_Client::fail_cache_key( trim( $site_url ) ) );
			Better_Giving_API_Client::clear_cache( $site_url );
		}

		delete_option( Better_Giving_Settings::OPTION_SITE_URL );
	}
}

if ( function_exists( 'is_multisite' ) && is_multisite() && function_exists( 'get_sites' ) ) {
	$site_ids = get_sites(
		array(
			'fields' => 'ids',
			'number' => 0,
		)
	);
	foreach ( $site_ids as $site_id ) {
		switch_to_blog( (int) $site_id );
		better_giving_uninstall_site();
		restore_current_blog();
	}
} else {
	better_giving_uninstall_site();
}
