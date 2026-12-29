<?php
/**
 * Self-contained PHP unit tests for the Better Giving Donation Form WordPress plugin.
 *
 * Exercises bootstrap hooks, uninstall cleanup (single-site and multisite), URL sanitization,
 * escaping, Settings API wiring, API client caching and error paths, REST routes and payloads,
 * block and shortcode rendering, head pre-enqueueing, and staff-vs-visitor error handling against
 * real PHP.
 */

define( 'ABSPATH', __DIR__ . '/' );

class WP_Error {
	public $code;
	public $message;
	public function __construct( $code, $message ) {
		$this->code    = $code;
		$this->message = $message;
	}
	public function get_error_message() {
		return $this->message;
	}
}

class WP_REST_Request {
	private $params;
	public function __construct( $params = array() ) {
		$this->params = $params;
	}
	public function get_param( $key ) {
		return isset( $this->params[ $key ] ) ? $this->params[ $key ] : null;
	}
}

class WP_Block_Supports {
	public static $block_to_render = null;
}

$GLOBALS['wp_test_state'] = array();

function wp_test_reset() {
	WP_Block_Supports::$block_to_render = null;
	$GLOBALS['wp_test_state']           = array(
		'options'             => array(),
		'transients'          => array(),
		'transient_ttls'      => array(),
		'settings_errors'     => array(),
		'options_pages'       => array(),
		'registered_settings' => array(),
		'settings_sections'   => array(),
		'settings_fields'     => array(),
		'enqueued_scripts'    => array(),
		'registered_scripts'  => array(),
		'inline_scripts'      => array(),
		'enqueued_styles'     => array(),
		'inline_styles'       => array(),
		'actions'             => array(),
		'filters'             => array(),
		'shortcodes'          => array(),
		'blocks'              => array(),
		'rest_routes'         => array(),
		'remote_get'          => null,
		'remote_calls'        => 0,
		'last_remote_request' => null,
		'can_edit_posts'      => false,
		'can_manage_options'  => false,
		'is_admin'            => false,
		'is_preview'          => false,
		'is_singular'         => false,
		'queried_object'      => null,
		'home_url'            => 'https://charity.example.org',
		'is_multisite'        => false,
		'current_blog_id'     => 1,
		'blog_stack'          => array(),
		'blog_options'        => array(),
		'blog_transients'     => array(),
		'get_sites_args'      => null,
		'site_ids'            => array(),
	);
}

wp_test_reset();

