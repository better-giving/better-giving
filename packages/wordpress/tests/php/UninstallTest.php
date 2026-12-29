<?php
require __DIR__ . '/bootstrap.php';

$raw_url        = 'https://Give.Example.ORG:443/forms?campaign=1';
$normalized_url = 'https://give.example.org';
update_option( Better_Giving_Settings::OPTION_SITE_URL, $raw_url );
set_transient( Better_Giving_API_Client::cache_key( $raw_url ), array(), 60 );
set_transient( Better_Giving_API_Client::fail_cache_key( $raw_url ), array(), 15 );
set_transient( Better_Giving_API_Client::cache_key( $normalized_url ), array(), 60 );
set_transient( Better_Giving_API_Client::fail_cache_key( $normalized_url ), array(), 15 );
define( 'WP_UNINSTALL_PLUGIN', true );
require $plugin_root . '/uninstall.php';
assert_same( false, get_option( Better_Giving_Settings::OPTION_SITE_URL, false ), 'uninstall deletes saved site URL option' );
assert_same( false, get_transient( Better_Giving_API_Client::cache_key( $raw_url ) ), 'uninstall deletes raw forms transient' );
assert_same( false, get_transient( Better_Giving_API_Client::fail_cache_key( $raw_url ) ), 'uninstall deletes raw error backoff transient' );
assert_same( false, get_transient( Better_Giving_API_Client::cache_key( $normalized_url ) ), 'uninstall deletes normalized forms transient' );
assert_same( false, get_transient( Better_Giving_API_Client::fail_cache_key( $normalized_url ) ), 'uninstall deletes normalized error backoff transient' );

wp_test_reset();
$GLOBALS['wp_test_state']['is_multisite'] = true;
$GLOBALS['wp_test_state']['site_ids']     = array( 1, 2 );
switch_to_blog( 1 );
update_option( Better_Giving_Settings::OPTION_SITE_URL, 'https://one.example.org' );
set_transient( Better_Giving_API_Client::cache_key( 'https://one.example.org' ), array(), 60 );
restore_current_blog();
switch_to_blog( 2 );
update_option( Better_Giving_Settings::OPTION_SITE_URL, 'https://two.example.org' );
set_transient( Better_Giving_API_Client::cache_key( 'https://two.example.org' ), array(), 60 );
restore_current_blog();
require $plugin_root . '/uninstall.php';
assert_same( array( 'fields' => 'ids', 'number' => 0 ), $GLOBALS['wp_test_state']['get_sites_args'], 'multisite uninstall requests all site IDs without cap' );
assert_same( 1, $GLOBALS['wp_test_state']['current_blog_id'], 'multisite uninstall restores current blog' );
switch_to_blog( 1 );
assert_same( false, get_option( Better_Giving_Settings::OPTION_SITE_URL, false ), 'multisite uninstall clears site 1 option' );
assert_same( false, get_transient( Better_Giving_API_Client::cache_key( 'https://one.example.org' ) ), 'multisite uninstall clears site 1 transient' );
restore_current_blog();
switch_to_blog( 2 );
assert_same( false, get_option( Better_Giving_Settings::OPTION_SITE_URL, false ), 'multisite uninstall clears site 2 option' );
assert_same( false, get_transient( Better_Giving_API_Client::cache_key( 'https://two.example.org' ) ), 'multisite uninstall clears site 2 transient' );
restore_current_blog();

finish_tests();
