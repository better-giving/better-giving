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

The plugin loads your site's own donation form script so form height adjusts automatically and fits mobile screens. Titles, colors, suggested amounts, and payment methods stay managed in Better Giving.

== Installation ==

1. Open Plugins, select Add New, then Upload Plugin, and upload `better-giving-donation-form.zip`.
2. Activate the plugin.
3. Open Better Giving under Settings and enter your Better Giving site address (for example, `https://give.example.org`).
4. In Better Giving, make sure your WordPress site address is listed under Sites for each form you embed.
5. Add the **Better Giving Donation Form** block to any page or post and choose a form by name, or use the shortcode `[better_giving_form form="Form Name"]`.

== Frequently Asked Questions ==

= How do I use the shortcode? =

Place `[better_giving_form form="Your Form Name"]` in any post, page, or Shortcode block. Replace `Your Form Name` with the name of an active donation form on your Better Giving site.

= What do visitors see if the site address or form name is wrong? =

Nothing renders on the public page. Staff editing or previewing the page see a notice naming what needs fixing.

== Changelog ==

= 1.0.0 =
* Initial release with Gutenberg block preview, shortcode support, and Settings page.
