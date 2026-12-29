<?php
/**
 * Editor-only REST endpoint that proxies active forms from the configured Better Giving site.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Better_Giving_REST {

	const NAMESPACE = 'better-giving/v1';

	/** @var Better_Giving_Settings */
	private $settings;

	/** @var Better_Giving_API_Client */
	private $api_client;

	/**
	 * @param Better_Giving_Settings   $settings   Plugin settings handler.
	 * @param Better_Giving_API_Client $api_client Public forms API client.
	 */
	public function __construct( Better_Giving_Settings $settings, Better_Giving_API_Client $api_client ) {
		$this->settings   = $settings;
		$this->api_client = $api_client;
	}

	/**
	 * Registers GET /wp-json/better-giving/v1/forms for staff who can edit posts.
	 */
	public function register_routes() {
		register_rest_route(
			self::NAMESPACE,
			'/forms',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'handle_get_forms' ),
				'permission_callback' => array( $this, 'can_edit_posts' ),
				'args'                => array(
					'refresh' => array(
						'type'    => 'boolean',
						'default' => false,
					),
				),
			)
		);
	}

	/**
	 * Restricts the forms picker endpoint to users who can edit posts.
	 *
	 * @return bool
	 */
	public function can_edit_posts() {
		return current_user_can( 'edit_posts' );
	}

	/**
	 * Returns configured site status and active forms for the block editor.
	 *
	 * @param WP_REST_Request $request REST request.
	 * @return WP_REST_Response
	 */
	public function handle_get_forms( $request ) {
		$site_url = $this->settings->get_site_url();
		if ( '' === $site_url ) {
			return rest_ensure_response(
				array(
					'configured' => false,
					'siteUrl'    => '',
					'forms'      => array(),
					'error'      => null,
				)
			);
		}

		$refresh = (bool) $request->get_param( 'refresh' );
		$result  = $this->api_client->get_forms( $site_url, $refresh );

		return rest_ensure_response(
			array(
				'configured' => true,
				'siteUrl'    => $site_url,
				'forms'      => $result['forms'],
				'action'     => isset( $result['action'] ) ? $this->settings->site_address_action( $result['action'] ) : null,
				'error'      => empty( $result['ok'] ) && isset( $result['message'] ) ? $result['message'] : null,
			)
		);
	}
}
