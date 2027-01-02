<?php
require __DIR__ . '/bootstrap.php';
require $plugin_root . '/better-giving-donation-form.php';

// 1. bootstrap registration, block.json handle contract, editor inline script escaping, action link.
assert_true( ! empty( $GLOBALS['wp_test_state']['actions']['init'] ), 'registers init hook' );
assert_true( ! empty( $GLOBALS['wp_test_state']['actions']['wp_enqueue_scripts'] ), 'registers wp_enqueue_scripts head hook' );
assert_true( ! empty( $GLOBALS['wp_test_state']['actions']['rest_api_init'] ), 'registers rest_api_init hook' );
foreach ( $GLOBALS['wp_test_state']['actions']['init'] as $cb ) {
	$cb();
}
assert_true( isset( $GLOBALS['wp_test_state']['shortcodes']['better_giving_form'] ), 'registers better_giving_form shortcode on init' );
assert_true( isset( $GLOBALS['wp_test_state']['blocks'][ $plugin_root . '/blocks/donation-form' ] ), 'registers block metadata dir on init' );
// editor.dom.spec.ts supplies its own decoder, so it cannot catch a missing script dependency.
$editor_deps = $GLOBALS['wp_test_state']['registered_scripts']['better-giving-donation-form-editor-script']['deps'] ?? array();
assert_true( in_array( 'wp-html-entities', $editor_deps, true ), 'loads the decoder before the editor resolves saved names' );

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
					array( 'id' => 'frm_amp', 'name' => 'Food & Water' ),
					array( 'id' => 'frm_slash', 'name' => 'A\B [C' ),
					array( 'id' => 'frm_quoted', 'name' => 'Give "Big" [Now] <script>' ),
					array( 'id' => 'frm_dup1', 'name' => 'Spring Drive' ),
					array( 'id' => 'frm_dup2', 'name' => 'Spring Drive' ),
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
preg_match_all( '#<li\b[^>]*>(.*?)</li>#s', $page_html, $items );
$rows = array();
foreach ( $items[1] as $item ) {
	$rows[] = html_entity_decode( trim( preg_replace( '/\s+/', ' ', strip_tags( $item ) ) ), ENT_QUOTES, 'UTF-8' );
}
foreach ( array(
	'General Fund [better_giving_form form="frm_clean"]',
	'Food & Water [better_giving_form form="frm_amp"]',
	'A\B [C [better_giving_form form="frm_slash"]',
	'Give "Big" [Now] <script> [better_giving_form form="frm_quoted"]',
	'Spring Drive [better_giving_form form="frm_dup1"]',
	'Spring Drive [better_giving_form form="frm_dup2"]',
) as $pair ) {
	assert_true( in_array( $pair, $rows, true ), 'pairs each name with its own shortcode: ' . $pair );
}
assert_true( false === strpos( $page_html, '<script>' ), 'escapes HTML in Settings page form names' );

$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array( 'code' => 200, 'body' => json_encode( array( 'forms' => array() ) ) );
};
ob_start();
$settings->render_page();
$empty_page_html = ob_get_clean();
assert_true( false !== strpos( $empty_page_html, 'no active donation forms' ), 'reports a connected site with no active forms' );
assert_true( preg_match( '/Donation forms.*create.*form.*\bActive\b/i', $empty_page_html ), 'explains how to create or activate a form when none are active' );

$GLOBALS['wp_test_state']['remote_get'] = function () {
	return new WP_Error( 'http_request_failed', 'timed out' );
};
ob_start();
$settings->render_page();
$err_page_html = ob_get_clean();
assert_true( preg_match( '/check.*address/i', $err_page_html ), 'prompts administrators to check the unreachable site address' );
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
assert_same( $err1['action'], $err2['action'], 'cached error retains the next step' );
assert_same( 'unreachable', $err2['code'], 'returns cached failure within backoff window' );

$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array( 'code' => 301, 'body' => '' );
};
$redirect_err = $client->get_forms( 'http://down.example.org', true );
assert_same( 'redirect', $redirect_err['code'], 'rejects a redirect from the forms endpoint' );
assert_true( false !== strpos( $redirect_err['action'], 'final address' ), 'guides staff to enter the final address on redirect' );

