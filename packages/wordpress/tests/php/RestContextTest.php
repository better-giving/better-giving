<?php
require __DIR__ . '/bootstrap.php';
require $plugin_root . '/better-giving-donation-form.php';

define( 'REST_REQUEST', true );
$rest_ctx_renderer = new Better_Giving_Renderer( new Better_Giving_Settings(), new Better_Giving_API_Client() );
assert_same( '', $rest_ctx_renderer->render_block( array() ), 'hides editor notice during REST_REQUEST without edit_posts' );
$GLOBALS['wp_test_state']['can_edit_posts'] = true;
assert_true( false !== strpos( $rest_ctx_renderer->render_block( array() ), 'Better Giving site address is not set' ), 'shows editor notice during REST_REQUEST for users who can edit posts' );

finish_tests();