function __( $text, $domain = '' ) {
	return $text;
}
function _n( $single, $plural, $number, $domain = '' ) {
	return 1 === (int) $number ? $single : $plural;
}
function esc_html( $text ) {
	return htmlspecialchars( (string) $text, ENT_QUOTES, 'UTF-8' );
}
function esc_html__( $text, $domain = '' ) {
	return esc_html( $text );
}
function esc_attr( $text ) {
	return htmlspecialchars( (string) $text, ENT_QUOTES, 'UTF-8' );
}
function esc_url_raw( $url ) {
	$url = trim( (string) $url );
	if ( ! preg_match( '#^https?://#i', $url ) ) {
		return '';
	}
	return $url;
}
function esc_url( $url ) {
	return htmlspecialchars( esc_url_raw( $url ), ENT_QUOTES, 'UTF-8' );
}
function wp_parse_url( $url ) {
	return parse_url( $url );
}
function wp_json_encode( $data, $flags = 0 ) {
	return json_encode( $data, $flags );
}
function plugin_dir_path( $file ) {
	return dirname( $file ) . '/';
}
function plugin_dir_url( $file ) {
	return 'https://charity.example.org/wp-content/plugins/better-giving-donation-form/';
}
function plugin_basename( $file ) {
	return 'better-giving-donation-form/' . basename( $file );
}
function admin_url( $path = '' ) {
	return 'https://charity.example.org/wp-admin/' . ltrim( $path, '/' );
}
function home_url( $path = '' ) {
	return $GLOBALS['wp_test_state']['home_url'] . $path;
}
function add_action( $hook, $callback, $priority = 10, $accepted_args = 1 ) {
	$GLOBALS['wp_test_state']['actions'][ $hook ][] = $callback;
}
function add_filter( $hook, $callback, $priority = 10, $accepted_args = 1 ) {
	$GLOBALS['wp_test_state']['filters'][ $hook ][] = $callback;
}
function add_shortcode( $tag, $callback ) {
	$GLOBALS['wp_test_state']['shortcodes'][ $tag ] = $callback;
}
function register_block_type( $block_type, $args = array() ) {
	$GLOBALS['wp_test_state']['blocks'][ $block_type ] = $args;
	$meta_file                                         = rtrim( $block_type, '/' ) . '/block.json';
	if ( is_file( $meta_file ) ) {
		$meta = json_decode( file_get_contents( $meta_file ), true );
		if ( is_array( $meta ) && ! empty( $meta['name'] ) && ! empty( $meta['editorScript'] ) ) {
			$handle     = str_replace( '/', '-', $meta['name'] ) . '-editor-script';
			$rel_script = preg_replace( '#^file:\./#', '', $meta['editorScript'] );
			$asset_path = rtrim( $block_type, '/' ) . '/' . preg_replace( '/\.js$/', '.asset.php', $rel_script );
			$asset      = is_file( $asset_path ) ? require $asset_path : array();
			wp_register_script(
				$handle,
				$meta['editorScript'],
				isset( $asset['dependencies'] ) ? $asset['dependencies'] : array(),
				isset( $asset['version'] ) ? $asset['version'] : false
			);
		}
	}
}
function register_rest_route( $namespace, $route, $args = array() ) {
	$GLOBALS['wp_test_state']['rest_routes'][ $namespace . $route ] = $args;
}
function add_options_page( $page_title, $menu_title, $capability, $menu_slug, $callback ) {
	$GLOBALS['wp_test_state']['options_pages'][ $menu_slug ] = array(
		'page_title' => $page_title,
		'menu_title' => $menu_title,
		'capability' => $capability,
		'callback'   => $callback,
	);
}
function register_setting( $group, $name, $args = array() ) {
	$GLOBALS['wp_test_state']['registered_settings'][ $name ] = array(
		'group' => $group,
		'args'  => $args,
	);
}
function add_settings_section( $id, $title, $callback, $page ) {
	$GLOBALS['wp_test_state']['settings_sections'][ $id ] = array(
		'title'    => $title,
		'callback' => $callback,
		'page'     => $page,
	);
}
function add_settings_field( $id, $title, $callback, $page, $section, $args = array() ) {
	$GLOBALS['wp_test_state']['settings_fields'][ $id ] = array(
		'title'    => $title,
		'callback' => $callback,
		'page'     => $page,
		'section'  => $section,
		'args'     => $args,
	);
}
function settings_fields( $group ) {
	echo '<input type="hidden" name="option_page" value="' . esc_attr( $group ) . '" />';
}
function do_settings_sections( $page ) {
	echo '<div data-settings-section="' . esc_attr( $page ) . '"></div>';
}
function submit_button( $text = '' ) {
	echo '<button type="submit">' . esc_html( $text ) . '</button>';
}
function get_option( $name, $default = false ) {
	if ( $GLOBALS['wp_test_state']['is_multisite'] ) {
		$blog_id = $GLOBALS['wp_test_state']['current_blog_id'];
		return isset( $GLOBALS['wp_test_state']['blog_options'][ $blog_id ] ) &&
			array_key_exists( $name, $GLOBALS['wp_test_state']['blog_options'][ $blog_id ] )
			? $GLOBALS['wp_test_state']['blog_options'][ $blog_id ][ $name ]
			: $default;
	}
	return array_key_exists( $name, $GLOBALS['wp_test_state']['options'] )
		? $GLOBALS['wp_test_state']['options'][ $name ]
		: $default;
}
function update_option( $name, $value ) {
	if ( $GLOBALS['wp_test_state']['is_multisite'] ) {
		$blog_id = $GLOBALS['wp_test_state']['current_blog_id'];
		$GLOBALS['wp_test_state']['blog_options'][ $blog_id ][ $name ] = $value;
		return;
	}
	$GLOBALS['wp_test_state']['options'][ $name ] = $value;
}
function delete_option( $name ) {
	if ( $GLOBALS['wp_test_state']['is_multisite'] ) {
		$blog_id = $GLOBALS['wp_test_state']['current_blog_id'];
		unset( $GLOBALS['wp_test_state']['blog_options'][ $blog_id ][ $name ] );
		return;
	}
	unset( $GLOBALS['wp_test_state']['options'][ $name ] );
}
function get_transient( $key ) {
	if ( $GLOBALS['wp_test_state']['is_multisite'] ) {
		$blog_id = $GLOBALS['wp_test_state']['current_blog_id'];
		return isset( $GLOBALS['wp_test_state']['blog_transients'][ $blog_id ] ) &&
			array_key_exists( $key, $GLOBALS['wp_test_state']['blog_transients'][ $blog_id ] )
			? $GLOBALS['wp_test_state']['blog_transients'][ $blog_id ][ $key ]
			: false;
	}
	return array_key_exists( $key, $GLOBALS['wp_test_state']['transients'] )
		? $GLOBALS['wp_test_state']['transients'][ $key ]
		: false;
}
function set_transient( $key, $value, $ttl ) {
	if ( $GLOBALS['wp_test_state']['is_multisite'] ) {
		$blog_id = $GLOBALS['wp_test_state']['current_blog_id'];
		$GLOBALS['wp_test_state']['blog_transients'][ $blog_id ][ $key ] = $value;
		return;
	}
	$GLOBALS['wp_test_state']['transients'][ $key ]     = $value;
	$GLOBALS['wp_test_state']['transient_ttls'][ $key ] = $ttl;
}
function delete_transient( $key ) {
	if ( $GLOBALS['wp_test_state']['is_multisite'] ) {
		$blog_id = $GLOBALS['wp_test_state']['current_blog_id'];
		unset( $GLOBALS['wp_test_state']['blog_transients'][ $blog_id ][ $key ] );
		return;
	}
	unset( $GLOBALS['wp_test_state']['transients'][ $key ] );
}
function add_settings_error( $setting, $code, $message, $type = 'error' ) {
	$GLOBALS['wp_test_state']['settings_errors'][] = array(
		'setting' => $setting,
		'code'    => $code,
		'message' => $message,
		'type'    => $type,
	);
}
function get_settings_errors( $setting = '' ) {
	if ( '' === $setting ) {
		return $GLOBALS['wp_test_state']['settings_errors'];
	}
	return array_values(
		array_filter(
			$GLOBALS['wp_test_state']['settings_errors'],
			function ( $err ) use ( $setting ) {
				return isset( $err['setting'] ) && $err['setting'] === $setting;
			}
		)
	);
}
function is_wp_error( $thing ) {
	return $thing instanceof WP_Error;
}
function wp_safe_remote_get( $url, $args = array() ) {
	$GLOBALS['wp_test_state']['remote_calls']       += 1;
	$GLOBALS['wp_test_state']['last_remote_request'] = array(
		'url'  => $url,
		'args' => $args,
	);
	$handler                                         = $GLOBALS['wp_test_state']['remote_get'];
	if ( is_callable( $handler ) ) {
		return $handler( $url, $args );
	}
	return new WP_Error( 'http_request_failed', 'No mock configured' );
}
function wp_remote_retrieve_response_code( $response ) {
	return is_array( $response ) && isset( $response['code'] ) ? $response['code'] : 0;
}
function wp_remote_retrieve_body( $response ) {
	return is_array( $response ) && isset( $response['body'] ) ? $response['body'] : '';
}
function shortcode_atts( $pairs, $atts, $shortcode = '' ) {
	$atts = (array) $atts;
	$out  = array();
	foreach ( $pairs as $name => $default ) {
		$out[ $name ] = array_key_exists( $name, $atts ) ? $atts[ $name ] : $default;
	}
	return $out;
}
function wp_register_script( $handle, $src, $deps = array(), $ver = false, $args = array() ) {
	$GLOBALS['wp_test_state']['registered_scripts'][ $handle ] = array(
		'src'  => $src,
		'ver'  => $ver,
		'args' => $args,
	);
}
function wp_enqueue_script( $handle ) {
	$GLOBALS['wp_test_state']['enqueued_scripts'][] = $handle;
}
function wp_add_inline_script( $handle, $data, $position = 'after' ) {
	if ( ! isset( $GLOBALS['wp_test_state']['registered_scripts'][ $handle ] ) ) {
		return false;
	}
	$GLOBALS['wp_test_state']['inline_scripts'][ $handle ] = array(
		'data'     => $data,
		'position' => $position,
	);
	return true;
}
function wp_register_style( $handle, $src, $deps = array(), $ver = false ) {}
function wp_enqueue_style( $handle ) {
	$GLOBALS['wp_test_state']['enqueued_styles'][] = $handle;
}
function wp_add_inline_style( $handle, $data ) {
	$GLOBALS['wp_test_state']['inline_styles'][ $handle ] = $data;
}
function current_user_can( $cap ) {
	if ( 'edit_posts' === $cap ) {
		return (bool) $GLOBALS['wp_test_state']['can_edit_posts'];
	}
	if ( 'manage_options' === $cap ) {
		return (bool) $GLOBALS['wp_test_state']['can_manage_options'];
	}
	return false;
}
function is_admin() {
	return (bool) $GLOBALS['wp_test_state']['is_admin'];
}
function is_preview() {
	return (bool) $GLOBALS['wp_test_state']['is_preview'];
}
function is_singular() {
	return (bool) $GLOBALS['wp_test_state']['is_singular'];
}
function get_queried_object() {
	return $GLOBALS['wp_test_state']['queried_object'];
}
function has_block( $block_name, $post = null ) {
	return is_object( $post ) && false !== strpos( $post->post_content, '<!-- wp:' . $block_name );
}
function has_shortcode( $content, $tag ) {
	return false !== strpos( $content, '[' . $tag );
}
function get_block_wrapper_attributes( $extra = array() ) {
	$cls = isset( $extra['class'] ) ? 'wp-block-better-giving-donation-form ' . $extra['class'] : 'wp-block-better-giving-donation-form';
	return 'class="' . esc_attr( $cls ) . '"';
}
function rest_ensure_response( $data ) {
	return $data;
}
function is_multisite() {
	return (bool) $GLOBALS['wp_test_state']['is_multisite'];
}
function get_sites( $args = array() ) {
	$GLOBALS['wp_test_state']['get_sites_args'] = $args;
	return $GLOBALS['wp_test_state']['site_ids'];
}
function switch_to_blog( $blog_id ) {
	$GLOBALS['wp_test_state']['blog_stack'][]   = $GLOBALS['wp_test_state']['current_blog_id'];
	$GLOBALS['wp_test_state']['current_blog_id'] = (int) $blog_id;
}
function restore_current_blog() {
	$prev = array_pop( $GLOBALS['wp_test_state']['blog_stack'] );
	if ( null !== $prev ) {
		$GLOBALS['wp_test_state']['current_blog_id'] = $prev;
	}
}

