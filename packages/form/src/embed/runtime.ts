// the runtime the loader installs: the element, registered, with the one read and the ports it
// cannot build for itself.
//
// this is the seam ../element.ts describes from the other side. the element takes a `FormRuntime`
// at registration rather than importing `fetch` or a payment SDK, and this file is the deployment's
// implementation of it. it and ./api.ts are the two places in `packages/form/src/**` that read data
// over the network. ./loader.ts causes a fetch too, by putting a `<script src>` on the page, but it
// reads nothing and parses nothing.
//
// this file owns the two halves of the world the form talks to, and only these two. the network
// half is the read — `GET /api/v1/forms/:id/config`, here, off the deployment this script was
// served from — and ./api.ts's write, which this composes: the quote port is wrapped so the
// provider's own fields learn the total the server just named. the payment half is ./surface.ts,
// which this composes too: the three ports a provider owns are taken from the one surface it builds
// over however many processors the served config names.
//
// a donor coming back from a payment provider is ./resume.ts's, both ends of it, and this file
// composes that too: what is decided here is which boot gets the one return a page can carry.
//
// the config is passed to the flow exactly as the deployment served it. narrowing it here is a
// thing this file used to do and deliberately no longer does: every rail a config may name is one
// an adapter behind ./surface.ts can carry to a confirmation, wallets included, so a rail dropped
// on the way in would be this runtime overruling the account that was actually asked.

import { defineDonateForm, type FormBoot, type FormRuntime } from '../element';
import {
	apiWords,
	createApprovalRead,
	createEmployerWrite,
	createEstimateRead,
	createPledgeTold,
	createQuote,
	createStatusRead,
	createTickerRead,
	EmbedFailure,
	readJson
} from './api';
import { createPaymentSurface, quoteThrough } from './surface';
import { takeResumeToken } from './resume';
import { createChallenge } from './challenge';
import {
	currentScriptIfOurs,
	isRuntimePath,
	isRuntimeScript,
	lastScript,
	LOADER_PATH,
	RUNTIME_MARK,
	scriptOrigin
} from './loader';

/** the read the element boots on. `v1` is permanent, so this path is too. */
export function configUrl(origin: string, formId: string): string {
	return `${origin}/api/v1/forms/${encodeURIComponent(formId)}/config`;
}

/** the embedded element starts no processor's script until a donor touches it (`touch` in ./surface.ts). */
const HOLD_UNTIL_TOUCH = true;

const UNREADABLE = 'This donation form could not be loaded.';

/**
 * the deployment's own read, returning the body and nothing more.
 *
 * nothing here inspects what came back. `readFormConfig` in ../config.ts is what decides whether a
 * gift can be solicited on it, and it already treats the value as untrusted; a second, weaker check
 * here would be a second place for the two to disagree.
 *
 * every way the read can fail becomes a sentence and a fix, though, because the alternative is the
 * card rendering "Failed to fetch" at somebody trying to work out why their form is blank. the
 * three are distinct on purpose: the request never completed, it completed with a status, or it
 * completed with a body that is not json.
 *
 * an abort is re-thrown untouched. the signal here is the one `shareReads` below owns, aborted only
 * once every element waiting on this form id has aborted its own read; an element that gives up
 * while others still wait is rejected by `shareReads` itself, and this read carries on for the
 * rest. ../element.ts answers an aborted read by rendering nothing at all — turning that into an
 * `EmbedFailure` would paint a failure card for a form nobody is looking at.
 */
