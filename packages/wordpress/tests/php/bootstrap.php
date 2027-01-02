<?php
// separate processes keep REST_REQUEST and WP_UNINSTALL_PLUGIN local to their tests.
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
		'registered_styles'   => array(),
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
		'deps' => $deps,
		'ver'  => $ver,
		'args' => $args,
	);
}
function wp_enqueue_script( $handle ) {
	if ( ! in_array( $handle, $GLOBALS['wp_test_state']['enqueued_scripts'], true ) ) {
		$GLOBALS['wp_test_state']['enqueued_scripts'][] = $handle;
	}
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
function wp_register_style( $handle, $src, $deps = array(), $ver = false ) {
	if ( ! isset( $GLOBALS['wp_test_state']['registered_styles'][ $handle ] ) ) {
		$GLOBALS['wp_test_state']['registered_styles'][ $handle ] = array(
			'src'  => $src,
			'deps' => $deps,
			'ver'  => $ver,
		);
	}
}
function wp_enqueue_style( $handle ) {
	if ( ! in_array( $handle, $GLOBALS['wp_test_state']['enqueued_styles'], true ) ) {
		$GLOBALS['wp_test_state']['enqueued_styles'][] = $handle;
	}
}
function wp_add_inline_style( $handle, $data ) {
	if ( ! isset( $GLOBALS['wp_test_state']['registered_styles'][ $handle ] ) ) {
		return false;
	}
	$GLOBALS['wp_test_state']['inline_styles'][ $handle ][] = $data;
	return true;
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

function finish_tests() {
	global $failures, $passed;
	if ( $failures > 0 ) {
		test_err( "\n{$failures} failed, {$passed} passed.\n" );
		exit( 1 );
	}

	echo "All {$passed} PHP assertions passed.\n";
}
