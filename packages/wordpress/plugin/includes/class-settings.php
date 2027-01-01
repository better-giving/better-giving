<?php
/**
 * Plugin settings: stores and validates the Better Giving site address.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Better_Giving_Settings {

	const OPTION_SITE_URL = 'better_giving_site_url';
	const OPTION_GROUP    = 'better_giving_donation_form_settings';
	const PAGE_SLUG       = 'better-giving-donation-form';

	/**
	 * Registers the Settings -> Better Giving admin menu page.
	 */
	public function register_menu() {
		add_options_page(
			__( 'Better Giving', 'better-giving-donation-form' ),
			__( 'Better Giving', 'better-giving-donation-form' ),
			'manage_options',
			self::PAGE_SLUG,
			array( $this, 'render_page' )
		);
	}

	/**
	 * Registers the single site-address setting and field.
	 */
	public function register_settings() {
		register_setting(
			self::OPTION_GROUP,
			self::OPTION_SITE_URL,
			array(
				'type'              => 'string',
				'sanitize_callback' => array( $this, 'sanitize_site_url_option' ),
				'default'           => '',
			)
		);

		add_settings_section(
			'better_giving_connection_section',
			__( 'Better Giving site', 'better-giving-donation-form' ),
			'__return_false',
			self::PAGE_SLUG
		);

		add_settings_field(
			self::OPTION_SITE_URL,
			__( 'Site address', 'better-giving-donation-form' ),
			array( $this, 'render_site_url_field' ),
			self::PAGE_SLUG,
			'better_giving_connection_section',
			array(
				'label_for' => self::OPTION_SITE_URL,
			)
		);
	}

	/**
	 * Normalizes a site address to a strict http/https origin, or returns empty string if invalid.
	 *
	 * @param mixed $raw Raw user input or saved option value.
	 * @return string Normalized origin (scheme://host[:port]) or empty string.
	 */
	public static function normalize_site_url( $raw ) {
		if ( ! is_string( $raw ) ) {
			return '';
		}

		$trimmed = trim( $raw );
		if ( '' === $trimmed ) {
			return '';
		}

		if ( preg_match( '/[\x00-\x20\x7f]/', $trimmed ) ) {
			return '';
		}

		$parts = wp_parse_url( $trimmed );
		if ( ! is_array( $parts ) || empty( $parts['scheme'] ) || empty( $parts['host'] ) ) {
			return '';
		}

		$scheme = strtolower( $parts['scheme'] );
		if ( 'https' !== $scheme && 'http' !== $scheme ) {
			return '';
		}

		if ( isset( $parts['user'] ) || isset( $parts['pass'] ) ) {
			return '';
		}

		$host = strtolower( $parts['host'] );
		if ( '' === $host || ! preg_match( '/^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])$/i', $host ) ) {
			return '';
		}

		$origin = $scheme . '://' . $host;
		if ( isset( $parts['port'] ) ) {
			$port = (int) $parts['port'];
			if ( $port < 1 || $port > 65535 ) {
				return '';
			}
			$is_default_port = ( 'https' === $scheme && 443 === $port ) || ( 'http' === $scheme && 80 === $port );
			if ( ! $is_default_port ) {
				$origin .= ':' . $port;
			}
		}

		return $origin;
	}

	/**
	 * Sanitizes the site URL option on save and clears the forms cache.
	 *
	 * @param mixed $value Submitted option value.
	 * @return string Validated origin, empty string when cleared, or previous value on error.
	 */
	public function sanitize_site_url_option( $value ) {
		$previous = $this->get_site_url();

		if ( ! is_string( $value ) || '' === trim( $value ) ) {
			if ( '' !== $previous ) {
				Better_Giving_API_Client::clear_cache( $previous );
			}
			return '';
		}

		$normalized = self::normalize_site_url( $value );
		if ( '' === $normalized ) {
			$already_reported = false;
			if ( function_exists( 'get_settings_errors' ) ) {
				foreach ( get_settings_errors( self::OPTION_SITE_URL ) as $err ) {
					if ( isset( $err['code'] ) && 'better_giving_invalid_site_url' === $err['code'] ) {
						$already_reported = true;
						break;
					}
				}
			}
			if ( ! $already_reported ) {
				add_settings_error(
					self::OPTION_SITE_URL,
					'better_giving_invalid_site_url',
					__( 'Enter a valid http:// or https:// site address (for example, https://give.example.org).', 'better-giving-donation-form' ),
					'error'
				);
			}
			return $previous;
		}

		if ( '' !== $previous && $previous !== $normalized ) {
			Better_Giving_API_Client::clear_cache( $previous );
		}
		Better_Giving_API_Client::clear_cache( $normalized );
		return $normalized;
	}

	/**
	 * Returns the saved normalized site origin, or empty string when unset or invalid.
	 *
	 * @return string
	 */
	public function get_site_url() {
		$stored = get_option( self::OPTION_SITE_URL, '' );
		return self::normalize_site_url( $stored );
	}

	// the cached connection error is shared by users with different permissions.
	public function site_address_action( $admin_action ) {
		return current_user_can( 'manage_options' )
			? $admin_action
			: __( 'Ask a site administrator to check the Better Giving site address.', 'better-giving-donation-form' );
	}

	/**
	 * Renders the site address input field.
	 */
	public function render_site_url_field() {
		$site_url    = $this->get_site_url();
		$wp_origin   = self::normalize_site_url( home_url() );
		$description = '' !== $wp_origin
			? sprintf(
				/* translators: %s: current WordPress site origin */
				__( 'Make sure %s is listed under Sites on each form in Better Giving.', 'better-giving-donation-form' ),
				$wp_origin
			)
			: '';
		?>
		<input
			type="url"
			id="<?php echo esc_attr( self::OPTION_SITE_URL ); ?>"
			name="<?php echo esc_attr( self::OPTION_SITE_URL ); ?>"
			value="<?php echo esc_attr( $site_url ); ?>"
			class="regular-text code"
			placeholder="https://give.example.org"
		/>
		<?php if ( '' !== $description ) : ?>
			<p class="description"><?php echo esc_html( $description ); ?></p>
		<?php endif; ?>
		<?php
	}

	/**
	 * Renders the Settings -> Better Giving page.
	 */
	public function render_page() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}

		$site_url = $this->get_site_url();
		?>
		<div class="wrap">
			<h1><?php echo esc_html__( 'Better Giving', 'better-giving-donation-form' ); ?></h1>
			<form method="post" action="options.php">
				<?php
				settings_fields( self::OPTION_GROUP );
				do_settings_sections( self::PAGE_SLUG );
				submit_button( __( 'Save site address', 'better-giving-donation-form' ) );
				?>
			</form>
			<?php $this->render_connection_status( $site_url ); ?>
		</div>
		<?php
	}

	/**
	 * Shows the active forms reachable on the saved site address, or why they could not be loaded.
	 *
	 * @param string $site_url Normalized site origin.
	 */
	private function render_connection_status( $site_url ) {
		if ( '' === $site_url ) {
			return;
		}

		$client = new Better_Giving_API_Client();
		$result = $client->get_forms( $site_url, true );

		if ( empty( $result['ok'] ) ) {
			?>
			<div class="notice notice-error inline">
				<p><?php echo esc_html( $result['message'] ); ?></p>
				<?php if ( ! empty( $result['action'] ) ) : ?>
					<p><?php echo esc_html( $result['action'] ); ?></p>
				<?php endif; ?>
			</div>
			<?php
			return;
		}

		$forms = $result['forms'];
		if ( empty( $forms ) ) {
			?>
			<div class="notice notice-warning inline">
				<p>
					<?php
					echo esc_html(
						sprintf(
							/* translators: %s: configured Better Giving site address */
							__( 'Connected to %s, but no active donation forms were found.', 'better-giving-donation-form' ),
							$site_url
						)
					);
					?>
				</p>
				<p><?php echo esc_html__( 'In Better Giving, open Donation forms and create a form or set an existing form to Active.', 'better-giving-donation-form' ); ?></p>
			</div>
			<?php
			return;
		}

		?>
		<h2><?php echo esc_html__( 'Available forms', 'better-giving-donation-form' ); ?></h2>
		<p>
			<?php
			echo esc_html__( 'Add the Better Giving Donation Form block in the editor and choose a form, or paste its shortcode into the page.', 'better-giving-donation-form' );
			?>
		</p>
		<ul>
			<?php foreach ( $forms as $form ) : ?>
				<li>
					<strong><?php echo esc_html( $form['name'] ); ?></strong>
					<code><?php echo esc_html( '[better_giving_form form="' . $form['id'] . '"]' ); ?></code>
				</li>
			<?php endforeach; ?>
		</ul>
		<?php
	}
}