function createLoadConfig(origin: string | null): FormRuntime['loadConfig'] {
	return async (formId, signal) => {
		if (origin === null) {
			throw new EmbedFailure(
				UNREADABLE,
				`The embedded runtime could not tell which deployment it was served from, so it has nowhere to read this form's configuration. Load it through ${LOADER_PATH} on the deployment that hosts the form.`
			);
		}
		const url = configUrl(origin, formId);

		let response: Response;
		try {
			response = await fetch(url, {
				signal,
				credentials: 'omit',
				headers: { accept: 'application/json' }
			});
		} catch (error) {
			if (signal.aborted) throw error;
			throw new EmbedFailure(
				UNREADABLE,
				`GET ${url} could not be reached from this page. The form is embedded on another origin, so check that this deployment serves that route and answers this page's origin with an Access-Control-Allow-Origin header — a request refused by the browser reports no status here.`
			);
		}

		if (!response.ok) {
			const parsed = await readJson(response);
			const words = parsed.ok ? apiWords(parsed.value) : null;
			throw new EmbedFailure(
				words?.message ?? UNREADABLE,
				words?.fix ??
					`GET ${url} answered ${response.status}. Check that a form with this id is published on this deployment.`
			);
		}

		const parsed = await readJson(response);
		if (!parsed.ok) {
			throw new EmbedFailure(
				UNREADABLE,
				`GET ${url} answered ${response.status} with a body that is not JSON.`
			);
		}
		return parsed.value;
	};
}

/**
 * `read` shared by every element asking for one form id while a read of it is in flight.
 *
 * a page holding the same form eight times makes one request and every element is handed its
 * answer, where eight different ids still make eight. the entry is dropped as soon as the read
 * settles, failure included, or as soon as any element leaves it, so a Try again or a later
 * element reads fresh rather than joining a read one element already gave up on. the shared
 * request is aborted only when every element waiting on it has left: those still waiting get its
 * answer, and each caller's own abort still rejects that caller alone, which is what `loadConfig`
 * in ../element.ts needs to answer an aborted read with nothing.
 */
export function shareReads(read: FormRuntime['loadConfig']): FormRuntime['loadConfig'] {
	const flights = new Map<
		string,
		{ promise: Promise<unknown>; abort: AbortController; waiting: number }
	>();
	return (formId, signal) => {
		let flight = flights.get(formId);
		if (flight === undefined) {
			const abort = new AbortController();
			const started = {
				abort,
				waiting: 0,
				promise: read(formId, abort.signal).finally(() => {
					if (flights.get(formId) === started) flights.delete(formId);
				})
			};
			// a read nobody is still waiting on rejects unobserved, which is not a page error.
			started.promise.catch(() => {});
			flights.set(formId, started);
			flight = started;
		}
		const joined = flight;
		joined.waiting += 1;
		return new Promise((resolve, reject) => {
			const leave = (): void => {
				joined.waiting -= 1;
				if (flights.get(formId) === joined) flights.delete(formId);
				if (joined.waiting === 0) joined.abort.abort();
				reject(signal.reason);
			};
			if (signal.aborted) return leave();
			signal.addEventListener('abort', leave, { once: true });
			joined.promise.then(
				(value) => {
					signal.removeEventListener('abort', leave);
					resolve(value);
				},
				(error) => {
					signal.removeEventListener('abort', leave);
					reject(error);
				}
			);
		});
	};
}

/**
 * a version 4 UUID (RFC 9562), the `pledgeId` a pledge's save carries.
 *
 * drawn from `crypto.getRandomValues`, the one `Crypto` member an insecure context keeps (MDN,
 * Crypto.getRandomValues): the host page may be served over http, where `crypto.randomUUID` does not
 * exist and the press that called it would throw.
 */
