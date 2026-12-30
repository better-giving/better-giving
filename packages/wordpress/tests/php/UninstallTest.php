<?php
require __DIR__ . '/bootstrap.php';

// uninstall.php can run while the plugin is inactive.
$option = 'better_giving_site_url';
$keys   = array(
	'raw forms'        => 'better_giving_forms_679f46ef63e74b2fb4b553d0daa0c51e',
	'raw error'        => 'better_giving_forms_err_679f46ef63e74b2fb4b553d0daa0c51e',
	'normalized forms' => 'better_giving_forms_b94cf2906c177c9826f8edc45dc8d2f8',
	'normalized error' => 'better_giving_forms_err_b94cf2906c177c9826f8edc45dc8d2f8',
);
update_option( $option, 'https://Give.Example.ORG:443/forms?campaign=1' );
foreach ( $keys as $key ) {
	set_transient( $key, array(), 60 );
}
define( 'WP_UNINSTALL_PLUGIN', true );
require $plugin_root . '/uninstall.php';
assert_same( false, get_option( $option ), 'uninstall deletes saved site URL option' );
foreach ( $keys as $label => $key ) {
	assert_same( false, get_transient( $key ), 'uninstall deletes the ' . $label . ' transient' );
}

wp_test_reset();
$GLOBALS['wp_test_state']['is_multisite'] = true;
$sites = array(
	1 => array( 'https://one.example.org', 'better_giving_forms_4f2b027c2b446b47e3fd57b25a1af7ce' ),
	2 => array( 'https://two.example.org', 'better_giving_forms_0883f093f7c53b632fa3a7624e736803' ),
);
$GLOBALS['wp_test_state']['site_ids'] = array_keys( $sites );
foreach ( $sites as $id => list( $url, $key ) ) {
	switch_to_blog( $id );
	update_option( $option, $url );
	set_transient( $key, array(), 60 );
	restore_current_blog();
}
require $plugin_root . '/uninstall.php';
assert_same( array( 'fields' => 'ids', 'number' => 0 ), $GLOBALS['wp_test_state']['get_sites_args'], 'multisite uninstall requests all site IDs without cap' );
assert_same( 1, $GLOBALS['wp_test_state']['current_blog_id'], 'multisite uninstall restores current blog' );
foreach ( $sites as $id => list( $url, $key ) ) {
	switch_to_blog( $id );
	assert_same( false, get_option( $option ), "multisite uninstall clears site $id option" );
	assert_same( false, get_transient( $key ), "multisite uninstall clears site $id transient" );
	restore_current_blog();
}

finish_tests();