$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array( 'code' => 502, 'body' => 'bad gateway' );
};
$http_err = $client->get_forms( 'https://down.example.org', true );
assert_same( 'http_error', $http_err['code'], 'bypasses failure cache on force_refresh and reports http_error' );

$GLOBALS['wp_test_state']['remote_get'] = function () {
	return array( 'code' => 200, 'body' => 'not json' );
};
$bad_json = $client->get_forms( 'https://down.example.org', true );
assert_true( false !== strpos( $bad_json['action'], 'Check the address' ), 'explains how to fix an invalid forms response' );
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
assert_same( 'frm_general', Better_Giving_API_Client::find_by_name( $res1['forms'], 'general fund' )['id'], 'matches form by case-insensitive name' );
assert_same( 'frm_exact', Better_Giving_API_Client::find_by_name( $res1['forms'], 'Annual Appeal' )['id'], 'prefers exact-case name match over earlier case-insensitive match' );
assert_same( 'frm_lower', Better_Giving_API_Client::find_by_id( $res1['forms'], 'frm_lower' )['id'], 'matches form by exact ID' );

// 4. renderer: reservation CSS, form selection by ID or name, list failures and staff notices.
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
assert_same( 0, count( $GLOBALS['wp_test_state']['enqueued_scripts'] ), 'defers embed.js until form markup is emitted' );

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

WP_Block_Supports::$block_to_render = array( 'blockName' => 'better-giving/donation-form' );
$blk_html                           = $renderer->render_block(
	array(
		'formId'   => 'frm_general',
		'formName' => 'Previous name',
	)
);
assert_same(
	'<div class="wp-block-better-giving-donation-form better-giving-donation-form"><bg-donate-form form="frm_general"></bg-donate-form></div>',
	$blk_html,
	'uses block wrapper attributes and retains the saved ID after a rename'
);
assert_same( 1, count( $GLOBALS['wp_test_state']['enqueued_scripts'] ), 'keeps embed.js enqueued once across shortcode + block renders' );
WP_Block_Supports::$block_to_render = null;

// WordPress 6.9 drops assets enqueued by a hidden block; a later visible block must still enqueue them.
$GLOBALS['wp_test_state']['enqueued_scripts'] = array();
$GLOBALS['wp_test_state']['enqueued_styles']  = array();
$visible_html                                 = $renderer->render_block(
	array(
		'formId'   => 'frm_general',
		'formName' => 'General Fund',
	)
);
assert_true( false !== strpos( $visible_html, 'form="frm_general"' ), 'renders a later visible block after an earlier block was hidden' );
assert_same( array( Better_Giving_Renderer::SCRIPT_HANDLE ), $GLOBALS['wp_test_state']['enqueued_scripts'], 're-enqueues embed.js for a later visible block when an earlier hidden block’s script was dropped' );
assert_same( array( Better_Giving_Renderer::STYLE_HANDLE ), $GLOBALS['wp_test_state']['enqueued_styles'], 're-enqueues reservation CSS for a later visible block when an earlier hidden block’s style was dropped' );
assert_same( 1, count( $GLOBALS['wp_test_state']['inline_styles'][ Better_Giving_Renderer::STYLE_HANDLE ] ), 'attaches inline reservation CSS once without duplicating across repeated renders' );

