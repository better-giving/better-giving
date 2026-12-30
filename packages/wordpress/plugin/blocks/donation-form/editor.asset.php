<?php
/**
 * WordPress script dependencies for the Better Giving Donation Form block editor script.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

return array(
	'dependencies' => array(
		'wp-api-fetch',
		'wp-block-editor',
		'wp-blocks',
		'wp-components',
		'wp-element',
		'wp-html-entities',
		'wp-i18n',
	),
	'version'      => '1.0.0',
);