$plugin_root = dirname( dirname( __DIR__ ) ) . '/plugin';
require_once $plugin_root . '/better-giving-donation-form.php';

$failures = 0;
$passed   = 0;

function test_err( $line ) {
	if ( defined( 'STDERR' ) ) {
		fwrite( STDERR, $line );
	} else {
		echo $line;
	}
}

function assert_true( $condition, $label ) {
	global $failures, $passed;
	if ( $condition ) {
		$passed += 1;
	} else {
		$failures += 1;
		test_err( "FAIL: {$label}\n" );
	}
}

function assert_same( $expected, $actual, $label ) {
	global $failures, $passed;
	if ( $expected === $actual ) {
		$passed += 1;
	} else {
		$failures += 1;
		test_err(
			"FAIL: {$label}\n  expected: " . var_export( $expected, true ) . "\n  actual:   " . var_export( $actual, true ) . "\n"
		);
	}
}

// 1. bootstrap registration, block.json handle contract, editor inline script escaping, action link.
assert_true( ! empty( $GLOBALS['wp_test_state']['actions']['init'] ), 'registers init hook' );
assert_true( ! empty( $GLOBALS['wp_test_state']['actions']['wp_enqueue_scripts'] ), 'registers wp_enqueue_scripts head hook' );
assert_true( ! empty( $GLOBALS['wp_test_state']['actions']['rest_api_init'] ), 'registers rest_api_init hook' );
foreach ( $GLOBALS['wp_test_state']['actions']['init'] as $cb ) {
	$cb();
}
assert_true( isset( $GLOBALS['wp_test_state']['shortcodes']['better_giving_form'] ), 'registers better_giving_form shortcode on init' );
assert_true( isset( $GLOBALS['wp_test_state']['blocks'][ $plugin_root . '/blocks/donation-form' ] ), 'registers block metadata dir on init' );
assert_true( isset( $GLOBALS['wp_test_state']['registered_scripts']['better-giving-donation-form-editor-script'] ), 'block.json registers matching editor script handle' );

