import { ADMIN_TOKENS } from '@better-giving/operator/styles/tokens';

// the operator design system, in the values a mail client can actually render.
//
// the system's values are the design registry's copied files (bg-design.json lists them), which
// packages/operator/src/styles/tokens.css aliases, and the faces
// packages/operator/src/styles/fonts.css re-points the registry's roles at. this package reads them
// through the copy beside tokens.css, packages/operator/src/styles/tokens.ts, which is the same
// values as css text. no value the system decides is decided here: what this module does is check
// and convert. the last block is the exception, the receipt's own sizes, which the system has no
// step for.
// a screen hands the browser `var(--admin-ink)` and the browser resolves a custom property and a
// `rem` for it. a mail has none of that. it is a set of inline style attributes read by clients
// whose css support was fixed years ago — Outlook desktop renders through Word — so what a template
// writes has to be a six-digit hex triple and a pixel count, already resolved.
//
// two checks, one conversion and one shorthand, and every value a template writes comes out of
// them. a number a template states for itself is the thing this module exists to make unnecessary:
// react writes `px` after a unitless number in a style object, so `padding: 16` and `padding: '16px'` are the
// same declaration and only one of them is a value somebody chose in this file.

/** what a `rem` resolves against.
 *
 * the browser's default, because that is what the operator surfaces resolve one against too:
 * packages/operator/src/styles/base.css states that the document root's font-size may not move, so
 * a rem there and a rem here are the same length. */
const ROOT_FONT_SIZE = 16;

/**
 * a css length as the pixel count a style object states.
 *
 * `rem` and `px` are the two units ../../operator/src/styles/tokens.css writes, and anything else
 * throws rather than resolving to something: a mail rendered with a silently dropped size is a mail
 * nobody sees go wrong.
 */
export function pxFromLength(value: string): number {
	const rem = /^(-?[\d.]+)rem$/.exec(value);
	if (rem?.[1]) return Number(rem[1]) * ROOT_FONT_SIZE;
	const px = /^(-?[\d.]+)px$/.exec(value);
	if (px?.[1]) return Number(px[1]);
	throw new Error(`not a length this converts: ${value}`);
}

const HEX_COLOUR = /^#[0-9a-f]{6}$/i;

/**
 * a colour as the six-digit hex a mail client understands.
 *
 * ../../operator/src/styles/tokens.css aliases the design registry's oklch values, and
 * ../../operator/src/styles/tokens.ts holds each colour a mail reads as the sRGB hex the registry
 * writes beside it, so nothing is converted here and this only refuses what a client could not
 * render: a short hex, an alpha channel, a colour function, a `var()`. lowercase, so a rendered
 * attribute is one spelling.
 */
export function hexColour(value: string): string {
	if (!HEX_COLOUR.test(value)) throw new Error(`not a six-digit hex colour: ${value}`);
	return value.toLowerCase();
}

