<?php
/**
 * Fetches active donation forms from a Better Giving site's public /api/v1/forms endpoint.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Better_Giving_API_Client {

	const CACHE_TTL = 300;
	const FAIL_TTL  = 60;

	/**
	 * Builds the transient key for a normalized site origin.
	 *
	 * @param string $site_url Normalized site origin.
	 * @return string
	 */
	public static function cache_key( $site_url ) {
		return 'better_giving_forms_' . md5( $site_url );
	}

	/**
	 * Builds the short failure-backoff transient key for a normalized site origin.
	 *
	 * @param string $site_url Normalized site origin.
	 * @return string
	 */
	public static function fail_cache_key( $site_url ) {
		return 'better_giving_forms_err_' . md5( $site_url );
	}

	/**
	 * Clears cached forms and failure markers for a site origin.
	 *
	 * @param string $site_url Normalized site origin.
	 */
	public static function clear_cache( $site_url ) {
		$normalized = Better_Giving_Settings::normalize_site_url( $site_url );
		if ( '' !== $normalized ) {
			delete_transient( self::cache_key( $normalized ) );
			delete_transient( self::fail_cache_key( $normalized ) );
		}
	}

	/**
	 * Validates a public Better Giving form identifier.
	 *
	 * @param mixed $form_id Candidate form ID.
	 * @return bool
	 */
	public static function is_valid_form_id( $form_id ) {
		return is_string( $form_id ) && 1 === preg_match( '/\A[A-Za-z0-9_-]+\z/', $form_id );
	}

	/**
	 * Reads active forms from GET {site_url}/api/v1/forms.
	 *
	 * @param string $site_url      Site address.
	 * @param bool   $force_refresh Bypass transient caches when true.
	 * @return array{ok:bool, forms:array<int,array{id:string,name:string}>, code?:string, message?:string, action?:string}
	 */
	public function get_forms( $site_url, $force_refresh = false ) {
		$origin = Better_Giving_Settings::normalize_site_url( $site_url );
		if ( '' === $origin ) {
			return array(
				'ok'      => false,
				'forms'   => array(),
				'code'    => 'missing_site_url',
				'message' => __( 'Set your Better Giving site address in Better Giving under Settings first.', 'better-giving-donation-form' ),
			);
		}

		$key      = self::cache_key( $origin );
		$fail_key = self::fail_cache_key( $origin );

		if ( ! $force_refresh ) {
			$cached = get_transient( $key );
			if ( is_array( $cached ) ) {
				return array(
					'ok'    => true,
					'forms' => $cached,
				);
			}

			$cached_error = get_transient( $fail_key );
			if ( is_array( $cached_error ) && isset( $cached_error['code'], $cached_error['message'] ) ) {
				return array(
					'ok'      => false,
					'forms'   => array(),
					'code'    => (string) $cached_error['code'],
					'message' => (string) $cached_error['message'],
					'action'  => $cached_error['action'] ?? '',
				);
			}
		}

		$endpoint = $origin . '/api/v1/forms';
		$response = wp_safe_remote_get(
			$endpoint,
			array(
				'timeout'     => 10,
				'redirection' => 0,
				'headers'     => array(
					'Accept' => 'application/json',
				),
			)
		);

		if ( is_wp_error( $response ) ) {
			$error = array(
				'code'    => 'unreachable',
				'action'  => __( 'Check the address in Better Giving under Settings.', 'better-giving-donation-form' ),
				'message' => sprintf(
					/* translators: %s: site address */
					__( 'Could not reach %s.', 'better-giving-donation-form' ),
					$origin
				),
			);
			set_transient( $fail_key, $error, self::FAIL_TTL );
			return array( 'ok' => false, 'forms' => array() ) + $error;
		}

		$status = (int) wp_remote_retrieve_response_code( $response );
		if ( in_array( $status, array( 301, 302, 303, 307, 308 ), true ) ) {
			$error = array(
				'code'    => 'redirect',
				'action'  => __( 'Enter the final address in Better Giving under Settings.', 'better-giving-donation-form' ),
				'message' => sprintf(
					/* translators: 1: site address, 2: HTTP status code */
					__( '%1$s redirected with HTTP %2$d.', 'better-giving-donation-form' ),
					$origin,
					$status
				),
			);
			set_transient( $fail_key, $error, self::FAIL_TTL );
			return array( 'ok' => false, 'forms' => array() ) + $error;
		}

		if ( 200 !== $status ) {
			$error = array(
				'code'    => 'http_error',
				'action'  => __( 'Check the address in Better Giving under Settings.', 'better-giving-donation-form' ),
				'message' => sprintf(
					/* translators: 1: site address, 2: HTTP status code */
					__( '%1$s returned HTTP %2$d when loading donation forms.', 'better-giving-donation-form' ),
					$origin,
					$status
				),
			);
			set_transient( $fail_key, $error, self::FAIL_TTL );
			return array( 'ok' => false, 'forms' => array() ) + $error;
		}

		$body       = wp_remote_retrieve_body( $response );
		$data       = json_decode( $body, true );
		$forms_raw  = is_array( $data ) && isset( $data['forms'] ) && is_array( $data['forms'] ) ? $data['forms'] : null;
		$is_indexed = is_array( $forms_raw ) && ( empty( $forms_raw ) || array_keys( $forms_raw ) === range( 0, count( $forms_raw ) - 1 ) );
		if ( ! $is_indexed ) {
			$error = array(
				'code'    => 'invalid_response',
				'action'  => __( 'Check the address in Better Giving under Settings.', 'better-giving-donation-form' ),
				'message' => sprintf(
					/* translators: %s: site address */
					__( '%s did not return a valid Better Giving forms list.', 'better-giving-donation-form' ),
					$origin
				),
			);
			set_transient( $fail_key, $error, self::FAIL_TTL );
			return array( 'ok' => false, 'forms' => array() ) + $error;
		}

		$forms = self::parse_forms_list( $forms_raw );
		delete_transient( $fail_key );
		set_transient( $key, $forms, self::CACHE_TTL );

		return array(
			'ok'    => true,
			'forms' => $forms,
		);
	}

	/**
	 * Validates and cleans raw form entries from the API response.
	 *
	 * @param array<int,mixed> $raw_forms Raw decoded forms array.
	 * @return array<int,array{id:string,name:string}>
	 */
	public static function parse_forms_list( $raw_forms ) {
		$clean = array();
		foreach ( $raw_forms as $item ) {
			if ( ! is_array( $item ) ) {
				continue;
			}
			$id   = isset( $item['id'] ) && is_string( $item['id'] ) ? trim( $item['id'] ) : '';
			$name = isset( $item['name'] ) && is_string( $item['name'] ) ? trim( preg_replace( '/[\x00-\x1f\x7f]/', '', $item['name'] ) ) : '';
			if ( '' === $id || '' === $name || ! self::is_valid_form_id( $id ) ) {
				continue;
			}
			$clean[] = array(
				'id'   => $id,
				'name' => $name,
			);
		}
		return $clean;
	}

	/**
	 * A saved ID never becomes a name, even when its form is gone.
	 *
	 * @param array<int,array{id:string,name:string}> $forms Active list.
	 * @param string $id Saved form ID.
	 * @return array{id:string,name:string}|null
	 */
	public static function find_by_id( $forms, $id ) {
		foreach ( $forms as $form ) {
			if ( $form['id'] === $id ) {
				return $form;
			}
		}
		return null;
	}

	/**
	 * WordPress can encode ampersands in both shortcode and block attributes
	 * on save. If both spellings exist, only an ID identifies the form safely.
	 *
	 * @param array<int,array{id:string,name:string}> $forms Active list.
	 * @param string $name Saved form name.
	 * @return array{id:string,name:string}|WP_Error|null
	 */
	public static function find_by_name( $forms, $name ) {
		$names  = array( $name, trim( html_entity_decode( $name, ENT_QUOTES | ENT_HTML5, 'UTF-8' ) ) );
		$lower  = static function ( $value ) {
			return function_exists( 'mb_strtolower' ) ? mb_strtolower( $value, 'UTF-8' ) : strtolower( $value );
		};
		$folded = array_map( $lower, $names );
		$exact  = array();
		$other  = array();
		foreach ( $forms as $form ) {
			if ( in_array( $form['name'], $names, true ) ) {
				$exact[] = $form;
			} elseif ( in_array( $lower( $form['name'] ), $folded, true ) ) {
				$other[] = $form;
			}
		}

		$matches = $exact ?: $other;
		if ( count( $matches ) > 1 ) {
			return new WP_Error(
				'ambiguous_form',
				sprintf(
					/* translators: %s: donation form name */
					__( 'More than one active form matches "%s".', 'better-giving-donation-form' ),
					$name
				)
			);
		}
		return $matches[0] ?? null;
	}
}