update_option( Better_Giving_Settings::OPTION_SITE_URL, 'https://give.example.org' );
$GLOBALS['wp_test_state']['can_manage_options'] = true;
foreach ( $GLOBALS['wp_test_state']['actions']['enqueue_block_editor_assets'] as $cb ) {
	$cb();
}
$inline = $GLOBALS['wp_test_state']['inline_scripts']['better-giving-donation-form-editor-script'];
assert_same( 'before', $inline['position'], 'injects editor config before registered block.json editor script' );
assert_true( false !== strpos( $inline['data'], 'https:\/\/give.example.org' ), 'encodes siteUrl into editor config' );
assert_true( false !== strpos( $inline['data'], '"canManageSettings":true' ), 'includes manage_options flag in editor config' );
$links_filter = $GLOBALS['wp_test_state']['filters']['plugin_action_links_better-giving-donation-form/better-giving-donation-form.php'][0];
$links        = $links_filter( array( '<a>Deactivate</a>' ) );
assert_true( false !== strpos( $links[0], 'options-general.php?page=better-giving-donation-form' ), 'prepends Settings action link on Plugins screen' );

// 2. site URL normalization, sanitization, duplicate-error deduplication, Settings API wiring, and page states.
wp_test_reset();
assert_same( 'https://give.example.org', Better_Giving_Settings::normalize_site_url( 'https://Give.Example.ORG/admin?a=1#top' ), 'normalizes https origin and strips path/query' );
assert_same( 'https://give.example.org', Better_Giving_Settings::normalize_site_url( 'https://give.example.org:443/' ), 'strips default https port' );
assert_same( 'http://give.example.org', Better_Giving_Settings::normalize_site_url( 'http://give.example.org:80/' ), 'strips default http port' );
assert_same( 'http://127.0.0.1:5321', Better_Giving_Settings::normalize_site_url( 'http://127.0.0.1:5321/' ), 'keeps non-default http port' );
assert_same( 'https://[::1]:8443', Better_Giving_Settings::normalize_site_url( 'https://[::1]:8443/path' ), 'supports IPv6 host with port' );
assert_same( '', Better_Giving_Settings::normalize_site_url( 'https://give.example.org:99999' ), 'rejects out-of-range port' );
assert_same( '', Better_Giving_Settings::normalize_site_url( 'javascript:alert(1)' ), 'rejects javascript: scheme' );
assert_same( '', Better_Giving_Settings::normalize_site_url( 'data:text/html,<script>alert(1)</script>' ), 'rejects data: scheme' );
assert_same( '', Better_Giving_Settings::normalize_site_url( 'ftp://give.example.org' ), 'rejects ftp: scheme' );
assert_same( '', Better_Giving_Settings::normalize_site_url( '//give.example.org' ), 'rejects protocol-relative URL' );
assert_same( '', Better_Giving_Settings::normalize_site_url( 'https://user:pass@give.example.org' ), 'rejects URLs with credentials' );
assert_same( 'https://give.example.org', Better_Giving_Settings::normalize_site_url( '  https://give.example.org  ' ), 'trims outer whitespace' );
assert_same( '', Better_Giving_Settings::normalize_site_url( "https://give.example.org/\nfoo" ), 'rejects control characters inside trimmed value' );

$settings = new Better_Giving_Settings();
$settings->register_menu();
assert_same( 'manage_options', $GLOBALS['wp_test_state']['options_pages'][ Better_Giving_Settings::PAGE_SLUG ]['capability'], 'registers Settings menu page under manage_options' );
$settings->register_settings();
$registered_setting = $GLOBALS['wp_test_state']['registered_settings'][ Better_Giving_Settings::OPTION_SITE_URL ];
assert_same( Better_Giving_Settings::OPTION_GROUP, $registered_setting['group'], 'registers site URL setting in plugin option group' );
assert_same( array( $settings, 'sanitize_site_url_option' ), $registered_setting['args']['sanitize_callback'], 'wires site URL sanitize callback on register_setting' );
assert_same( '', $registered_setting['args']['default'], 'defaults site URL setting to empty string' );
assert_true( isset( $GLOBALS['wp_test_state']['settings_sections']['better_giving_connection_section'] ), 'registers connection settings section' );
assert_same( Better_Giving_Settings::PAGE_SLUG, $GLOBALS['wp_test_state']['settings_fields'][ Better_Giving_Settings::OPTION_SITE_URL ]['page'], 'registers site URL field on settings page' );

update_option( Better_Giving_Settings::OPTION_SITE_URL, 'https://give.example.org' );
set_transient( Better_Giving_API_Client::cache_key( 'https://give.example.org' ), array( array( 'id' => 'frm_1', 'name' => 'One' ) ), 60 );
$kept = $settings->sanitize_site_url_option( 'javascript:alert(1)' );
assert_same( 'https://give.example.org', $kept, 'preserves previous valid site URL on invalid save' );
$settings->sanitize_site_url_option( 'javascript:alert(2)' );
assert_same( 1, count( $GLOBALS['wp_test_state']['settings_errors'] ), 'deduplicates invalid-URL settings error across repeated sanitize calls' );
assert_true( false !== get_transient( Better_Giving_API_Client::cache_key( 'https://give.example.org' ) ), 'does not clear working cache when invalid URL is rejected' );
assert_same( 'https://other.example.org', $settings->sanitize_site_url_option( 'https://other.example.org' ), 'accepts new valid URL' );
assert_same( false, get_transient( Better_Giving_API_Client::cache_key( 'https://give.example.org' ) ), 'clears previous site cache after valid URL change' );
assert_same( '', $settings->sanitize_site_url_option( '   ' ), 'allows clearing the site URL' );

// site URL input field renders saved value and current WordPress origin guidance.
update_option( Better_Giving_Settings::OPTION_SITE_URL, 'https://give.example.org' );
ob_start();
$settings->render_site_url_field();
$field_html = ob_get_clean();
assert_true( false !== strpos( $field_html, 'value="https://give.example.org"' ), 'renders saved site URL in settings input' );
assert_true( false !== strpos( $field_html, 'https://charity.example.org is listed under Sites' ), 'shows current WordPress origin in Sites help text' );