const FAMILY_NAME = /^(?:'[^'"]+'|"[^'"]+"|[a-z][\w-]*(?: [a-z][\w-]*)*)$/i;

/**
 * a `font-family` list as a style attribute carries it.
 *
 * ../../operator/src/styles/tokens.ts holds each stack as names, and this refuses anything else: a
 * `var()`, an `!important`, a `;` that would start a second declaration. a client that walks the
 * list sets the first face it has installed, so the self-hosted first face falls through to the
 * platform's own. Outlook for Windows renders through Word, which reads the first name alone and
 * sets Times New Roman where that face is not installed.
 */
export function fontStack(value: string): string {
	if (!value.split(',').every((family) => FAMILY_NAME.test(family.trim())))
		throw new Error(`not a list of family names: ${value}`);
	return value;
}

/**
 * a `margin` or `padding` shorthand from pixel counts.
 *
 * a shorthand rather than four longhands because a mail states its box in one declaration and a
 * client that keeps one declaration keeps the whole box with it. a zero is written bare, as css
 * writes it.
 */
export const box = (...sides: number[]) =>
	sides.map((side) => (side === 0 ? '0' : `${side}px`)).join(' ');

// ---- the values a template writes ----------------------------------------------------------
//
// every one is a token, checked, converted or passed whole, and the name says the job rather than
// the step. what each is for is at its own line where the choice was not the obvious one.

/** the ground the document is read on, the plane its body sits on, and the one a block on that
 * plane sits on. */
export const PAGE_BG = hexColour(ADMIN_TOKENS['--admin-page']);
/** a mail's body is one group, and one group is one plane: the system's plane step on the page's,
 * with the step-6 edge every operator plane draws and no shadow. a receipt draws no plane and takes
 * this step as its whole ground. */
export const PLANE_BG = hexColour(ADMIN_TOKENS['--admin-surface']);
/** a record block's ground, with no rule around it. */
export const PANEL_BG = hexColour(ADMIN_TOKENS['--admin-surface-sunken']);
/** the alert's instruction, set as `.adm-banner` sets a note: the tint carries it, no edge does. */
export const BANNER_BG = hexColour(ADMIN_TOKENS['--admin-tone-note-tint']);

export const INK = hexColour(ADMIN_TOKENS['--admin-ink']);
/** small print and labels: real text, on the low-contrast text step, the registry's gray 11. */
export const INK_MUTED = hexColour(ADMIN_TOKENS['--admin-ink-muted']);
export const DIVIDER = hexColour(ADMIN_TOKENS['--admin-divider']);
export const LINK = hexColour(ADMIN_TOKENS['--admin-link']);
/** a literal set in a sentence — a destination's address — on the ground the system gives code. */
export const CODE_BG = hexColour(ADMIN_TOKENS['--admin-code-bg']);
export const CODE_INK = hexColour(ADMIN_TOKENS['--admin-code-ink']);

export const FONT_SANS = fontStack(ADMIN_TOKENS['--admin-font-sans']);
export const FONT_MONO = fontStack(ADMIN_TOKENS['--admin-font-mono']);

/**
 * what Outlook for Windows sets in place of FONT_SANS and FONT_MONO. it reads the first name of a
 * list alone, so these are the stacks its own block in ../components/layout.tsx names. system faces
 * on every Windows install, so nothing is linked for them.
 */
export const OUTLOOK_SANS = fontStack('Arial, sans-serif');
export const OUTLOOK_MONO = fontStack("Consolas, 'Courier New', monospace");

/** what a mail is read at. a step of the scale and not `--admin-body-size`, which is 14px because
 * an operator screen is dense; a mail is a document in somebody's client. */
export const TEXT_BODY = pxFromLength(ADMIN_TOKENS['--admin-text-md']);
/** the small print, the labels of a record block, and what a receipt is read at. */
export const TEXT_SMALL = pxFromLength(ADMIN_TOKENS['--admin-text-base']);
/** a receipt's references and its closing line. */
export const TEXT_REFERENCE = pxFromLength(ADMIN_TOKENS['--admin-text-xs']);
export const TEXT_HEADING = pxFromLength(ADMIN_TOKENS['--admin-text-lg']);
/** an id somebody reads character by character. the system sets code a step under the small print
 * and this is that step. */
export const TEXT_CODE = pxFromLength(ADMIN_TOKENS['--admin-code-size']);

export const LH_BODY = Number(ADMIN_TOKENS['--admin-lh-body']);
export const LH_HEADING = Number(ADMIN_TOKENS['--admin-lh-heading']);
export const LH_CODE = Number(ADMIN_TOKENS['--admin-code-lh']);
export const WEIGHT_BOLD = Number(ADMIN_TOKENS['--admin-weight-bold']);

export const SPACE_1 = pxFromLength(ADMIN_TOKENS['--admin-space-1']);
export const SPACE_2 = pxFromLength(ADMIN_TOKENS['--admin-space-2']);
export const SPACE_4 = pxFromLength(ADMIN_TOKENS['--admin-space-4']);
export const SPACE_6 = pxFromLength(ADMIN_TOKENS['--admin-space-6']);
export const SPACE_7 = pxFromLength(ADMIN_TOKENS['--admin-space-7']);
export const SPACE_8 = pxFromLength(ADMIN_TOKENS['--admin-space-8']);

export const BORDER_WIDTH = pxFromLength(ADMIN_TOKENS['--admin-border-width']);
/** the corner of a control, a literal set in a sentence, and a banner. */
export const RADIUS = pxFromLength(ADMIN_TOKENS['--admin-radius']);
/** the corner of a plane and of a block set on one. */
export const RADIUS_PLANE = pxFromLength(ADMIN_TOKENS['--admin-radius-plane']);
/** the measure the document is read at. the system's measures are screen columns and none of them
 * is a mail's; this is the one that lands where a line of body type stops being comfortable. */
export const MEASURE = pxFromLength(ADMIN_TOKENS['--admin-measure-dialog']);

// ---- the receipt's own sizes ---------------------------------------------------------------
//
// a receipt is a plain sheet rather than a plane, so it is as wide as mail is usually set. its
// lines are pixel heights, because Outlook for Windows sets a unitless one looser than it says.

/** the sheet, its side gutters included. */
export const RECEIPT_MEASURE = 600;
/** the letter, the facts and the headings. */
export const RECEIPT_LINE = '24px';
/** the small gray lines under the title or a fact. */
export const RECEIPT_REFERENCE_LINE = '20px';
/** the closing line. */
export const RECEIPT_CLOSING_LINE = '17px';
/** over the tax note, further from the facts than they stand from each other. */
export const RECEIPT_NOTE_GAP = 28;