wp_test_reset();
update_option( Better_Giving_Settings::OPTION_SITE_URL, 'https://give.example.org' );
$selection = new Better_Giving_Renderer( new Better_Giving_Settings(), new Better_Giving_API_Client() );
$forms = array(
	array( 'id' => 'frm_first', 'name' => 'General Fund' ),
	array( 'id' => 'frm_second', 'name' => 'General Fund' ),
	array( 'id' => 'frm_lower', 'name' => 'annual' ),
	array( 'id' => 'frm_exact', 'name' => 'Annual' ),
	array( 'id' => 'frm_amp', 'name' => 'Food & Water' ),
	array( 'id' => 'frm_conflict', 'name' => 'frm_deleted' ),
	array( 'id' => 'other_id', 'name' => 'Other' ),
	array( 'id' => 'frm_collision', 'name' => 'other_id' ),
	array( 'id' => 'frm_final', 'name' => 'Κόσμος' ),
	array( 'id' => 'frm_medial', 'name' => 'Κόσμοσ' ),
	array( 'id' => 'frm_school', 'name' => 'École (A+B) / #1' ),
);
set_transient( Better_Giving_API_Client::cache_key( 'https://give.example.org' ), $forms, 60 );
foreach ( array( 'General Fund', 'GENERAL FUND', 'ANNUAL', 'ΚΌΣΜΟΣ', 'frm_deleted' ) as $ambiguous ) {
	assert_same( '', $selection->render_shortcode( array( 'form' => $ambiguous ) ), 'refuses ambiguous names and missing IDs: ' . $ambiguous );
}
assert_same( '', $selection->render_block( array( 'formName' => 'General Fund' ) ), 'duplicate name alone cannot pick a block form' );
assert_same( '', $selection->render_block( array( 'formId' => 'frm_old', 'formName' => 'Annual' ) ), 'never reassigns a deleted block ID by its name' );
assert_same( '', $selection->render_block( array( 'formId' => 'frm_deleted' ) ), 'never uses a saved ID as a name' );
assert_same( 0, count( $GLOBALS['wp_test_state']['enqueued_scripts'] ), 'no loader for unresolved selections' );
$second_block = $selection->render_block( array( 'formId' => 'frm_second', 'formName' => 'General Fund' ) );
assert_true( false !== strpos( $second_block, 'form="frm_second"' ), 'renders the saved block ID when another form has the same name' );
foreach ( array(
	'frm_second'         => 'frm_second',
	'other_id'           => 'other_id',
	'Annual'             => 'frm_exact',
	'Κόσμοσ'             => 'frm_medial',
	'éCOLE (a+b) / #1'   => 'frm_school',
	'Food &amp; Water'   => 'frm_amp',
	'food &#038; water'  => 'frm_amp',
	'Food &#x26; Water'  => 'frm_amp',
) as $value => $expected ) {
	$html = $selection->render_shortcode( array( 'form' => $value ) );
	assert_true( false !== strpos( $html, 'form="' . $expected . '"' ), 'shortcode resolves ' . $value . ' to ' . $expected );
}
assert_true( false !== strpos( $selection->render_block( array( 'formName' => 'Food &amp; Water' ) ), 'form="frm_amp"' ), 'resolves a block name escaped on save' );
$forms[] = array( 'id' => 'frm_literal', 'name' => 'Food &amp; Water' );
set_transient( Better_Giving_API_Client::cache_key( 'https://give.example.org' ), $forms, 60 );
assert_same( '', $selection->render_shortcode( array( 'form' => 'Food &amp; Water' ) ), 'literal and decoded names must not silently collide' );
array_pop( $forms );
set_transient( Better_Giving_API_Client::cache_key( 'https://give.example.org' ), $forms, 60 );
assert_same( '', $selection->render_shortcode( array( 'form' => 'Food &amp;amp; Water' ) ), 'does not decode shortcode entities twice' );
assert_true( false !== strpos( $selection->render_block( array( 'formName' => 'frm_deleted' ) ), 'form="frm_conflict"' ), 'a block name is literal' );
$GLOBALS['wp_test_state']['can_edit_posts'] = true;
$GLOBALS['wp_test_state']['is_preview']     = true;
foreach ( array( 'General Fund' => 'More than one active form', 'frm_old' => 'frm_old' ) as $lookup => $problem ) {
	$GLOBALS['wp_test_state']['can_manage_options'] = false;
	$editor_notice = $selection->render_shortcode( array( 'form' => $lookup ) );
	assert_true( false !== strpos( $editor_notice, $problem ), 'identifies the shortcode problem for ' . $lookup );
	assert_true( preg_match( '/administrator.*shortcode/i', $editor_notice ), 'editors can request the shortcode for ' . $lookup );
	assert_true( false === strpos( $editor_notice, 'under Settings' ), 'editors need no Settings access for ' . $lookup );

	$GLOBALS['wp_test_state']['can_manage_options'] = true;
	$admin_notice = $selection->render_shortcode( array( 'form' => $lookup ) );
	assert_true( preg_match( '/copy.*shortcode.*Settings/i', $admin_notice ), 'administrators can copy the shortcode for ' . $lookup );
}
$missing_block = $selection->render_block( array( 'formId' => 'frm_old', 'formName' => 'Annual' ) );
assert_true( false !== strpos( $missing_block, 'frm_old' ), 'identifies the missing ID in previews' );
assert_true( preg_match( '/select.*form.*block settings/i', $missing_block ), 'directs staff to replace the missing form in the block' );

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
assert_true( false !== strpos( $staff_err_block, 'role="status"' ), 'exposes a preview connection error as a status' );
assert_true( preg_match( '/administrator.*check.*address/i', $staff_err_block ), 'editors can request an address check in preview' );
assert_true( false !== strpos( $staff_err_block, 'Could not reach https://give.example.org.' ), 'includes safe API error message in block preview notice' );
assert_true( false === strpos( $staff_err_block, '<bg-donate-form' ), 'does not fall back to embed markup in staff preview when API fails' );
$GLOBALS['wp_test_state']['can_manage_options'] = true;
$admin_err_block = $resilient_renderer->render_block( array( 'formId' => 'frm_saved1' ) );
assert_true( preg_match( '/check.*address.*Settings/i', $admin_err_block ), 'administrators see where to check the address for the same cached error' );