$GLOBALS['wp_test_state']['home_url'] = '';
ob_start();
$settings->render_site_url_field();
$field_no_origin = ob_get_clean();
assert_true( false === strpos( $field_no_origin, 'listed under Sites' ), 'omits Sites origin hint when home_url is invalid' );

// settings page capability gate, escaping, and safe shortcode formatting for quotes/duplicates.
wp_test_reset();
update_option( Better_Giving_Settings::OPTION_SITE_URL, 'https://give.example.org' );
$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array(
		'code' => 200,
		'body' => json_encode(
			array(
				'forms' => array(
					array( 'id' => 'frm_clean', 'name' => 'General Fund' ),
					array( 'id' => 'frm_quoted', 'name' => 'Give "Big" [Now] <script>' ),
					array( 'id' => 'frm_dup1', 'name' => 'Spring Drive' ),
					array( 'id' => 'frm_dup2', 'name' => 'spring drive' ),
				),
			)
		),
	);
};
ob_start();
$settings->render_page();
assert_same( '', ob_get_clean(), 'Settings page renders nothing without manage_options' );

$GLOBALS['wp_test_state']['can_manage_options'] = true;
ob_start();
$settings->render_page();
$page_html = ob_get_clean();
assert_true( false !== strpos( $page_html, '4 active forms available' ), 'shows active form count on Settings page' );
assert_true( false !== strpos( $page_html, '[better_giving_form form=&quot;General Fund&quot;]' ), 'shows name shortcode when unique and safe' );
assert_true( false !== strpos( $page_html, '[better_giving_form form=&quot;frm_quoted&quot;]' ), 'falls back to ID shortcode when name contains quotes or brackets' );
assert_true( false !== strpos( $page_html, '[better_giving_form form=&quot;frm_dup1&quot;]' ), 'falls back to ID shortcode when duplicate names exist' );
assert_true( false === strpos( $page_html, '<script>' ), 'escapes HTML in Settings page form names' );

// settings page singular count, empty-forms warning, and unreachable error detail.
$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array(
		'code' => 200,
		'body' => json_encode( array( 'forms' => array( array( 'id' => 'frm_only', 'name' => 'General Fund' ) ) ) ),
	);
};
ob_start();
$settings->render_page();
assert_true( false !== strpos( ob_get_clean(), '1 active form available' ), 'uses singular wording when exactly 1 form exists' );

$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array( 'code' => 200, 'body' => json_encode( array( 'forms' => array() ) ) );
};
ob_start();
$settings->render_page();
$empty_page_html = ob_get_clean();
assert_true( false !== strpos( $empty_page_html, 'notice-warning' ), 'renders warning notice when connected site has no active forms' );
assert_true( false !== strpos( $empty_page_html, 'no active donation forms were found' ), 'explains how to publish a form when none are active' );

$GLOBALS['wp_test_state']['remote_get'] = function () {
	return new WP_Error( 'http_request_failed', 'timed out' );
};
ob_start();
$settings->render_page();
$err_page_html = ob_get_clean();
assert_true( false !== strpos( $err_page_html, 'notice-error' ), 'renders error notice on Settings page when site is unreachable' );
assert_true( false !== strpos( $err_page_html, 'Could not reach https://give.example.org.' ), 'shows safe unreachable guidance on Settings page' );

// 3. API client caching, redirect rejection, error handling, failure backoff, force_refresh, and lookup priority.
wp_test_reset();
$client = new Better_Giving_API_Client();
$no_url = $client->get_forms( '' );
assert_same( 'missing_site_url', $no_url['code'], 'reports missing_site_url when site URL is empty' );
assert_same( false, Better_Giving_API_Client::is_valid_form_id( "frm_1\n" ), 'rejects form IDs with trailing newline' );

$GLOBALS['wp_test_state']['remote_get'] = function () {
	return new WP_Error( 'http_request_failed', 'internal dns failure' );
};
$err1 = $client->get_forms( 'https://down.example.org' );
$err2 = $client->get_forms( 'https://down.example.org' );
assert_same( 'unreachable', $err1['code'], 'reports unreachable on WP_Error' );
assert_same( 'https://down.example.org/api/v1/forms', $GLOBALS['wp_test_state']['last_remote_request']['url'], 'requests /api/v1/forms on configured origin' );
assert_same( 0, $GLOBALS['wp_test_state']['last_remote_request']['args']['redirection'], 'disables redirects so http-to-https does not silently pass' );
assert_same( 'application/json', $GLOBALS['wp_test_state']['last_remote_request']['args']['headers']['Accept'], 'sends Accept application/json header' );
assert_true( false === strpos( $err1['message'], 'internal dns failure' ), 'does not expose raw transport details in shared error message' );
assert_same( Better_Giving_API_Client::FAIL_TTL, $GLOBALS['wp_test_state']['transient_ttls'][ Better_Giving_API_Client::fail_cache_key( 'https://down.example.org' ) ], 'stores failure marker with FAIL_TTL' );
assert_same( 1, $GLOBALS['wp_test_state']['remote_calls'], 'caches failure marker to avoid hammering unreachable site' );
assert_same( 'unreachable', $err2['code'], 'returns cached failure within backoff window' );

$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array( 'code' => 301, 'body' => '' );
};
$redirect_err = $client->get_forms( 'http://down.example.org', true );
assert_same( 'redirect', $redirect_err['code'], 'rejects HTTP redirects so mixed-content http URLs cannot connect' );
assert_true( false !== strpos( $redirect_err['message'], 'final https:// address' ), 'guides staff to enter the final https:// address on redirect' );

$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array( 'code' => 502, 'body' => 'bad gateway' );
};
$http_err = $client->get_forms( 'https://down.example.org', true );
assert_same( 'http_error', $http_err['code'], 'bypasses failure cache on force_refresh and reports http_error' );

