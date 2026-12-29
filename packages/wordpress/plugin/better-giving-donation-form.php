<?php
/**
 * Plugin Name: Better Giving Donation Form
 * Plugin URI:  https://better.giving
 * Description: Embed a Better Giving donation form using a block or shortcode.
 * Version:     1.0.0
 * Requires at least: 6.3
 * Requires PHP: 7.4
 * Author:      Better Giving
 * Author URI:  https://better.giving
 * License:     GPL-2.0-or-later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain: better-giving-donation-form
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! defined( 'BETTER_GIVING_PLUGIN_VERSION' ) ) {
	define( 'BETTER_GIVING_PLUGIN_VERSION', '1.0.0' );
}
if ( ! defined( 'BETTER_GIVING_PLUGIN_FILE' ) ) {
	define( 'BETTER_GIVING_PLUGIN_FILE', __FILE__ );
}
if ( ! defined( 'BETTER_GIVING_PLUGIN_DIR' ) ) {
	define( 'BETTER_GIVING_PLUGIN_DIR', plugin_dir_path( __FILE__ ) );
}
if ( ! defined( 'BETTER_GIVING_PLUGIN_URL' ) ) {
	define( 'BETTER_GIVING_PLUGIN_URL', plugin_dir_url( __FILE__ ) );
}

require_once BETTER_GIVING_PLUGIN_DIR . 'includes/class-settings.php';
require_once BETTER_GIVING_PLUGIN_DIR . 'includes/class-api-client.php';
require_once BETTER_GIVING_PLUGIN_DIR . 'includes/class-rest.php';
require_once BETTER_GIVING_PLUGIN_DIR . 'includes/class-renderer.php';

/**
 * Bootstraps the Better Giving Donation Form plugin hooks.
 */
function better_giving_donation_form_bootstrap() {
	$settings   = new Better_Giving_Settings();
	$api_client = new Better_Giving_API_Client();
	$rest       = new Better_Giving_REST( $settings, $api_client );
	$renderer   = new Better_Giving_Renderer( $settings, $api_client );

	add_action( 'admin_menu', array( $settings, 'register_menu' ) );
	add_action( 'admin_init', array( $settings, 'register_settings' ) );
	add_action( 'rest_api_init', array( $rest, 'register_routes' ) );
	add_action( 'wp_enqueue_scripts', array( $renderer, 'maybe_enqueue_head_assets' ) );
	add_action(
		'init',
		static function () use ( $renderer ) {
			register_block_type(
				BETTER_GIVING_PLUGIN_DIR . 'blocks/donation-form',
				array(
					'render_callback' => array( $renderer, 'render_block' ),
				)
			);
			add_shortcode( 'better_giving_form', array( $renderer, 'render_shortcode' ) );
		}
	);
	add_action(
		'enqueue_block_editor_assets',
		static function () use ( $settings ) {
			$handle = 'better-giving-donation-form-editor-script';
			$data   = array(
				'siteUrl'           => $settings->get_site_url(),
				'settingsUrl'       => admin_url( 'options-general.php?page=' . Better_Giving_Settings::PAGE_SLUG ),
				'restPath'          => '/' . Better_Giving_REST::NAMESPACE . '/forms',
				'canManageSettings' => current_user_can( 'manage_options' ),
			);
			$json   = wp_json_encode(
				$data,
				JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT
			);
			wp_add_inline_script(
				$handle,
				'window.betterGivingDonationForm = ' . $json . ';',
				'before'
			);
		}
	);
	add_filter(
		'plugin_action_links_' . plugin_basename( BETTER_GIVING_PLUGIN_FILE ),
		static function ( $links ) {
			$url      = admin_url( 'options-general.php?page=' . Better_Giving_Settings::PAGE_SLUG );
			$settings = '<a href="' . esc_url( $url ) . '">' . esc_html__( 'Settings', 'better-giving-donation-form' ) . '</a>';
			array_unshift( $links, $settings );
			return $links;
		}
	);
}

better_giving_donation_form_bootstrap();