function pledgeUuid(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
	bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
	const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * everything the element cannot build for itself, for one deployment.
 *
 * `loadConfig` stands in for the deployment's read, for a page that already holds the configuration
 * (./define.ts); absent, the configuration is read from `origin`.
 */
export function createFormRuntime(
	origin: string | null,
	doc: Document,
	loadConfig?: FormRuntime['loadConfig']
): FormRuntime {
	// built per configuration rather than once, which is what `FormRuntime.checkout` in
	// ../element.ts describes: the ports a form runs on are a function of the config it booted
	// with. `quote` needs only the deployment's origin, and the payment surface needs the config
	// itself — a payment SDK is initialised with the publishable key it carries.
	const post = createQuote(origin);
	const status = createStatusRead(origin);
	const estimate = createEstimateRead(origin);
	const approval = createApprovalRead(origin);
	const employer = createEmployerWrite(origin);
	const pledgeTold = createPledgeTold(origin);

	/**
	 * the return this page came back with, per form, held from the one read that could claim it.
	 *
	 * the claim empties the URL and can therefore happen once, and a page may hold the same form
	 * twice — a hero and a footer on a donation page. the donor gave to that form, so every element
	 * showing it says so: whichever of them booted first is not the one that gets to keep the token.
	 *
	 * a form the return does not name is held as nothing, which is a page whose other form owns the
	 * return, or a return this project did not send anybody on. `takeResumeToken` in ./resume.ts
	 * leaves both of those URLs whole.
	 */
	const claimed = new Map<string, string | null>();

	/**
	 * that return, for a boot entitled to it.
	 *
	 * only a first boot is. a second `checkout` for one form id is either a second element or an
	 * element booting again, and nothing here can tell them apart — so the element says which
	 * (`FormRuntime.checkout` in ../element.ts). "Give again" carrying the old token repaints the
	 * thank-you for a gift that already settled, which is a form nobody can use a second time on
	 * that page load.
	 */
	const returned = (formId: string, boot: FormBoot): string | null => {
		if (boot !== 'first') return null;
		const held = claimed.get(formId);
		if (held !== undefined) return held;
		const token = takeResumeToken(doc, formId);
		claimed.set(formId, token);
		return token;
	};

	/**
	 * the returns whose gift a host page has already been told went through.
	 *
	 * the other half of serving one return to every element showing its form: each of them reaches
	 * the thank-you, and it is still one gift, so the first to arrive tells the host page and the
	 * rest do not (`FormCheckout.claimSuccess` in ../element.ts).
	 */
	const told = new Set<string>();

	/** whether a checkout on `resumeToken` is the one that tells; a fresh gift is always its own. */
	const claimSuccess = (resumeToken: string | null): boolean => {
		if (resumeToken === null) return true;
		if (told.has(resumeToken)) return false;
		told.add(resumeToken);
		return true;
	};

	return {
		...(origin === null ? {} : { donationPage: new URL('/', origin).href }),
		loadConfig: loadConfig ?? shareReads(createLoadConfig(origin)),
		checkout: (config, mount, onRail, onUnavailable, boot, fund, ira) => {
			// the return this gift is resuming, where this form is the one that sent the donor away.
			// read here rather than where `post` is built, because the answer is per form and per
			// boot, and neither is known until an element asks.
			const resumeToken = returned(config.formId, boot);
			// the three reports the payment surface makes, passed straight through. nothing is decided
			// here — the adapter behind ./surface.ts has already turned its own processor's word into
			// one of this deployment's rails or into `null`, and the sentence a donor reads when
			// nothing came up is written there too, next to what it knows about why.
			// ../element.ts is what turns each report into an event the flow accepts.
			const surface = createPaymentSurface(
				config,
				mount,
				onRail,
				onUnavailable,
				fund,
				undefined,
				ira,
				HOLD_UNTIL_TOUCH,
				// the element's first step draws the drawer the rail is picked in.
				true,
				(paymentToken) => approval({ formId: config.formId, paymentToken })
			);
			// the quote port, wrapped so the payment surface hears of the quote on the press and
			// again once it lands — `quoteThrough` in ./surface.ts says why both.
			const quote = quoteThrough(surface, post);
			return {
				input: {
					config,
					ports: {
						quote,
						confirm: surface.confirm,
						resume: surface.resume,
						status,
						approval: async (input) => ({ state: await approval(input) }),
						estimate,
						now: () => Date.now(),
						employer,
						// a pledge's save is the press's own write with a pledge's body, told to no payment
						// surface: no processor stands behind either pledge rail.
						pledges: { id: pledgeUuid, save: post, told: pledgeTold }
					},
					...(resumeToken === null ? {} : { resume: { paymentToken: resumeToken } })
				},
				// the cadence the card reports, passed straight through. nothing is decided here: the
				// donor committed to it and each adapter behind ./surface.ts is what turns it into
				// the shape its own processor's surface is drawn in.
				cadence: surface.cadence,
				// the fund's reading, passed straight through for the reason the cadence is.
				offerFund: surface.offerFund,
				// the Venmo and IRA (QCD) options' readings, passed straight through for the fund's reason.
				offerVenmo: surface.offerVenmo,
				offerIra: surface.offerIra,
				// what the processors still up can take, passed straight through.
				repeatingUnavailable: surface.repeatingUnavailable,
				// the review step's reading and the wallet button's two reports, passed straight through
				// for the cadence's reason.
				show: surface.show,
				wallets: surface.wallets,
				// what the processors say this donor cannot use, passed straight through.
				ruledOut: surface.ruledOut,
				walletPressed: surface.walletPressed,
				claimSuccess: () => claimSuccess(resumeToken),
				searchTickers: createTickerRead(origin, config.formId),
				// the card letting go of the surface built for this configuration, and it is this
				// surface's own: a second gift is a second call here, so a door shared between them
				// would stop the live one on the orphan's behalf.
				stop: surface.stop,
				// the donor's first touch, which is when the payment scripts start (`touch` in ./surface.ts).
				touch: surface.touch
			};
		},
		// the anti-abuse challenge, passed straight through. nothing is decided here for the same
		// reason nothing is decided about the payment surface: ./challenge.ts owns which check this
		// deployment runs, and each adapter behind it what a failure of it says to a donor.
		// ../element.ts is what turns each token it mints into an event the flow accepts. the
		// address handed over is the read the config came from, which a served ALTCHA path is
		// resolved against.
		challenge: (config, mount, onToken, onUnavailable, onInteractive) => {
			if (origin === null) throw new Error('unreachable: no config is read without an origin');
			return createChallenge(config, mount, onToken, onUnavailable, {
				configUrl: configUrl(origin, config.formId),
				onInteractive
			});
		}
	};
}

/**
 * where this deployment is, per the runtime's own script tag.
 *
 * three readings, in falling order of how sure each is. `document.currentScript` is this script's
 * own element and settles it outright, where the browser still has it. then the marker the loader
 * stamped on what it installed, which is the ordinary answer once this code is running inside a
 * callback. only then a script served from under the runtime directory.
 *
 * the order matters rather than being tidiness: the marker is written by this project's own loader
 * and the path is not, so a script the org happens to serve from a directory of that name later in
 * their document must not outrank it.
 *
 * the path reading exists so the origin is still readable when the marker is absent — a tag copied
 * by hand, or written by a tag manager that strips unknown attributes. it is not a blessing of
 * pinning a hashed runtime url: that url stops being served by the next deploy, which empties the
 * directory, and the tier it is served under is `immutable`, so nothing revalidates it. the
 * supported integration point is the snippet, and it is the only one.
 */
export function runtimeOrigin(doc: Document): string | null {
	const base = doc.baseURI;
	const marked = (script: HTMLScriptElement): boolean => script.hasAttribute(RUNTIME_MARK);
	const underRuntimeDir = (script: HTMLScriptElement): boolean => isRuntimePath(script, base);
	const script =
		currentScriptIfOurs(doc, (candidate) => isRuntimeScript(candidate, base)) ??
		lastScript(doc, marked) ??
		lastScript(doc, underRuntimeDir);
	return scriptOrigin(script, base);
}

/**
 * the runtime, whole.
 *
 * registers even when the origin could not be read, because the element is what says so: it paints
 * the unavailable card carrying the sentence `loadConfig` refuses with. not registering would leave
 * an unknown tag on the page, which renders as nothing at all and reports nothing to anyone.
 */
export function startRuntime(doc: Document): void {
	defineDonateForm(createFormRuntime(runtimeOrigin(doc), doc));
}
