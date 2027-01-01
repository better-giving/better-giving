<?php
/**
 * Renders the Better Giving donation form web component for both the Gutenberg block and shortcode.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Better_Giving_Renderer {

	const SCRIPT_HANDLE       = 'better-giving-donation-form-embed';
	const STYLE_HANDLE        = 'better-giving-donation-form-embed-style';
	const NOTICE_STYLE_HANDLE = 'better-giving-donation-form-notice-style';

	/** @var Better_Giving_Settings */
	private $settings;

	/** @var Better_Giving_API_Client */
	private $api_client;

	/** @var bool */
	private $style_registered = false;

	/** @var bool */
	private $notice_style_registered = false;

	/**
	 * @param Better_Giving_Settings   $settings   Plugin settings handler.
	 * @param Better_Giving_API_Client $api_client Public forms API client.
	 */
	public function __construct( Better_Giving_Settings $settings, Better_Giving_API_Client $api_client ) {
		$this->settings   = $settings;
		$this->api_client = $api_client;
	}

	/**
	 * Enqueues pre-upgrade reservation CSS in <head> when the current singular post contains the
	 * block or shortcode to reduce layout shift. The loader runs only when we emit form markup.
	 */
	public function maybe_enqueue_head_assets() {
		$site_url = $this->settings->get_site_url();
		if ( '' === $site_url || ! function_exists( 'is_singular' ) || ! is_singular() ) {
			return;
		}

		$post = function_exists( 'get_queried_object' ) ? get_queried_object() : null;
		if ( ! is_object( $post ) || ! isset( $post->post_content ) || ! is_string( $post->post_content ) ) {
			return;
		}

		$has_our_block     = function_exists( 'has_block' ) && has_block( 'better-giving/donation-form', $post );
		$has_our_shortcode = function_exists( 'has_shortcode' ) && has_shortcode( $post->post_content, 'better_giving_form' );
		if ( $has_our_block || $has_our_shortcode ) {
			$this->enqueue_reservation_style();
		}
	}

	/**
	 * Renders the Gutenberg block on the front end or in editor server-side preview.
	 *
	 * @param array<string,mixed> $attributes Block attributes (formId, formName).
	 * @return string HTML output, or empty string for visitors when unconfigured/invalid.
	 */
	public function render_block( $attributes ) {
		$attrs     = is_array( $attributes ) ? $attributes : array();
		$form_id   = isset( $attrs['formId'] ) && is_string( $attrs['formId'] ) ? trim( $attrs['formId'] ) : '';
		$form_name = isset( $attrs['formName'] ) && is_string( $attrs['formName'] ) ? trim( $attrs['formName'] ) : '';

		return $this->render_embed( $form_id, $form_name, 'block' );
	}

	/**
	 * Renders the [better_giving_form form="..."] shortcode.
	 *
	 * @param array<string,mixed>|string $atts Shortcode attributes.
	 * @return string HTML output, or empty string for visitors when unconfigured/invalid.
	 */
	public function render_shortcode( $atts ) {
		$parsed = shortcode_atts(
			array(
				'form' => '',
			),
			is_array( $atts ) ? $atts : array(),
			'better_giving_form'
		);

		$form = is_string( $parsed['form'] ) ? trim( $parsed['form'] ) : '';
		return 0 === strpos( $form, 'frm_' ) && Better_Giving_API_Client::is_valid_form_id( $form )
			? $this->render_embed( $form, '', 'shortcode' )
			: $this->render_embed( '', $form, 'shortcode' );
	}

	/**
	 * Shared rendering path for block and shortcode.
	 *
	 * @param string $form_id   Selected form ID.
	 * @param string $form_name Selected form name or shortcode form value.
	 * @param string $source    Either 'block' or 'shortcode'.
	 * @return string
	 */
	private function render_embed( $form_id, $form_name, $source ) {
		$site_url = $this->settings->get_site_url();
		if ( '' === $site_url ) {
			return $this->staff_notice(
				__( 'Better Giving site address is not set.', 'better-giving-donation-form' ),
				$this->settings->site_address_action( __( 'Enter it in Better Giving under Settings.', 'better-giving-donation-form' ) )
			);
		}

		$lookup = '' !== $form_id ? $form_id : $form_name;
		if ( '' === $lookup ) {
			if ( 'shortcode' === $source ) {
				return $this->staff_notice(
					__( 'Add a form ID to the shortcode.', 'better-giving-donation-form' ),
					'',
					'[better_giving_form form="frm_example"]'
				);
			}
			return $this->staff_notice( __( 'Select a donation form in the block settings.', 'better-giving-donation-form' ) );
		}

		$result = $this->api_client->get_forms( $site_url );
		if ( empty( $result['ok'] ) ) {
			if ( ! $this->is_staff_editor_context() && Better_Giving_API_Client::is_valid_form_id( $form_id ) ) {
				return $this->render_element_markup( $site_url, $form_id, $source );
			}
			return $this->staff_notice( $result['message'], $this->settings->site_address_action( $result['action'] ?? '' ) );
		}

		$matched = null;
		if ( '' !== $form_id || 'shortcode' === $source ) {
			$matched = Better_Giving_API_Client::find_by_id( $result['forms'], $lookup );
		}
		if ( null === $matched && '' === $form_id ) {
			$matched = Better_Giving_API_Client::find_by_name( $result['forms'], $form_name );
		}

		if ( ! $matched || is_wp_error( $matched ) ) {
			$message = is_wp_error( $matched )
				? $matched->get_error_message()
				: sprintf(
					/* translators: 1: form name or ID, 2: site address */
					__( 'No active form matches "%1$s" on %2$s.', 'better-giving-donation-form' ),
					$lookup,
					$site_url
				);
			if ( 'shortcode' === $source ) {
				$action = current_user_can( 'manage_options' )
					? __( 'Copy the shortcode for your form from Better Giving under Settings.', 'better-giving-donation-form' )
					: __( 'Ask a site administrator for the shortcode for your form.', 'better-giving-donation-form' );
			} else {
				$action = __( 'Select a donation form in the block settings.', 'better-giving-donation-form' );
			}
			return $this->staff_notice( $message, $action );
		}

		return $this->render_element_markup( $site_url, $matched['id'], $source );
	}

	/**
	 * Enqueues assets and builds the escaped <bg-donate-form> wrapper markup.
	 *
	 * @param string $site_url Normalized site origin.
	 * @param string $form_id  Validated form ID.
	 * @param string $source   Either 'block' or 'shortcode'.
	 * @return string
	 */
	private function render_element_markup( $site_url, $form_id, $source ) {
		$this->enqueue_embed_assets( $site_url );

		$wrapper_classes = 'better-giving-donation-form';
		if (
			'block' === $source &&
			function_exists( 'get_block_wrapper_attributes' ) &&
			class_exists( 'WP_Block_Supports' ) &&
			! empty( WP_Block_Supports::$block_to_render )
		) {
			$wrapper_attrs = get_block_wrapper_attributes( array( 'class' => $wrapper_classes ) );
		} else {
			$wrapper_attrs = 'class="' . esc_attr( $wrapper_classes ) . '"';
		}

		return '<div ' . $wrapper_attrs . '><bg-donate-form form="' . esc_attr( $form_id ) . '"></bg-donate-form></div>';
	}

	/**
	 * Enqueues the Better Giving embed loader script (in footer with async strategy) and pre-upgrade
	 * reservation CSS; called on every render because WordPress drops assets from hidden blocks.
	 *
	 * @param string $site_url Normalized site origin.
	 */
	private function enqueue_embed_assets( $site_url ) {
		$this->enqueue_reservation_style();

		// on every render: WordPress drops what a hidden block enqueued, so an earlier call may not have held.
		wp_register_script(
			self::SCRIPT_HANDLE,
			esc_url_raw( $site_url . '/embed.js' ),
			array(),
			null,
			array(
				'in_footer' => true,
				'strategy'  => 'async',
			)
		);
		wp_enqueue_script( self::SCRIPT_HANDLE );
	}

	/**
	 * Registers the pre-upgrade height reservation stylesheet once and enqueues it on every render.
	 */
	private function enqueue_reservation_style() {
		if ( ! $this->style_registered ) {
			$this->style_registered = true;

			// a full width block keeps `width: auto`, so WordPress's negative margins can carry it past the
			// page's padding. in a Row or Stack (`is-layout-flex`) auto would shrink it to nothing: the form
			// reports no width of its own.
			$reservation_css = "bg-donate-form:not(:defined) {\n\tdisplay: block;\n\tmin-height: var(--donate-reserve, 480px);\n}\n.better-giving-donation-form {\n\tdisplay: block;\n}\n.better-giving-donation-form:where(:not(.alignfull)),\n:where(.is-layout-flex) > .better-giving-donation-form {\n\twidth: 100%;\n}";
			wp_register_style( self::STYLE_HANDLE, false, array(), BETTER_GIVING_PLUGIN_VERSION );
			wp_add_inline_style( self::STYLE_HANDLE, $reservation_css );
		}
		wp_enqueue_style( self::STYLE_HANDLE );
	}

	/**
	 * Returns an escaped notice for staff in editor/preview contexts, and empty string for visitors.
	 *
	 * @param string $message Plain-text diagnostic message.
	 * @param string $action Next step for the editor.
	 * @param string $example Shortcode example.
	 * @return string
	 */
	private function staff_notice( $message, $action = '', $example = '' ) {
		if ( ! $this->is_staff_editor_context() ) {
			return '';
		}

		if ( ! is_admin() ) {
			if ( ! $this->notice_style_registered ) {
				$this->notice_style_registered = true;
				$notice_css                    = '.better-giving-editor-notice { padding: 12px 16px; background: #fcf0f1; color: #1d2327; font-size: 14px; line-height: 1.5; } .better-giving-editor-notice p { margin: 0; }';
				wp_register_style( self::NOTICE_STYLE_HANDLE, false, array(), BETTER_GIVING_PLUGIN_VERSION );
				wp_add_inline_style( self::NOTICE_STYLE_HANDLE, $notice_css );
			}
			// on every render: WordPress drops what a hidden block enqueued in previews too.
			wp_enqueue_style( self::NOTICE_STYLE_HANDLE );
		}

		$html = '<div class="better-giving-editor-notice" role="status"><p>' . esc_html( $message ) . '</p>';
		if ( '' !== $action ) {
			$html .= '<p>' . esc_html( $action ) . '</p>';
		}
		if ( '' !== $example ) {
			$html .= '<code>' . esc_html( $example ) . '</code>';
		}
		return $html . '</div>';
	}

	/**
	 * Determines whether the current request is a staff editor or post preview context.
	 *
	 * @return bool
	 */
	private function is_staff_editor_context() {
		if ( ! current_user_can( 'edit_posts' ) ) {
			return false;
		}

		if ( is_admin() ) {
			return true;
		}

		if ( defined( 'REST_REQUEST' ) && REST_REQUEST ) {
			return true;
		}

		if ( function_exists( 'is_preview' ) && is_preview() ) {
			return true;
		}

		return false;
	}
}
