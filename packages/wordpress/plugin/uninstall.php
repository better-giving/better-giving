<?php
/**
 * Cleans up plugin options and cached transients when Better Giving Donation Form is uninstalled.
 */

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

/**
 * Deletes the stored site option and its forms transients for the current site.
 */
if ( ! function_exists( 'better_giving_uninstall_site' ) ) {
	function better_giving_uninstall_site() {
		$site_url = get_option( 'better_giving_site_url', '' );
		if ( is_string( $site_url ) && '' !== trim( $site_url ) ) {
			$trimmed = trim( $site_url );
			delete_transient( 'better_giving_forms_' . md5( $trimmed ) );
			delete_transient( 'better_giving_forms_err_' . md5( $trimmed ) );

			$normalized = strtolower( rtrim( $trimmed, '/' ) );
			if ( $normalized !== $trimmed ) {
				delete_transient( 'better_giving_forms_' . md5( $normalized ) );
				delete_transient( 'better_giving_forms_err_' . md5( $normalized ) );
			}
		}

		delete_option( 'better_giving_site_url' );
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