// visitor vs staff notices across unconfigured site, empty lookup, missing form, is_admin(), and preview notice CSS.
wp_test_reset();
$unconfigured_renderer = new Better_Giving_Renderer( new Better_Giving_Settings(), new Better_Giving_API_Client() );
assert_same( '', $unconfigured_renderer->render_block( array( 'formId' => 'frm_1' ) ), 'public visitor sees nothing when site URL is unconfigured' );
$GLOBALS['wp_test_state']['can_edit_posts'] = true;
$GLOBALS['wp_test_state']['is_admin']       = true;
$admin_unconfigured                         = $unconfigured_renderer->render_block( array() );
assert_true( false !== strpos( $admin_unconfigured, 'Better Giving site address is not set' ), 'staff in admin sees unconfigured site address notice' );
assert_true( preg_match( '/administrator.*check.*address/i', $admin_unconfigured ), 'editors in wp-admin need help setting the address' );
$GLOBALS['wp_test_state']['can_manage_options'] = true;
assert_true( preg_match( '/enter.*Settings/i', $unconfigured_renderer->render_block( array() ) ), 'administrators see where to enter the missing address' );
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
assert_true( false !== strpos( $renderer->render_shortcode( '' ), '<code>[better_giving_form form=&quot;frm_example&quot;]</code>' ), 'staff preview sees shortcode prompt when form attr is empty' );
assert_true( false !== strpos( $renderer->render_block( array() ), 'Select a donation form in the block settings.' ), 'staff preview sees block prompt when no form is selected' );
$notice_html = $renderer->render_shortcode( array( 'form' => '<script>alert(1)</script>' ) );
assert_true( false === strpos( $notice_html, '<script>' ), 'escapes HTML in editor notice' );
assert_true( false !== strpos( $notice_html, '&lt;script&gt;alert(1)&lt;/script&gt;' ), 'renders escaped form name in notice' );
assert_true( isset( $GLOBALS['wp_test_state']['inline_styles'][ Better_Giving_Renderer::NOTICE_STYLE_HANDLE ] ), 'enqueues preview notice CSS for non-admin previews' );
$GLOBALS['wp_test_state']['enqueued_styles'] = array();
$renderer->render_block( array() );
assert_same( array( Better_Giving_Renderer::NOTICE_STYLE_HANDLE ), $GLOBALS['wp_test_state']['enqueued_styles'], 're-enqueues preview notice CSS when an earlier hidden block’s notice style was dropped' );
assert_same( 1, count( $GLOBALS['wp_test_state']['inline_styles'][ Better_Giving_Renderer::NOTICE_STYLE_HANDLE ] ), 'attaches preview notice inline CSS once across repeated notices' );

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
assert_true( preg_match( '/administrator.*check.*address/i', $rest_err['action'] ), 'REST tells editors who can check the address' );
assert_true( false !== strpos( (string) $rest_err['error'], 'Could not reach https://give.example.org.' ), 'REST propagates safe upstream error message' );
$GLOBALS['wp_test_state']['can_manage_options'] = true;
$admin_rest_err = $rest->handle_get_forms( new WP_REST_Request( array( 'refresh' => true ) ) );
assert_true( preg_match( '/check.*address.*Settings/i', $admin_rest_err['action'] ), 'REST tells administrators where to check the address' );

finish_tests();