$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array( 'code' => 200, 'body' => 'not json' );
};
$bad_json = $client->get_forms( 'https://down.example.org', true );
assert_same( 'invalid_response', $bad_json['code'], 'reports invalid_response on malformed JSON' );

$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array(
		'code' => 200,
		'body' => json_encode( array( 'forms' => array( 'a' => array( 'id' => 'frm_1', 'name' => 'Map' ) ) ) ),
	);
};
$object_map = $client->get_forms( 'https://down.example.org', true );
assert_same( 'invalid_response', $object_map['code'], 'rejects JSON object maps instead of indexed forms lists' );

$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array(
		'code' => 200,
		'body' => json_encode( array( 'forms' => array( array( 'id' => 'frm_ok', 'name' => 'Recovered' ) ) ) ),
	);
};
$recovered = $client->get_forms( 'https://down.example.org', true );
assert_true( $recovered['ok'], 'recovers on force_refresh once upstream succeeds' );
assert_same( false, get_transient( Better_Giving_API_Client::fail_cache_key( 'https://down.example.org' ) ), 'clears failure backoff transient on recovery' );
assert_same( Better_Giving_API_Client::CACHE_TTL, $GLOBALS['wp_test_state']['transient_ttls'][ Better_Giving_API_Client::cache_key( 'https://down.example.org' ) ], 'stores forms list with CACHE_TTL' );

$GLOBALS['wp_test_state']['remote_calls'] = 0;
$GLOBALS['wp_test_state']['remote_get']   = function () {
	return array(
		'code' => 200,
		'body' => json_encode(
			array(
				'forms' => array(
					array( 'id' => 'frm_general', 'name' => "General\x07 Fund" ),
					array( 'id' => 'frm_bad"><script>', 'name' => 'Injected' ),
					array( 'id' => 'frm_lower', 'name' => 'annual appeal' ),
					array( 'id' => 'frm_exact', 'name' => 'Annual Appeal' ),
				),
			)
		),
	);
};
$res1 = $client->get_forms( 'https://give.example.org' );
$res2 = $client->get_forms( 'https://give.example.org' );
assert_true( $res1['ok'], 'loads valid forms list' );
assert_same( 3, count( $res1['forms'] ), 'drops malformed form IDs containing unsafe characters' );
assert_same( 'General Fund', $res1['forms'][0]['name'], 'strips ASCII control characters from form names' );
assert_same( 1, $GLOBALS['wp_test_state']['remote_calls'], 'caches valid forms list between calls' );
assert_same( 'frm_general', Better_Giving_API_Client::find_form( $res1['forms'], 'general fund' )['id'], 'matches form by case-insensitive name' );
assert_same( 'frm_exact', Better_Giving_API_Client::find_form( $res1['forms'], 'Annual Appeal' )['id'], 'prefers exact-case name match over earlier case-insensitive match' );
assert_same( 'frm_lower', Better_Giving_API_Client::find_form( $res1['forms'], 'frm_lower' )['id'], 'matches form by exact ID' );

// 4. renderer: head reservation CSS pre-enqueue, valid shortcode/block, stale formId fallback, block resilience, visitor vs staff notices.
wp_test_reset();
update_option( Better_Giving_Settings::OPTION_SITE_URL, 'https://give.example.org' );
$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array(
		'code' => 200,
		'body' => json_encode(
			array(
				'forms' => array(
					array( 'id' => 'frm_general', 'name' => 'General Fund' ),
				),
			)
		),
	);
};

// non-singular and posts without the block/shortcode enqueue nothing in <head>.
$head_renderer = new Better_Giving_Renderer( new Better_Giving_Settings(), new Better_Giving_API_Client() );
$GLOBALS['wp_test_state']['is_singular']    = false;
$GLOBALS['wp_test_state']['queried_object'] = (object) array( 'post_content' => '[better_giving_form form="General Fund"]' );
$head_renderer->maybe_enqueue_head_assets();
assert_same( 0, count( $GLOBALS['wp_test_state']['enqueued_styles'] ), 'does not pre-enqueue reservation CSS on non-singular pages' );

$GLOBALS['wp_test_state']['is_singular']    = true;
$GLOBALS['wp_test_state']['queried_object'] = (object) array( 'post_content' => '<p>Plain article</p>' );
$head_renderer->maybe_enqueue_head_assets();
assert_same( 0, count( $GLOBALS['wp_test_state']['enqueued_styles'] ), 'does not pre-enqueue reservation CSS when post has neither block nor shortcode' );

// singular post with shortcode pre-enqueues only reservation CSS (never embed.js).
$GLOBALS['wp_test_state']['queried_object'] = (object) array( 'post_content' => '[better_giving_form form="General Fund"]' );
$head_renderer->maybe_enqueue_head_assets();
assert_same( 1, count( $GLOBALS['wp_test_state']['enqueued_styles'] ), 'pre-enqueues reservation CSS in head for singular post containing shortcode' );
assert_same( 0, count( $GLOBALS['wp_test_state']['enqueued_scripts'] ), 'defers embed.js until a valid form actually renders' );

// singular post with block also pre-enqueues reservation CSS only, then shortcode renders and enqueues embed.js once.
wp_test_reset();
update_option( Better_Giving_Settings::OPTION_SITE_URL, 'https://give.example.org' );
$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array(
		'code' => 200,
		'body' => json_encode(
			array(
				'forms' => array(
					array( 'id' => 'frm_general', 'name' => 'General Fund' ),
				),
			)
		),
	);
};
$renderer                                   = new Better_Giving_Renderer( new Better_Giving_Settings(), new Better_Giving_API_Client() );
$GLOBALS['wp_test_state']['is_singular']    = true;
$GLOBALS['wp_test_state']['queried_object'] = (object) array( 'post_content' => '<!-- wp:better-giving/donation-form {"formId":"frm_general"} /-->' );
$renderer->maybe_enqueue_head_assets();
assert_same( 1, count( $GLOBALS['wp_test_state']['enqueued_styles'] ), 'pre-enqueues reservation CSS in head when post contains the block' );
assert_same( 0, count( $GLOBALS['wp_test_state']['enqueued_scripts'] ), 'does not enqueue embed.js from head hook on block post' );
assert_true( false !== strpos( $GLOBALS['wp_test_state']['inline_styles'][ Better_Giving_Renderer::STYLE_HANDLE ], 'bg-donate-form:not(:defined)' ), 'adds pre-upgrade height reservation CSS' );

