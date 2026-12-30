=== Better Giving Donation Form ===
Contributors: bettergiving
Tags: donation, donations, fundraising, nonprofit, charity
Requires at least: 6.3
Tested up to: 6.9
Requires PHP: 7.4
Stable tag: 1.0.0
License: GPL-2.0-or-later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Embed a Better Giving donation form on any page or post with a block or shortcode.

== Description ==

Better Giving Donation Form connects your WordPress site to your Better Giving site with two settings:

1. Your Better Giving site address (set once in Better Giving under Settings).
2. A donation form picked by name from your active forms.

The plugin loads your site's own donation form script so form height adjusts automatically and fits mobile screens. Manage the color, suggested amounts and ways to give in Better Giving.

== Installation ==

1. Open Plugins, select Add New, then Upload Plugin, and upload `better-giving-donation-form.zip`.
2. Activate the plugin.
3. Open Better Giving under Settings and enter your Better Giving site address (for example, `https://give.example.org`).
4. In Better Giving, make sure your WordPress site address is listed under Sites for each form you embed.
5. Add the **Better Giving Donation Form** block to any page or post and choose a form by name, or paste its shortcode from Better Giving under Settings.

== Frequently Asked Questions ==

= How do I use the shortcode? =

Copy the shortcode for your form from Better Giving under Settings in WordPress. It identifies the form by ID. Paste it into a Shortcode block on a page or post.

If forms share a name, use the ID shown beside the name in the block picker to tell them apart.

= What happens if the plugin can’t find a form? =

Visitors see no form if the site address is missing, the form isn’t on the active list or a name matches more than one form. Editors see a notice in the preview.

If the list won’t load, blocks with saved form IDs and shortcodes with `frm_` IDs still try to load the form for visitors. A name alone needs the list.

== Changelog ==

= 1.0.0 =
* Initial release with Gutenberg block preview, shortcode support, and Settings page.