// valid shortcode ignores unknown attributes and enqueues embed.js lazily once.
$sc_html = $renderer->render_shortcode(
	array(
		'form'   => 'general fund',
		'title'  => 'Ignored Title',
		'color'  => '#ff0000',
		'extra'  => '50',
		'unused' => '1',
	)
);
assert_same( '<div class="better-giving-donation-form"><bg-donate-form form="frm_general"></bg-donate-form></div>', $sc_html, 'renders clean web component from shortcode without extra attrs' );
assert_same( 1, count( $GLOBALS['wp_test_state']['enqueued_scripts'] ), 'enqueues embed.js once on valid shortcode render' );
assert_same( 'https://give.example.org/embed.js', $GLOBALS['wp_test_state']['registered_scripts'][ Better_Giving_Renderer::SCRIPT_HANDLE ]['src'], 'registers exact site embed.js URL' );
assert_same( null, $GLOBALS['wp_test_state']['registered_scripts'][ Better_Giving_Renderer::SCRIPT_HANDLE ]['ver'], 'omits ?ver query parameter on embed.js' );
assert_same( 'async', $GLOBALS['wp_test_state']['registered_scripts'][ Better_Giving_Renderer::SCRIPT_HANDLE ]['args']['strategy'], 'uses native WP 6.3+ async strategy' );

// block uses get_block_wrapper_attributes() when rendering inside WP_Block_Supports, reuses script, and falls back from stale formId to formName.
WP_Block_Supports::$block_to_render = array( 'blockName' => 'better-giving/donation-form' );
$blk_html                           = $renderer->render_block(
	array(
		'formId'   => 'frm_old_id',
		'formName' => 'General Fund',
	)
);
assert_same(
	'<div class="wp-block-better-giving-donation-form better-giving-donation-form"><bg-donate-form form="frm_general"></bg-donate-form></div>',
	$blk_html,
	'uses block wrapper attributes and falls back from stale formId to formName'
);
assert_same( 1, count( $GLOBALS['wp_test_state']['enqueued_scripts'] ), 'enqueues embed.js only once across shortcode + block renders' );
WP_Block_Supports::$block_to_render = null;

// block and form-id shortcode resilience on visitor view vs error notice on staff preview during transient API failure.
wp_test_reset();
update_option( Better_Giving_Settings::OPTION_SITE_URL, 'https://give.example.org' );
$GLOBALS['wp_test_state']['remote_get'] = function () {
	return new WP_Error( 'http_request_failed', 'timeout' );
};
$resilient_renderer = new Better_Giving_Renderer( new Better_Giving_Settings(), new Better_Giving_API_Client() );
assert_same(
	'<div class="better-giving-donation-form"><bg-donate-form form="frm_saved1"></bg-donate-form></div>',
	$resilient_renderer->render_block( array( 'formId' => 'frm_saved1', 'formName' => 'Saved' ) ),
	'keeps working Gutenberg block rendered for visitors during transient API failure'
);
assert_same(
	'<div class="better-giving-donation-form"><bg-donate-form form="frm_saved1"></bg-donate-form></div>',
	$resilient_renderer->render_shortcode( array( 'form' => 'frm_saved1' ) ),
	'keeps form-id shortcode rendered for visitors during transient API failure'
);
assert_same(
	'',
	$resilient_renderer->render_shortcode( array( 'form' => 'Annual' ) ),
	'does not pass a plain form name into bg-donate-form when API fails'
);
assert_same(
	'',
	$resilient_renderer->render_block( array( 'formId' => 'bad"><script>', 'formName' => 'Bad' ) ),
	'never falls back to an invalid formId on API failure'
);
$GLOBALS['wp_test_state']['can_edit_posts'] = true;
$GLOBALS['wp_test_state']['is_preview']     = true;
$staff_err_block                            = $resilient_renderer->render_block( array( 'formId' => 'frm_saved1', 'formName' => 'Saved' ) );
assert_true( false !== strpos( $staff_err_block, 'better-giving-editor-notice' ), 'shows staff error notice in preview when API fails on block' );
assert_true( false !== strpos( $staff_err_block, 'Could not reach https://give.example.org.' ), 'includes safe API error message in block preview notice' );
assert_true( false === strpos( $staff_err_block, '<bg-donate-form' ), 'does not fall back to embed markup in staff preview when API fails' );

// visitor vs staff notices across unconfigured site, empty lookup, missing form, is_admin(), and preview notice CSS.
wp_test_reset();
$unconfigured_renderer = new Better_Giving_Renderer( new Better_Giving_Settings(), new Better_Giving_API_Client() );
assert_same( '', $unconfigured_renderer->render_block( array( 'formId' => 'frm_1' ) ), 'public visitor sees nothing when site URL is unconfigured' );
$GLOBALS['wp_test_state']['can_edit_posts'] = true;
$GLOBALS['wp_test_state']['is_admin']       = true;
$admin_unconfigured                         = $unconfigured_renderer->render_block( array() );
assert_true( false !== strpos( $admin_unconfigured, 'Better Giving site address is not set' ), 'staff in admin sees unconfigured site address notice' );
assert_true( ! isset( $GLOBALS['wp_test_state']['inline_styles'][ Better_Giving_Renderer::NOTICE_STYLE_HANDLE ] ), 'suppresses inline preview notice CSS inside wp-admin' );

wp_test_reset();
update_option( Better_Giving_Settings::OPTION_SITE_URL, 'https://give.example.org' );
$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array(
		'code' => 200,
		'body' => json_encode(
			array(
				'forms' => array(
					array( 'id' => 'frm_general', 'name' => 'General Fund' ),
				),
			)
		),
	);
};
$renderer = new Better_Giving_Renderer( new Better_Giving_Settings(), new Better_Giving_API_Client() );

$GLOBALS['wp_test_state']['can_edit_posts'] = false;
$GLOBALS['wp_test_state']['is_preview']     = false;
assert_same( '', $renderer->render_shortcode( '' ), 'public visitor sees nothing for empty shortcode' );
assert_same( '', $renderer->render_shortcode( array( 'form' => 'No Such Form' ) ), 'public visitor sees nothing for missing form' );
assert_same( '', $renderer->render_block( array( 'formId' => 'frm_gone', 'formName' => 'Gone' ) ), 'public visitor sees nothing for missing block form' );
assert_same( 0, count( $GLOBALS['wp_test_state']['enqueued_scripts'] ), 'no embed script enqueued when form is missing' );

$GLOBALS['wp_test_state']['can_edit_posts'] = true;
assert_same( '', $renderer->render_shortcode( array( 'form' => 'No Such Form' ) ), 'published page shows nothing even when an editor browses it live' );

$GLOBALS['wp_test_state']['is_preview'] = true;
assert_true( false !== strpos( $renderer->render_shortcode( '' ), 'Add a form name to the shortcode' ), 'staff preview sees shortcode prompt when form attr is empty' );
assert_true( false !== strpos( $renderer->render_block( array() ), 'Select a donation form in the block settings.' ), 'staff preview sees block prompt when no form is selected' );
$notice_html = $renderer->render_shortcode( array( 'form' => '<script>alert(1)</script>' ) );
assert_true( false !== strpos( $notice_html, 'better-giving-editor-notice' ), 'staff preview receives editor notice' );
assert_true( false === strpos( $notice_html, '<script>' ), 'escapes HTML in editor notice' );
assert_true( false !== strpos( $notice_html, '&lt;script&gt;alert(1)&lt;/script&gt;' ), 'renders escaped form name in notice' );
assert_true( isset( $GLOBALS['wp_test_state']['inline_styles'][ Better_Giving_Renderer::NOTICE_STYLE_HANDLE ] ), 'enqueues preview notice CSS for non-admin previews' );

// 5. REST endpoint registration, permission, and configured/refresh/error payloads.
wp_test_reset();
$rest = new Better_Giving_REST( new Better_Giving_Settings(), new Better_Giving_API_Client() );
$rest->register_routes();
$route_def = $GLOBALS['wp_test_state']['rest_routes']['better-giving/v1/forms'];
assert_same( 'GET', $route_def['methods'], 'registers GET /better-giving/v1/forms route' );
assert_same( array( $rest, 'can_edit_posts' ), $route_def['permission_callback'], 'gates REST route on edit_posts permission callback' );
assert_same( 'boolean', $route_def['args']['refresh']['type'], 'declares boolean refresh query parameter' );

assert_same( false, $rest->can_edit_posts(), 'REST endpoint denies callers without edit_posts' );
$GLOBALS['wp_test_state']['can_edit_posts'] = true;
assert_same( true, $rest->can_edit_posts(), 'REST endpoint allows callers with edit_posts' );
assert_same( false, $rest->handle_get_forms( new WP_REST_Request() )['configured'], 'REST reports configured=false when site URL is unset' );

update_option( Better_Giving_Settings::OPTION_SITE_URL, 'https://give.example.org' );
$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array(
		'code' => 200,
		'body' => json_encode( array( 'forms' => array( array( 'id' => 'frm_1', 'name' => 'General Fund' ) ) ) ),
	);
};
$rest_ok = $rest->handle_get_forms( new WP_REST_Request( array( 'refresh' => true ) ) );
assert_same( true, $rest_ok['configured'], 'REST reports configured=true when set' );
assert_same( 'frm_1', $rest_ok['forms'][0]['id'], 'REST returns active forms' );
assert_same( null, $rest_ok['error'], 'REST error is null on success' );

$GLOBALS['wp_test_state']['remote_get'] = function () {
	return new WP_Error( 'http_request_failed', 'connection refused' );
};
$rest_err = $rest->handle_get_forms( new WP_REST_Request( array( 'refresh' => true ) ) );
assert_same( true, $rest_err['configured'], 'REST keeps configured=true on upstream failure' );
assert_same( array(), $rest_err['forms'], 'REST returns empty forms list on upstream failure' );
assert_true( false !== strpos( (string) $rest_err['error'], 'Could not reach https://give.example.org.' ), 'REST propagates safe upstream error message' );

// 6. REST_REQUEST context allows staff notices for editors and still hides them for non-editors.
wp_test_reset();
define( 'REST_REQUEST', true );
$rest_ctx_renderer = new Better_Giving_Renderer( new Better_Giving_Settings(), new Better_Giving_API_Client() );
assert_same( '', $rest_ctx_renderer->render_block( array() ), 'hides editor notice during REST_REQUEST without edit_posts' );
$GLOBALS['wp_test_state']['can_edit_posts'] = true;
assert_true( false !== strpos( $rest_ctx_renderer->render_block( array() ), 'Better Giving site address is not set' ), 'shows editor notice during REST_REQUEST for users who can edit posts' );

// 7. uninstall cleanup removes option and both raw and normalized transients (single-site and multisite).
wp_test_reset();
$raw_url        = 'https://Give.Example.ORG/';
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

if ( $failures > 0 ) {
	test_err( "\n{$failures} failed, {$passed} passed.\n" );
	exit( 1 );
}

echo "All {$passed} PHP assertions passed.\n";
