import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DONATE_FORM_TAG, type FormBoot } from '../element';
import type { FundReports } from '../ports';
import { CHARIOT_SCRIPT_URL } from './chariot';
import { PAYPAL_CORE_URL, type SessionOptionsLike } from './paypal';
import { RUNTIME_MARK } from './loader';
import { configUrl, createFormRuntime, runtimeOrigin } from './runtime';

// the runtime half of the embed: what the loader installs, and the only thing on a donor's page
// that knows how to talk to this deployment.
//
// every case that registers a tag redirects it to one of its own (`startIsolated`, `page`): a custom
// element name may be defined once per document, and each case needs its own runtime. the shipped
// name itself is asserted as the name the registration asks for (`requested`), never defined here.

/** a fund's window nobody opens, for the checkouts here that are not about one. */
const NO_FUND: FundReports = { opened: () => null, approved: () => {}, closed: () => {} };

const DEPLOYMENT = 'https://donate.example';
const HOST_PAGE = 'https://acme.org';
const RUNTIME_PATH = '/embed/9f2a1c4e.js';

function plantScript(src: string, mark?: string): HTMLScriptElement {
	const script = document.createElement('script');
	if (mark !== undefined) script.setAttribute(RUNTIME_MARK, mark);
	script.setAttribute('src', src);
	document.head.appendChild(script);
	return script;
}

/** the runtime's own script tag, as the loader would have left it. */
function plantRuntimeScript(): HTMLScriptElement {
	return plantScript(`${DEPLOYMENT}${RUNTIME_PATH}`, DEPLOYMENT);
}

/**
 * `document.currentScript` while a classic script is being processed. no DOM implementation lets a
 * test set it, so it is defined as an own property for the length of one case.
 */
function whileExecuting(script: HTMLScriptElement | null, body: () => void): void {
	Object.defineProperty(document, 'currentScript', { value: script, configurable: true });
	try {
		body();
	} finally {
		Object.defineProperty(document, 'currentScript', { value: null, configurable: true });
	}
}

/** one turn of the loop, which is what the element's boot needs to reach its read. */
function settle(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

let started = 0;

/**
 * `startRuntime` in modules loaded afresh, with the registration it asks for redirected to a tag of
 * its own: a name may be defined once per document, so against the real tag only the first case in
 * the file would see its own runtime answer. `requested` is the name the registration asked for.
 */
async function startIsolated() {
	vi.resetModules();
	const tag = `${DONATE_FORM_TAG}-start-${started++}`;
	const requested: string[] = [];
	vi.doMock('../element', async (importOriginal) => {
		const real = await importOriginal<typeof import('../element')>();
		return {
			...real,
			defineDonateForm: (runtime: Parameters<typeof real.defineDonateForm>[0], asked?: string) => {
				requested.push(asked ?? DONATE_FORM_TAG);
				real.defineDonateForm(runtime, tag);
			}
		};
	});
	const fresh = await import('./runtime');
	return { tag, requested, startRuntime: fresh.startRuntime };
}

function stubFetch(response: Response): ReturnType<typeof vi.fn> {
	const fetched = vi.fn(async () => response);
	vi.stubGlobal('fetch', fetched);
	return fetched;
}

type Refusal = { readonly message: string; readonly fix?: string; readonly name?: string };

/**
 * how a call refused, as the flow reads a refusal: a sentence and a fix.
 *
 * a call that resolves is the failure this asserts against, so it is turned into one rather than
 * left to a later expectation that would read as a missing property.
 */
async function refusal(work: Promise<unknown>): Promise<Refusal> {
	try {
		await work;
	} catch (error) {
		return error as Refusal;
	}
	throw new Error('the call answered instead of refusing');
}

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

// a return left in the address would be a boot that resumes, which is a touch, so no case starts
// from or leaves behind another's. bound once, since a case that makes `replaceState` refuse is
// still active when `afterEach` runs.
const replaceAddress = window.history.replaceState.bind(window.history);
const resetAddress = () => replaceAddress(null, '', '/');

beforeEach(() => {
	document.head.replaceChildren();
	document.body.replaceChildren();
	resetAddress();
});

afterEach(() => {
	vi.doUnmock('../element');
	resetAddress();
});

describe('reading a form configuration', () => {
	it('asks the deployment, not the page the form is embedded in', async () => {
		const fetched = stubFetch(json({ formId: 'frm_a8x2k9' }));
		const runtime = createFormRuntime(DEPLOYMENT, document);
		await runtime.loadConfig('frm_a8x2k9', new AbortController().signal);
		expect(fetched.mock.calls[0]?.[0]).toBe(`${DEPLOYMENT}/api/v1/forms/frm_a8x2k9/config`);
		expect(runtime.donationPage).toBe(`${DEPLOYMENT}/`);
	});

	// the element aborts the read when it leaves the document or its `form` attribute changes, and
	// that only drops anything if the signal reaches the request.
	it('passes the abort the element made through to the request', async () => {
		const fetched = vi.fn(
			(_url: unknown, init?: RequestInit) =>
				new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
				})
		);
		vi.stubGlobal('fetch', fetched);
		const reading = new AbortController();
		const read = createFormRuntime(DEPLOYMENT, document).loadConfig('frm_a8x2k9', reading.signal);
		await settle();
		const signal = (fetched.mock.calls[0]?.[1] as RequestInit | undefined)?.signal;
		expect(signal?.aborted).toBe(false);
		reading.abort();
		await expect(read).rejects.toBe(reading.signal.reason);
		expect(signal?.aborted).toBe(true);
	});

	it('makes one request for one form id read by several elements, and one for each other id', async () => {
		// each id is answered with a body of its own, so a read joined to the wrong id shows in what it returns.
		const fetched = vi.fn(async (url: unknown) =>
			json({ formId: String(url).includes('/frm_b/') ? 'b' : 'a' })
		);
		vi.stubGlobal('fetch', fetched);
		const runtime = createFormRuntime(DEPLOYMENT, document);
		const bodies = await Promise.all([
			runtime.loadConfig('frm_a', new AbortController().signal),
			runtime.loadConfig('frm_a', new AbortController().signal),
			runtime.loadConfig('frm_a', new AbortController().signal),
			runtime.loadConfig('frm_b', new AbortController().signal)
		]);
		expect(bodies).toEqual([{ formId: 'a' }, { formId: 'a' }, { formId: 'a' }, { formId: 'b' }]);
		expect(fetched).toHaveBeenCalledTimes(2);
	});

	it('reads fresh after a read that was refused', async () => {
		const runtime = createFormRuntime(DEPLOYMENT, document);
		const fetched = vi.fn(async () => new Response('Not Found', { status: 404 }));
		vi.stubGlobal('fetch', fetched);
		await refusal(runtime.loadConfig('frm_a', new AbortController().signal));
		fetched.mockImplementation(async () => json({ formId: 'x' }));
		await expect(runtime.loadConfig('frm_a', new AbortController().signal)).resolves.toEqual({
			formId: 'x'
		});
		expect(fetched).toHaveBeenCalledTimes(2);
	});

	it('reads fresh after a request that never completed', async () => {
		const runtime = createFormRuntime(DEPLOYMENT, document);
		const fetched = vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		});
		vi.stubGlobal('fetch', fetched);
		await refusal(runtime.loadConfig('frm_a', new AbortController().signal));
		fetched.mockImplementation(async () => json({ formId: 'x' }) as never);
		await expect(runtime.loadConfig('frm_a', new AbortController().signal)).resolves.toEqual({
			formId: 'x'
		});
		expect(fetched).toHaveBeenCalledTimes(2);
	});

	// the answer is not kept: a form edited since is read as it is now.
	it('reads again for a call made after an earlier read answered', async () => {
		const fetched = vi.fn(async () => json({ formId: String(fetched.mock.calls.length) }));
		vi.stubGlobal('fetch', fetched);
		const runtime = createFormRuntime(DEPLOYMENT, document);
		await expect(runtime.loadConfig('frm_a', new AbortController().signal)).resolves.toEqual({
			formId: '1'
		});
		await expect(runtime.loadConfig('frm_a', new AbortController().signal)).resolves.toEqual({
			formId: '2'
		});
	});

	it('rejects every waiter of a failing read, and reads fresh afterwards', async () => {
		const runtime = createFormRuntime(DEPLOYMENT, document);
		const fetched = vi.fn(async () => new Response('Not Found', { status: 404 }));
		vi.stubGlobal('fetch', fetched);
		const both = await Promise.allSettled([
			runtime.loadConfig('frm_a', new AbortController().signal),
			runtime.loadConfig('frm_a', new AbortController().signal)
		]);
		expect(both.map((outcome) => outcome.status)).toEqual(['rejected', 'rejected']);
		expect(fetched).toHaveBeenCalledTimes(1);
		fetched.mockImplementation(async () => json({ formId: 'x' }));
		await expect(runtime.loadConfig('frm_a', new AbortController().signal)).resolves.toEqual({
			formId: 'x'
		});
		expect(fetched).toHaveBeenCalledTimes(2);
	});

	describe('when elements leave a read that has not answered', () => {
		/** a request that answers only when told to, and rejects with its signal's reason when aborted. */
		function hanging() {
			const requests: { signal: AbortSignal; answer: (response: Response) => void }[] = [];
			const fetched = vi.fn(
				(_url: unknown, init?: RequestInit) =>
					new Promise<Response>((resolve, reject) => {
						const signal = init?.signal as AbortSignal;
						requests.push({ signal, answer: resolve });
						signal.addEventListener('abort', () => reject(signal.reason));
					})
			);
			vi.stubGlobal('fetch', fetched);
			return { fetched, requests };
		}

		it('keeps the request for those still waiting, and aborts it when the last leaves', async () => {
			const { requests } = hanging();
			const runtime = createFormRuntime(DEPLOYMENT, document);
			const first = new AbortController();
			const second = new AbortController();
			const left = runtime.loadConfig('frm_a', first.signal);
			const last = runtime.loadConfig('frm_a', second.signal);
			await settle();
			const request = requests[0];
			expect(requests).toHaveLength(1);

			first.abort();
			await expect(left).rejects.toBe(first.signal.reason);
			expect(request?.signal.aborted).toBe(false);

			second.abort();
			await expect(last).rejects.toBe(second.signal.reason);
			expect(request?.signal.aborted).toBe(true);
		});

		it('aborts a read at once for a caller that arrives already aborted and is alone', async () => {
			const { requests } = hanging();
			const runtime = createFormRuntime(DEPLOYMENT, document);
			const gone = new AbortController();
			gone.abort();
			await expect(runtime.loadConfig('frm_a', gone.signal)).rejects.toBe(gone.signal.reason);
			await settle();
			expect(requests).toHaveLength(1);
			expect(requests.every((request) => request.signal.aborted)).toBe(true);
		});

		it('leaves the request to those waiting when a caller arrives already aborted', async () => {
			const { requests } = hanging();
			const runtime = createFormRuntime(DEPLOYMENT, document);
			const waiting = runtime.loadConfig('frm_a', new AbortController().signal);
			await settle();
			const gone = new AbortController();
			gone.abort();
			await expect(runtime.loadConfig('frm_a', gone.signal)).rejects.toBe(gone.signal.reason);
			expect(requests).toHaveLength(1);
			expect(requests[0]?.signal.aborted).toBe(false);
			requests[0]?.answer(json({ formId: 'x' }));
			await expect(waiting).resolves.toEqual({ formId: 'x' });
		});

		it('keeps the answer for the one still waiting', async () => {
			const { requests } = hanging();
			const runtime = createFormRuntime(DEPLOYMENT, document);
			const leaving = new AbortController();
			const left = runtime.loadConfig('frm_a', leaving.signal);
			const staying = runtime.loadConfig('frm_a', new AbortController().signal);
			await settle();
			leaving.abort();
			await expect(left).rejects.toBe(leaving.signal.reason);
			requests[0]?.answer(json({ formId: 'kept' }));
			await expect(staying).resolves.toEqual({ formId: 'kept' });
		});

		// a caller's signal outlives its read, and the abort that lands late is nobody's to act on: it
		// must not drop or abort the newer read a later caller has started for the same form.
		it('leaves a newer read of the same form alone when a caller aborts after its own read answered', async () => {
			const { fetched, requests } = hanging();
			const runtime = createFormRuntime(DEPLOYMENT, document);
			const early = new AbortController();
			const answered = runtime.loadConfig('frm_a', early.signal);
			await settle();
			requests[0]?.answer(json({ formId: 'old' }));
			await expect(answered).resolves.toEqual({ formId: 'old' });

			const newer = runtime.loadConfig('frm_a', new AbortController().signal);
			await settle();
			expect(fetched).toHaveBeenCalledTimes(2);

			early.abort();
			await settle();
			expect(requests[1]?.signal.aborted).toBe(false);
			const joining = runtime.loadConfig('frm_a', new AbortController().signal);
			await settle();
			expect(fetched).toHaveBeenCalledTimes(2);

			requests[1]?.answer(json({ formId: 'new' }));
			await expect(Promise.all([newer, joining])).resolves.toEqual([
				{ formId: 'new' },
				{ formId: 'new' }
			]);
		});

		// the replacement read is the live one for its form id, and the old read's own ending must not
		// drop it from under a caller who would otherwise share it.
		it('shares a replacement read with a caller joining as the read it replaced answers', async () => {
			const { fetched, requests } = hanging();
			const runtime = createFormRuntime(DEPLOYMENT, document);
			const leaving = new AbortController();
			const left = runtime.loadConfig('frm_a', leaving.signal);
			const staying = runtime.loadConfig('frm_a', new AbortController().signal);
			await settle();
			leaving.abort();
			await expect(left).rejects.toBe(leaving.signal.reason);
			const replacement = runtime.loadConfig('frm_a', new AbortController().signal);
			await settle();
			expect(fetched).toHaveBeenCalledTimes(2);

			requests[0]?.answer(json({ formId: 'old' }));
			await expect(staying).resolves.toEqual({ formId: 'old' });
			const joining = runtime.loadConfig('frm_a', new AbortController().signal);
			await settle();
			expect(fetched).toHaveBeenCalledTimes(2);

			requests[1]?.answer(json({ formId: 'new' }));
			await expect(Promise.all([replacement, joining])).resolves.toEqual([
				{ formId: 'new' },
				{ formId: 'new' }
			]);
		});

		it('shares a replacement read with a caller joining as the read it replaced is aborted', async () => {
			const { fetched, requests } = hanging();
			const runtime = createFormRuntime(DEPLOYMENT, document);
			const first = new AbortController();
			const second = new AbortController();
			const left = runtime.loadConfig('frm_a', first.signal);
			const last = runtime.loadConfig('frm_a', second.signal);
			await settle();
			first.abort();
			await expect(left).rejects.toBe(first.signal.reason);
			const replacement = runtime.loadConfig('frm_a', new AbortController().signal);
			await settle();
			expect(fetched).toHaveBeenCalledTimes(2);

			second.abort();
			await expect(last).rejects.toBe(second.signal.reason);
			expect(requests[0]?.signal.aborted).toBe(true);
			const joining = runtime.loadConfig('frm_a', new AbortController().signal);
			await settle();
			expect(fetched).toHaveBeenCalledTimes(2);
			expect(requests[1]?.signal.aborted).toBe(false);

			requests[1]?.answer(json({ formId: 'new' }));
			await expect(Promise.all([replacement, joining])).resolves.toEqual([
				{ formId: 'new' },
				{ formId: 'new' }
			]);
		});

		it('starts a new request for a call made after the last waiter left', async () => {
			const { fetched, requests } = hanging();
			const runtime = createFormRuntime(DEPLOYMENT, document);
			const leaving = new AbortController();
			const left = runtime.loadConfig('frm_a', leaving.signal);
			await settle();
			leaving.abort();
			await expect(left).rejects.toBe(leaving.signal.reason);
			const again = runtime.loadConfig('frm_a', new AbortController().signal);
			await settle();
			expect(fetched).toHaveBeenCalledTimes(2);
			expect(requests[1]?.signal.aborted).toBe(false);
			requests[1]?.answer(json({ formId: 'again' }));
			await expect(again).resolves.toEqual({ formId: 'again' });
		});
	});

	// an element leaves a read that hangs when its own deadline passes, and its try again must not
	// join the request it just gave up on while another copy of the form still waits there.
	it('reads fresh for a caller after one leaves a read others still wait on', async () => {
		let answerFirst: (response: Response) => void = () => {};
		const fetched = vi.fn(
			(_url: unknown, init?: RequestInit) =>
				new Promise<Response>((resolve, reject) => {
					if (fetched.mock.calls.length === 1) answerFirst = resolve;
					else resolve(json({ formId: 'fresh' }));
					init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
				})
		);
		vi.stubGlobal('fetch', fetched);
		const runtime = createFormRuntime(DEPLOYMENT, document);
		const leaving = new AbortController();
		const left = runtime.loadConfig('frm_a', leaving.signal);
		const staying = runtime.loadConfig('frm_a', new AbortController().signal);
		await settle();
		const firstSignal = (fetched.mock.calls[0]?.[1] as RequestInit | undefined)?.signal;
		leaving.abort();
		await expect(left).rejects.toBe(leaving.signal.reason);
		await expect(runtime.loadConfig('frm_a', new AbortController().signal)).resolves.toEqual({
			formId: 'fresh'
		});
		expect(fetched).toHaveBeenCalledTimes(2);
		expect(firstSignal?.aborted).toBe(false);
		answerFirst(json({ formId: 'first' }));
		await expect(staying).resolves.toEqual({ formId: 'first' });
	});

	// ../config.ts is what decides whether a body can be solicited on, and it treats the value as
	// untrusted. checking anything here would be a second, weaker copy of that.
	it('hands back what came off the wire, unread', async () => {
		stubFetch(json({ formId: 'frm_a8x2k9', nothingElse: true }));
		const body = await createFormRuntime(DEPLOYMENT, document).loadConfig(
			'frm_a8x2k9',
			new AbortController().signal
		);
		expect(body).toEqual({ formId: 'frm_a8x2k9', nothingElse: true });
	});

	// a 404 is one of the ways this read fails, not the only one, and every one of them ends the
	// same way: the read fails and the element paints its unavailable card. the sentence it paints
	// has to name the request that failed.
	it('fails with a sentence naming the request when the endpoint answers 404', async () => {
		stubFetch(new Response('Not Found', { status: 404 }));
		const failure = await refusal(
			createFormRuntime(DEPLOYMENT, document).loadConfig('frm_a8x2k9', new AbortController().signal)
		);
		expect(failure.message.length).toBeGreaterThan(0);
		expect(failure.fix).toContain('/api/v1/forms/frm_a8x2k9/config');
		expect(failure.fix).toContain('404');
	});

	// a 4xx from this API carries its own sentence and its own fix, and flattening those to a
	// status code would spend the whole reason they are written that way.
	it('keeps the words the api answered with', async () => {
		stubFetch(
			json(
				{
					error: 'form_not_published',
					message: 'That form is not live yet.',
					fix: 'Publish it first.'
				},
				409
			)
		);
		const failure = await refusal(
			createFormRuntime(DEPLOYMENT, document).loadConfig('frm_a8x2k9', new AbortController().signal)
		);
		expect(failure.message).toBe('That form is not live yet.');
		expect(failure.fix).toBe('Publish it first.');
	});

	// with no origin there is nowhere to ask. guessing the page's own origin would ask the org's
	// site for this deployment's api, so it says so instead and the card carries the reason.
	it('refuses to invent a deployment when the loader could not name one', async () => {
		const fetched = stubFetch(json({}));
		const failure = await refusal(
			createFormRuntime(null, document).loadConfig('frm_a8x2k9', new AbortController().signal)
		);
		expect(fetched).not.toHaveBeenCalled();
		expect(failure.fix).toContain('/embed.js');
	});

	// the case the `!response.ok` branch above does not cover. a cross-origin GET the served
	// headers do not admit — a page whose origin the form does not name — is refused by the
	// browser before any status is readable, so `fetch` rejects outright. left unwrapped that
	// reaches the card as "Failed to fetch" with no fix at all.
	it('turns a request that never completed into a sentence naming CORS', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				throw new TypeError('Failed to fetch');
			})
		);
		const failure = await refusal(
			createFormRuntime(DEPLOYMENT, document).loadConfig('frm_a8x2k9', new AbortController().signal)
		);
		expect(failure.message).not.toBe('Failed to fetch');
		expect(failure.fix).toContain('Access-Control-Allow-Origin');
		expect(failure.fix).toContain(`${DEPLOYMENT}/api/v1/forms/frm_a8x2k9/config`);
	});

	// an abort is not a failure to report. the element aborts this read when it leaves the document
	// or its `form` attribute changes, and answers an aborted read by rendering nothing — dressing
	// it up as an `EmbedFailure` would paint a failure card for a form nobody is looking at.
	it('re-throws an abort untouched', async () => {
		const reading = new AbortController();
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				reading.abort();
				const aborted = new Error('the read was aborted');
				aborted.name = 'AbortError';
				throw aborted;
			})
		);
		const thrown = await refusal(
			createFormRuntime(DEPLOYMENT, document).loadConfig('frm_a8x2k9', reading.signal)
		);
		expect(thrown.name).toBe('AbortError');
		expect(thrown.fix).toBeUndefined();
	});

	// `null` is a valid json document, so a body of `null` is the deployment answering, not the
	// deployment answering with html. ../config.ts is what turns it into the unreadable-config card.
	it('hands back a null body as a body', async () => {
		stubFetch(json(null));
		const body = await createFormRuntime(DEPLOYMENT, document).loadConfig(
			'frm_a8x2k9',
			new AbortController().signal
		);
		expect(body).toBeNull();
	});

	it('distinguishes a body that is not json from one that is', async () => {
		stubFetch(new Response('<!doctype html><title>hello</title>', { status: 200 }));
		const failure = await refusal(
			createFormRuntime(DEPLOYMENT, document).loadConfig('frm_a8x2k9', new AbortController().signal)
		);
		expect(failure.fix).toContain('not JSON');
	});

	// the api is this deployment and its words are put on screen with `createTextNode`, so there is
	// no markup path — but a misconfigured deployment can still answer with a body of any length,
	// and there is a donor in front of the card.
	it('caps how much of a sentence the api supplied reaches the card', async () => {
		const long = 'x'.repeat(5000);
		stubFetch(json({ error: 'nope', message: long, fix: long }, 400));
		const failure = await refusal(
			createFormRuntime(DEPLOYMENT, document).loadConfig('frm_a8x2k9', new AbortController().signal)
		);
		expect(failure.message.length).toBeLessThan(long.length);
		expect(failure.message.length).toBeLessThanOrEqual(400);
		expect((failure.fix ?? '').length).toBeLessThanOrEqual(400);
	});

	it('builds the same url the request is asserted against', () => {
		expect(configUrl(DEPLOYMENT, 'frm_a8x2k9')).toBe(
			`${DEPLOYMENT}/api/v1/forms/frm_a8x2k9/config`
		);
	});
});

describe('the anti-abuse challenge', () => {
	// the served path is relative, and the page it would otherwise resolve against is the host's.
	it('reads an ALTCHA challenge from the deployment, not the page the form is embedded in', async () => {
		const fetched = vi.fn((_input: RequestInfo | URL) => new Promise<Response>(() => {}));
		vi.stubGlobal('fetch', fetched);
		const challenge = createFormRuntime(DEPLOYMENT, document).challenge(
			{ formId: 'frm_a8x2k9', altchaChallengeUrl: '/api/v1/forms/frm_a8x2k9/challenge' } as never,
			document.createElement('div'),
			() => {},
			() => {},
			() => {}
		);
		await settle();
		challenge.stop();

		expect(fetched.mock.calls[0]?.[0]).toBe(`${DEPLOYMENT}/api/v1/forms/frm_a8x2k9/challenge`);
	});
});

describe('the employer write the shipped ports make', () => {
	it('posts to the deployment that served the runtime', async () => {
		const fetched = stubFetch(json({ ok: true }));
		const employer = createFormRuntime(DEPLOYMENT, document).checkout(
			{
				formId: 'frm_a8x2k9',
				providers: [{ name: 'stripe', publishableKey: 'pk_live_x' }],
				currencies: [{ code: 'USD', suggestedAmountsMinor: [], feeRules: {} }],
				minAmountMinor: 500,
				paymentMethods: ['card']
			} as never,
			document.createElement('div'),
			() => {},
			() => {},
			'first',
			NO_FUND
		).input.ports.employer;

		await employer?.(
			{ formId: 'frm_a8x2k9', giftToken: 'tok', employer: 'Northwind' },
			new AbortController().signal
		);
		expect(fetched.mock.calls[0]?.[0]).toBe(
			`${DEPLOYMENT}/api/v1/forms/frm_a8x2k9/gifts/tok/employer`
		);
	});
});

describe('the pledge ports the shipped runtime makes', () => {
	const pledges = () =>
		createFormRuntime(DEPLOYMENT, document).checkout(
			{
				formId: 'frm_a8x2k9',
				providers: [{ name: 'stripe', publishableKey: 'pk_live_x' }],
				currencies: [{ code: 'USD', suggestedAmountsMinor: [], feeRules: {} }],
				minAmountMinor: 500,
				paymentMethods: ['card', 'ira_qcd']
			} as never,
			document.createElement('div'),
			() => {},
			() => {},
			'first',
			NO_FUND,
			document.createElement('div')
		).input.ports.pledges;

	it('mints a fresh UUID for each pledge', () => {
		const ports = pledges();
		const first = ports?.id();
		expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
		expect(ports?.id()).not.toBe(first);
	});

	it('mints one on an http page too, where `crypto.randomUUID` is not offered', () => {
		// an insecure context's `crypto` keeps `getRandomValues` alone (MDN, Crypto.getRandomValues).
		const random = crypto.getRandomValues.bind(crypto);
		vi.stubGlobal('crypto', { getRandomValues: random });
		const ports = pledges();
		const first = ports?.id();
		expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
		expect(ports?.id()).not.toBe(first);
	});

	it('saves to the donations write and tells on the pledge, on the deployment that served it', async () => {
		const fetched = stubFetch(json({ ok: true }));
		const ports = pledges();

		await ports?.told({ formId: 'frm_a8x2k9', pledgeId: 'p1' });
		await ports?.save({ formId: 'frm_a8x2k9' } as never).catch(() => {});

		expect(fetched.mock.calls.map((call) => call[0])).toEqual([
			`${DEPLOYMENT}/api/v1/forms/frm_a8x2k9/donations/p1/told`,
			`${DEPLOYMENT}/api/v1/forms/frm_a8x2k9/donations`
		]);
	});
});

describe('the clock the shipped ports read', () => {
	// the clock is a port so a ten-day window can be asserted in a millisecond, but the shipped
	// one has to be the real clock or every deadline the flow reads is wrong.
	it('is the real one', () => {
		const before = Date.now();
		const read = createFormRuntime(DEPLOYMENT, document)
			.checkout(
				{
					formId: 'frm_a8x2k9',
					providers: [{ name: 'stripe', publishableKey: 'pk_live_x' }],
					currencies: [{ code: 'USD', suggestedAmountsMinor: [], feeRules: {} }],
					minAmountMinor: 500,
					paymentMethods: ['card']
				} as never,
				document.createElement('div'),
				() => {},
				() => {},
				'first',
				NO_FUND
			)
			.input.ports.now();

		expect(read).toBeGreaterThanOrEqual(before);
		expect(read).toBeLessThanOrEqual(Date.now());
	});
});

// where this deployment is, per the runtime's own script tag — the same question ./loader.ts
// answers for the loader, against a different tag and with one more reading available.
//
// this is not decoration. every other case in this file hands `createFormRuntime` an origin
// directly, and `startRuntime` is watched only through the tag it defines and the card it paints —
// both of which happen whatever origin resolved, because a stubbed fetch answers every url the
// same. replace this function's body with `doc.location.origin` and all of that stays green. what
// catches it is the identity asserted here and the end-to-end read below.
describe('finding the deployment from the runtime', () => {
	it('reads the origin off the tag the loader marked', () => {
		plantRuntimeScript();
		whileExecuting(null, () => {
			expect(document.location.origin).not.toBe(DEPLOYMENT);
			expect(runtimeOrigin(document)).toBe(DEPLOYMENT);
		});
	});

	// a tag copied by hand, or written by a tag manager that strips unknown attributes, carries no
	// marker. the directory it is served from is what is left to go on.
	it('reads the origin off an unmarked tag under the runtime directory', () => {
		plantScript(`${DEPLOYMENT}${RUNTIME_PATH}`);
		whileExecuting(null, () => {
			expect(runtimeOrigin(document)).toBe(DEPLOYMENT);
		});
	});

	// the marker is written by this project's own loader and a path is not, so a script the org
	// happens to serve from a directory of that name — later in the document, which is where the
	// last-match fallback would otherwise find it — must not outrank the marked one.
	it('prefers the marked tag over a later one that merely shares the path', () => {
		plantRuntimeScript();
		plantScript(`${HOST_PAGE}${RUNTIME_PATH}`);
		whileExecuting(null, () => {
			expect(runtimeOrigin(document)).toBe(DEPLOYMENT);
		});
	});

	it('reads its own element first, where the browser still has it', () => {
		const mine = plantScript(`${DEPLOYMENT}${RUNTIME_PATH}`);
		plantScript(`${HOST_PAGE}${RUNTIME_PATH}`, HOST_PAGE);
		whileExecuting(mine, () => {
			expect(runtimeOrigin(document)).toBe(DEPLOYMENT);
		});
	});

	// a foreign currentScript is not an answer, for the reason it is not one in ./loader.ts: taking
	// it hands back the org's own domain and every read then goes to a site that serves no api.
	it('refuses a currentScript that is not a runtime of ours', () => {
		const theirs = plantScript(`${HOST_PAGE}/bundle.js`);
		whileExecuting(theirs, () => {
			expect(runtimeOrigin(document)).toBeNull();
		});
	});

	it('answers with nothing for a src that names no origin', () => {
		const inline = plantScript('data:text/javascript,void 0');
		whileExecuting(inline, () => {
			expect(runtimeOrigin(document)).toBeNull();
		});
	});

	it('answers with nothing when no script on the page is one of ours', () => {
		plantScript(`${HOST_PAGE}/vendor/analytics.js`);
		whileExecuting(null, () => {
			expect(runtimeOrigin(document)).toBeNull();
		});
	});
});

describe('registering the element', () => {
	// the whole embed, end to end and in the shipped order: a marked runtime tag on the page, the
	// registration, an element, and the one request that comes out of it. this is what holds
	// `runtimeOrigin` to an answer — the url asserted here is the org's page origin if it resolves
	// anything else.
	it('reads the form configuration from the deployment it was served from', async () => {
		const { tag, startRuntime } = await startIsolated();
		plantRuntimeScript();
		const fetched = stubFetch(new Response('Not Found', { status: 404 }));
		startRuntime(document);

		const host = document.createElement(tag);
		host.setAttribute('form', 'frm_a8x2k9');
		document.body.appendChild(host);
		await settle();

		expect(fetched.mock.calls[0]?.[0]).toBe(`${DEPLOYMENT}/api/v1/forms/frm_a8x2k9/config`);
	});

	it('defines the permanent tag', async () => {
		const { tag, requested, startRuntime } = await startIsolated();
		plantRuntimeScript();
		stubFetch(new Response('Not Found', { status: 404 }));
		expect(customElements.get(tag)).toBeUndefined();
		startRuntime(document);
		expect(requested).toEqual([DONATE_FORM_TAG]);
		expect(customElements.get(tag)).toBeDefined();
	});

	// the tag renders once it is defined, which is the half of the lifecycle a lightweight DOM can
	// show. the other half — an element already parsed into the page being upgraded by the
	// registration that arrives after it, which is what the snippet actually does — is in
	// ./runtime.browser.spec.ts: happy-dom's `customElements.define` performs no upgrade of
	// existing elements and its `customElements.upgrade` is a no-op, so an assertion about it here
	// would be an assertion about the fixture.
	it('renders a card for an element placed on the page after it', async () => {
		const { tag, startRuntime } = await startIsolated();
		plantRuntimeScript();
		stubFetch(new Response('Not Found', { status: 404 }));
		startRuntime(document);

		const host = document.createElement(tag);
		host.setAttribute('form', 'frm_a8x2k9');
		document.body.appendChild(host);

		// by name rather than by position: the element's live region is in front of every card it
		// shows (`#show` in ../element.ts), and it is the card that is being asserted here.
		expect(host.shadowRoot?.querySelector('[part~="card"]')).not.toBeNull();
	});

	// the loader installs the runtime once, but a page can hold a hand-written script tag beside a
	// pasted snippet. a second registration of a defined name throws.
	it('survives being started twice', async () => {
		const { tag, startRuntime } = await startIsolated();
		plantRuntimeScript();
		stubFetch(new Response('Not Found', { status: 404 }));
		startRuntime(document);
		expect(() => startRuntime(document)).not.toThrow();
		expect(customElements.get(tag)).toBeDefined();
	});
});

describe('the quote port the element is handed', () => {
	// the port itself is ./api.ts's and is asserted in ./api.spec.ts. what is this file's is the
	// composition around it: the answer is handed to ./stripe.ts's surface on the way back, and a
	// wrap that swallowed or rewrote it would be a total the provider's fields never learned.
	/** what one press sends, as `QuoteRequest` in ../v1.ts shapes it. */
	const SUBMISSION = {
		formId: 'frm_a8x2k9',
		amountMinor: 2500,
		currency: 'USD',
		frequency: 'one_time',
		method: 'card',
		coversFee: false,
		email: 'donor@example.org',
		firstName: 'Ada',
		lastName: 'Lovelace',
		consentedToContact: false,
		turnstileToken: 'tok'
	} as const;

	/**
	 * the port as the element gets it: built per configuration, off one deployment's origin. the card's
	 * own loader is a stub, since a press reaches `touch()` and would otherwise inject the provider's
	 * script and arm its deadline against the real one.
	 */
	async function quotePort() {
		vi.resetModules();
		const loadStripe = vi.fn(async () => null);
		vi.doMock('@stripe/stripe-js/pure', () => ({ loadStripe }));
		const fresh = await import('./runtime');
		const checkout = fresh.createFormRuntime(DEPLOYMENT, document).checkout(
			{
				formId: SUBMISSION.formId,
				currencies: [{ code: 'USD', suggestedAmountsMinor: [], feeRules: {} }],
				frequencies: ['one_time'],
				paymentMethods: ['card'],
				providers: [{ name: 'stripe', publishableKey: 'pk_test_x' }]
			} as never,
			document.createElement('div'),
			() => {},
			() => {},
			'first',
			NO_FUND
		);
		return { quote: checkout.input.ports.quote, stop: checkout.stop, loadStripe };
	}

	afterEach(() => {
		vi.doUnmock('@stripe/stripe-js/pure');
		vi.resetModules();
	});

	it('reaches the deployment and answers with what the deployment minted', async () => {
		const fetched = stubFetch(json({ paymentToken: 'pi_secret', feeMinor: 41, totalMinor: 2541 }));
		const { quote, stop, loadStripe } = await quotePort();

		try {
			await expect(quote(SUBMISSION)).resolves.toEqual({
				paymentToken: 'pi_secret',
				feeMinor: 41,
				totalMinor: 2541
			});
			expect(fetched.mock.calls[0]?.[0]).toBe(`${DEPLOYMENT}/api/v1/forms/frm_a8x2k9/donations`);
			// the press is a touch, and it lands on the stub rather than the provider's script.
			expect(loadStripe).toHaveBeenCalledTimes(1);
			expect(document.querySelector('script[src]')).toBeNull();
		} finally {
			stop();
		}
	});
});

describe('the approval read a closed PayPal window is settled by', () => {
	afterEach(() => {
		vi.resetModules();
	});

	// a surface handed no read answers every closed window as unconfirmed, and still type-checks. in
	// modules loaded afresh, since ./paypal.ts holds one SDK instance per page.
	it('asks the deployment about the form and the token the window was opened on', async () => {
		vi.resetModules();
		const opened: SessionOptionsLike[] = [];
		vi.stubGlobal('paypal', {
			version: '6.0.0',
			createInstance: async () => ({
				findEligibleMethods: async () => ({ isEligible: () => true }),
				createPayPalOneTimePaymentSession: (options: SessionOptionsLike) => {
					opened.push(options);
					return { start: async () => {}, destroy: () => {}, cancel: () => {} };
				}
			})
		});
		const fetched = stubFetch(json({ state: 'unapproved' }));
		const fresh = await import('./runtime');
		const checkout = fresh.createFormRuntime(DEPLOYMENT, document).checkout(
			{
				formId: 'frm_a8x2k9',
				currencies: [{ code: 'USD', suggestedAmountsMinor: [], feeRules: {} }],
				frequencies: ['one_time'],
				paymentMethods: ['paypal'],
				providers: [{ name: 'paypal', publishableKey: 'live_client_id' }]
			} as never,
			document.createElement('div'),
			() => {},
			() => {},
			'first',
			NO_FUND
		);
		try {
			checkout.touch?.();
			await vi.waitFor(() => expect(opened).toHaveLength(1));
			const confirming = checkout.input.ports.confirm({
				paymentToken: '5O190127TN364715T',
				method: 'paypal',
				mandateAccepted: false
			});
			await vi.waitFor(() => expect(opened).toHaveLength(2));
			opened[1]?.onCancel({});
			await expect(confirming).resolves.toEqual({ kind: 'unfinished' });
			expect(fetched.mock.calls[0]?.[0]).toBe(
				`${DEPLOYMENT}/api/v1/forms/frm_a8x2k9/approvals/5O190127TN364715T`
			);
		} finally {
			checkout.stop();
		}
	});

	// the settling screen's timer reads the same answer through the machine's port: lose this
	// one wiring and every other test still passes while no donor is ever told.
	it.each(['declined', 'collected'] as const)(
		'hands the machine a %s payment result',
		async (state) => {
			const fetched = stubFetch(json({ state }));
			const approval = createFormRuntime(DEPLOYMENT, document).checkout(
				{
					formId: 'frm_a8x2k9',
					providers: [{ name: 'paypal', publishableKey: 'live_client_id' }],
					currencies: [{ code: 'USD', suggestedAmountsMinor: [], feeRules: {} }],
					frequencies: ['one_time'],
					minAmountMinor: 500,
					paymentMethods: ['paypal']
				} as never,
				document.createElement('div'),
				() => {},
				() => {},
				'first',
				NO_FUND
			).input.ports.approval;

			await expect(
				approval?.({ formId: 'frm_a8x2k9', paymentToken: '5O190127TN364715T' })
			).resolves.toEqual({ state });
			expect(fetched.mock.calls[0]?.[0]).toBe(
				`${DEPLOYMENT}/api/v1/forms/frm_a8x2k9/approvals/5O190127TN364715T`
			);
		}
	);
});

describe('the rails a runtime offers', () => {
	/** as much of a configuration as building the ports reads. */
	const config = (paymentMethods: readonly string[]) =>
		({
			formId: 'frm_a8x2k9',
			providers: [{ name: 'stripe', publishableKey: 'pk_live_x' }],
			currencies: [{ code: 'USD', suggestedAmountsMinor: [], feeRules: {} }],
			minAmountMinor: 500,
			paymentMethods
		}) as never;

	const checkoutFor = (paymentMethods: readonly string[]) =>
		createFormRuntime(DEPLOYMENT, document).checkout(
			config(paymentMethods),
			document.createElement('div'),
			() => {},
			() => {},
			'first',
			NO_FUND
		);

	const inputFor = (paymentMethods: readonly string[]) => checkoutFor(paymentMethods).input;

	// every rail a config may name is one ./stripe.ts can carry to a confirmation, so nothing is
	// dropped on the way in. `paymentMethods` is what the fee row prices against and what a reported
	// rail is tested against, and a rail narrowed away here would be this runtime overruling the
	// account that was actually asked — a donor shown fewer ways to pay than the deployment approved.
	it('runs the flow on the rails the config was served with', () => {
		expect(inputFor(['card', 'ach', 'apple_pay']).config.paymentMethods).toEqual([
			'card',
			'ach',
			'apple_pay'
		]);
	});

	it('leaves a form that offers nothing but wallets exactly as it was served', () => {
		expect(inputFor(['apple_pay', 'google_pay']).config.paymentMethods).toEqual([
			'apple_pay',
			'google_pay'
		]);
	});

	// a surface is built per configuration, and a second gift is a second call here — so the door
	// onto each one has to be that surface's own. one shared door would stop the live surface on
	// behalf of the orphan, which is the defect inverted rather than fixed. calling it is what
	// proves the door is wired to a surface at all: an unwired one throws on the way through.
	it('hands back a teardown of its own for every surface it builds', () => {
		const first = checkoutFor(['card']);
		const second = checkoutFor(['card']);

		expect(first.stop).not.toBe(second.stop);
		expect(() => {
			first.stop();
			second.stop();
		}).not.toThrow();
	});
});

describe('a donor coming back from their bank', () => {
	const config = {
		formId: 'frm_a8x2k9',
		providers: [{ name: 'stripe', publishableKey: 'pk_live_x' }],
		currencies: [{ code: 'USD', suggestedAmountsMinor: [], feeRules: {} }],
		minAmountMinor: 500,
		paymentMethods: ['card']
	} as never;

	/** the same form under another id, which is what a second element on one page is. */
	const OTHER = { ...(config as object), formId: 'frm_b3n7p1' } as never;

	/**
	 * the page the donor came back to, before anything on it has booted.
	 *
	 * bound once, ahead of any case that makes `replaceState` refuse: putting a url in front of the
	 * runtime is the harness arriving at the page, not the runtime rewriting it, and a host that
	 * refuses the one still lets the donor land on the other.
	 */
	const arriveAt = window.history.replaceState.bind(window.history);
	const returnedTo = (search: string) => arriveAt(null, '', `/give${search}`);

	/** a document that will not let its own url be rewritten — sandboxed, or opaque-origin. */
	const refusesRewrite = () =>
		vi.spyOn(window.history, 'replaceState').mockImplementation(() => {
			throw new DOMException('The operation is insecure.', 'SecurityError');
		});

	/** the same document's storage, which an opaque origin refuses on the property access itself. */
	function refusesStorage(): void {
		const original = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
		Object.defineProperty(window, 'sessionStorage', {
			configurable: true,
			get() {
				throw new DOMException('The operation is insecure.', 'SecurityError');
			}
		});
		restoreStorage = () => {
			if (original === undefined) Reflect.deleteProperty(window, 'sessionStorage');
			else Object.defineProperty(window, 'sessionStorage', original);
		};
	}

	let restoreStorage: (() => void) | null = null;

	beforeEach(() => {
		window.sessionStorage.clear();
	});

	afterEach(() => {
		restoreStorage?.();
		restoreStorage = null;
	});

	/**
	 * one element booting on that page, which is where a return is claimed or is not.
	 *
	 * the boot says which kind it is, because a runtime cannot tell a second element apart from an
	 * element booting a second time: both are a second `checkout` for the same form id.
	 */
	const bootOn = (
		runtime: ReturnType<typeof createFormRuntime>,
		on: never = config,
		boot: FormBoot = 'first'
	) =>
		runtime.checkout(
			on,
			document.createElement('div'),
			() => {},
			() => {},
			boot,
			NO_FUND
		).input;

	const bootedWith = (search: string) => {
		returnedTo(search);
		return bootOn(createFormRuntime(DEPLOYMENT, document));
	};

	/** the stamp `returnUrl` in ./stripe.ts puts on the url it sends a donor away to. */
	const stamped = (formId: string) => `bg_donate_form=${formId}`;
	const RETURN = 'payment_intent_client_secret=pi_1_secret_x&payment_intent=pi_1';

	// the donor left for their bank and came back cross-origin into a context that remembers
	// nothing. the token in the URL is the only thing carried across, and it is what boots the
	// flow into a resume rather than onto an empty form for someone who has already paid.
	it('boots into a resume on the token the URL carried', () => {
		const input = bootedWith(`?${stamped('frm_a8x2k9')}&${RETURN}`);

		expect(input.resume).toEqual({ paymentToken: 'pi_1_secret_x' });
	});

	it('boots into a resume on a setup intent’s return and takes its parameters off too', () => {
		const input = bootedWith(
			`?campaign=spring&${stamped('frm_a8x2k9')}&setup_intent=seti_1&setup_intent_client_secret=seti_1_secret_x&redirect_status=succeeded`
		);

		expect(input.resume).toEqual({ paymentToken: 'seti_1_secret_x' });
		expect(window.location.search).toBe('?campaign=spring');
	});

	// left in place they outlive the gift they name: a reload weeks later would paint a thank-you
	// for a donation long since receipted, and the form on that page could never be used again. the
	// stamp goes with them, because it is this project's own parameter and its work is done the
	// moment the return is claimed.
	it('takes those parameters and its own stamp back off the host’s URL', () => {
		bootedWith(`?campaign=spring&${stamped('frm_a8x2k9')}&${RETURN}&redirect_status=succeeded`);

		expect(window.location.search).toBe('?campaign=spring');
	});

	// a resume belongs to one gift rather than to one page load. "Give again" is `#reboot` in
	// ../element.ts, which is a second checkout on the same runtime — carrying the old token into it
	// paints the thank-you for the gift that already settled, and the form on that page can never be
	// used a second time.
	it('hands no return to an element that says it is booting again', () => {
		returnedTo(`?${stamped('frm_a8x2k9')}&${RETURN}`);
		const runtime = createFormRuntime(DEPLOYMENT, document);

		expect(bootOn(runtime).resume).toEqual({ paymentToken: 'pi_1_secret_x' });
		expect(bootOn(runtime, config, 'again').resume).toBeUndefined();
	});

	// a page may hold the same form twice — the hero and the footer of a donation page is the
	// ordinary reason — and the donor gave to that form, so both should say so. the url can only be
	// read once, so the claim is held and served to every element booting on that id for the first
	// time; whichever of them read it first is not the one that gets to keep it.
	it('serves the return it claimed to a second element booting on the same form', () => {
		returnedTo(`?${stamped('frm_a8x2k9')}&${RETURN}`);
		const runtime = createFormRuntime(DEPLOYMENT, document);

		expect(bootOn(runtime).resume).toEqual({ paymentToken: 'pi_1_secret_x' });
		expect(bootOn(runtime).resume).toEqual({ paymentToken: 'pi_1_secret_x' });
		// and the url was emptied once, by the read that claimed it.
		expect(window.location.search).toBe('');
	});

	// two elements on one page share the runtime the loader installed, and the return belongs to
	// exactly one of them. the other is a form the donor never gave to, painting a thank-you.
	it('leaves the form the return does not name to boot fresh beside it', () => {
		returnedTo(`?${stamped('frm_a8x2k9')}&${RETURN}`);
		const runtime = createFormRuntime(DEPLOYMENT, document);

		expect(bootOn(runtime, OTHER).resume).toBeUndefined();
		expect(bootOn(runtime).resume).toEqual({ paymentToken: 'pi_1_secret_x' });
	});

	// the page carrying the footer snippet may also carry the org's own separate integration with
	// the same provider, and its return has no stamp of ours on it. reading that token would be
	// this widget resuming somebody else's gift; deleting it would be this widget taking their
	// return away from them.
	it('claims nothing from a return no form of ours stamped', () => {
		const input = bootedWith(`?${RETURN}`);

		expect(input.resume).toBeUndefined();
		expect(window.location.search).toBe(`?${RETURN}`);
	});

	// two forms on one page and the return names the other one. this form has nothing to resume, so
	// it boots onto an empty amount step — and the url stays whole, because the form that owns it
	// may not have booted yet.
	it('boots fresh on a return stamped for another form', () => {
		const search = `?${stamped('frm_b3n7p1')}&${RETURN}`;
		const input = bootedWith(search);

		expect(input.resume).toBeUndefined();
		expect(window.location.search).toBe(search);
	});

	it('starts at the amount step when the URL carried none', () => {
		expect(bootedWith('?campaign=spring').resume).toBeUndefined();
	});

	// a host router or a parameter-stripping script may take the token and leave the rest. there is
	// no gift to resume, but the stamp is still this project's own and the return parameters beside
	// it are still nobody's — left behind they sit on the donor's address bar for good.
	it('takes its stamp off a return whose token something else stripped', () => {
		const input = bootedWith(`?campaign=spring&${stamped('frm_a8x2k9')}&payment_intent=pi_1`);

		expect(input.resume).toBeUndefined();
		expect(window.location.search).toBe('?campaign=spring');
	});

	// what is left behind is the host's own query and it is written back onto their address bar, so
	// it comes back character for character: read into `URLSearchParams` and written out again, `;`
	// becomes `%3B` and a valueless parameter grows an `=` — a parameter their own page reads by
	// hand, changed under them by a widget in their footer.
	it('leaves the parameters it is not taking exactly as the host wrote them', () => {
		bootedWith(`?opts=a;b&debug&${stamped('frm_a8x2k9')}&${RETURN}`);

		expect(window.location.search).toBe('?opts=a;b&debug');
	});

	// the scrub is what makes the claim one-shot, and a sandboxed or opaque-origin host refuses it
	// every time — the stamp and the token stay in the address bar. the runtime holds one claim per
	// page load, but that memory dies with the JavaScript context, and a reload or a Back is a new
	// one: without a bound that outlives it, the donor lands back on a thank-you for a gift that
	// settled once, on a form they can never use again.
	it('serves a return it could not scrub once, rather than once per reload', () => {
		returnedTo(`?${stamped('frm_a8x2k9')}&${RETURN}`);
		refusesRewrite();

		expect(bootOn(createFormRuntime(DEPLOYMENT, document)).resume).toEqual({
			paymentToken: 'pi_1_secret_x'
		});
		// the same url, in a runtime that remembers nothing, which is what a reload is.
		expect(bootOn(createFormRuntime(DEPLOYMENT, document)).resume).toBeUndefined();
	});

	// an opaque origin refuses the rewrite and the storage alike, and there is nothing left there to
	// tell a return coming back around from one arriving for the first time. the donor is holding a
	// gift their bank has already taken money for, so it is resumed — degraded, and stated as such
	// where the claim is written (./resume.ts) rather than quietly.
	it('still resumes a gift on a document that refuses the url and the storage alike', () => {
		returnedTo(`?${stamped('frm_a8x2k9')}&${RETURN}`);
		refusesRewrite();
		refusesStorage();

		expect(bootOn(createFormRuntime(DEPLOYMENT, document)).resume).toEqual({
			paymentToken: 'pi_1_secret_x'
		});
		expect(bootOn(createFormRuntime(DEPLOYMENT, document)).resume).toEqual({
			paymentToken: 'pi_1_secret_x'
		});
	});

	// the note only has to answer whether this return has already been served. the token answers it
	// too, and it is the secret the gift is confirmed with — written whole it is a second copy of
	// it, on a page this project does not own, outliving the url that carried it for as long as the
	// tab stays open.
	it('notes a claim it could not scrub without keeping the donor’s payment secret', () => {
		returnedTo(`?${stamped('frm_a8x2k9')}&${RETURN}`);
		refusesRewrite();

		bootOn(createFormRuntime(DEPLOYMENT, document));

		const wrote: string[] = [];
		for (let at = 0; at < window.sessionStorage.length; at += 1) {
			const key = window.sessionStorage.key(at);
			if (key !== null) wrote.push(`${key}=${window.sessionStorage.getItem(key)}`);
		}
		expect(wrote).toHaveLength(1);
		expect(wrote[0]).not.toContain('pi_1_secret_x');
	});

	// "Give again" on a host that refuses the scrub: the donor gives a second time from the tab
	// they came back into, and their second return is a different gift. a note that recorded only
	// that this form had claimed something would strand it on the thank-you for the first one.
	it('serves a second gift from that tab the return it came back with', () => {
		returnedTo(`?${stamped('frm_a8x2k9')}&${RETURN}`);
		refusesRewrite();
		bootOn(createFormRuntime(DEPLOYMENT, document));

		returnedTo(`?${stamped('frm_a8x2k9')}&payment_intent_client_secret=pi_2_secret_y`);

		expect(bootOn(createFormRuntime(DEPLOYMENT, document)).resume).toEqual({
			paymentToken: 'pi_2_secret_y'
		});
	});

	// the note is the scrub's understudy and nothing more. where the url itself could be emptied,
	// no later load can claim anything twice, and a key left in a stranger's storage would be this
	// widget writing on a page that only asked it to draw a form.
	it('writes nothing into the host’s storage where the url itself could be scrubbed', () => {
		returnedTo(`?${stamped('frm_a8x2k9')}&${RETURN}`);

		bootOn(createFormRuntime(DEPLOYMENT, document));

		expect(window.sessionStorage.length).toBe(0);
	});

	// the ordinary paste puts the snippet in a site-wide footer, so the runtime boots on pages
	// carrying no form at all — and a provider returns to whichever page the donor left from, which
	// may be one of them. a scrub at boot rewrites that url with nobody to consume what it held,
	// and neither a reload nor Back can get it back.
	it('leaves a return url alone on a page that carries no form at all', async () => {
		const { tag, startRuntime } = await startIsolated();
		returnedTo(`?${stamped('frm_a8x2k9')}&${RETURN}`);
		plantRuntimeScript();
		stubFetch(new Response('Not Found', { status: 404 }));

		startRuntime(document);

		expect(customElements.get(tag)).toBeDefined();
		expect(window.location.search).toContain('payment_intent_client_secret=pi_1_secret_x');
	});
});

describe('a page holding several forms', () => {
	const SERVED = {
		formId: 'frm_a8x2k9',
		providers: [{ name: 'stripe', publishableKey: 'pk_live_x' }],
		currencies: [
			{
				code: 'USD',
				suggestedAmountsMinor: [2500],
				feeRules: Object.fromEntries(
					[
						'card',
						'ach',
						'apple_pay',
						'google_pay',
						'paypal',
						'venmo',
						'daf',
						'crypto',
						'stock',
						'ira_qcd'
					].map((rail) => [rail, { percent: 0.01, fixedMinor: 0 }])
				)
			}
		],
		minAmountMinor: 500,
		maxAmountMinor: 5_000_000,
		frequencies: ['one_time'],
		paymentMethods: ['card'],
		feeCoverage: 'optional',
		locale: 'en-US',
		orgLegalName: 'Acme Relief Fund',
		ein: '12-3456789',
		deductibilityStatement: 'No goods or services were provided in exchange for this gift.'
	};

	/** every start of the card processor's script, which its own loader is asked for. */
	const loadStripe = vi.fn(async () => null);

	const listeners: EventListener[] = [];
	const mounted: Element[] = [];

	// what page() installs is taken out again, so a case appended after these inherits none of it.
	afterEach(() => {
		for (const host of mounted.splice(0)) host.remove();
		for (const listener of listeners.splice(0))
			document.removeEventListener('bg-donate:ready', listener);
		// a processor's script a case planted, so the next case's loader does not mistake it for the host's.
		for (const script of document.querySelectorAll('script[src]')) script.remove();
		vi.doUnmock('@stripe/stripe-js/pure');
		vi.resetModules();
	});

	/** hosts of one runtime of our own, so the tag the case before defined is not in the way. */
	async function page(
		ids: readonly string[],
		options: { holdFirstRead?: true; served?: object } = {}
	) {
		// the first read answers only once `release` is called, and rejects when its own signal aborts,
		// as a real fetch does; every later read answers at once.
		const signals: AbortSignal[] = [];
		let release: () => void = () => {};
		const fetched = vi.fn(async (url: unknown, init?: RequestInit) => {
			if (options.holdFirstRead && fetched.mock.calls.length === 1) {
				const signal = init?.signal;
				if (signal) signals.push(signal);
				await new Promise<void>((resolve, reject) => {
					release = resolve;
					signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
				});
			}
			return json({
				...SERVED,
				...options.served,
				formId: String(url).split('/forms/')[1]?.split('/')[0]
			});
		});
		vi.stubGlobal('fetch', fetched);
		const tag = `${DONATE_FORM_TAG}-page-${page.count++}`;
		// modules loaded afresh: the provider's own loader remembers a script it has injected for the
		// life of the module, so a case after one that touched a form would see none planted.
		vi.resetModules();
		loadStripe.mockClear();
		vi.doMock('@stripe/stripe-js/pure', () => ({ loadStripe }));
		const fresh = await import('./runtime');
		const element = await import('../element');
		element.defineDonateForm(fresh.createFormRuntime(DEPLOYMENT, document), tag);
		const ready: string[] = [];
		const onReady = (event: Event) =>
			ready.push((event as CustomEvent<{ formId: string }>).detail.formId);
		document.addEventListener('bg-donate:ready', onReady);
		listeners.push(onReady);
		const hosts = ids.map((id) => {
			const host = document.createElement(tag);
			host.setAttribute('form', id);
			document.body.appendChild(host);
			mounted.push(host);
			return host;
		});
		// the boot is over when every element has announced itself, or, for a read held on purpose,
		// when that read has been asked for.
		await vi.waitFor(() =>
			options.holdFirstRead
				? expect(fetched).toHaveBeenCalledTimes(1)
				: expect(ready).toHaveLength(ids.length)
		);
		return { fetched, hosts, ready, signals, release: () => release() };
	}
	page.count = 0;

	/** the card, PayPal and the fund all served, so every script a touch can start is on offer. */
	const THREE_PROCESSORS = {
		providers: [
			...SERVED.providers,
			{ name: 'paypal', publishableKey: 'live_client_id' },
			{ name: 'chariot', publishableKey: 'cid_x' }
		],
		paymentMethods: ['card', 'paypal', 'daf']
	};

	const tap = (host: Element | undefined, type = 'pointerup') =>
		host?.dispatchEvent(new Event(type, { bubbles: true, composed: true }));

	/**
	 * a turn of the loop, for an absence. it is read only after `page()` has seen the boot finish
	 * (or a re-boot's own `bg-donate:ready`), and from there a touch's whole chain is promise
	 * reactions, which a turn of the loop drains — so what is absent here is absent, not late.
	 * every absence is paired with a presence in its case that proves the same read is live.
	 */
	const turn = settle;

	const planted = (url: string) => document.querySelectorAll(`script[src^="${url}"]`).length;
	const cardStarted = (times: number) =>
		vi.waitFor(() => expect(loadStripe).toHaveBeenCalledTimes(times));

	it('reads one form eight times over once, and tells every element it is ready', async () => {
		const { fetched, ready } = await page(Array.from({ length: 8 }, () => 'frm_a8x2k9'));
		expect(fetched).toHaveBeenCalledTimes(1);
		expect(ready).toHaveLength(8);
		expect(loadStripe).not.toHaveBeenCalled();
	});

	it('reads two different forms twice', async () => {
		const { fetched } = await page(['frm_one', 'frm_two', 'frm_one']);
		expect(fetched).toHaveBeenCalledTimes(2);
	});

	it('loads no payment script before a touch, and one after', async () => {
		const { hosts } = await page(['frm_a8x2k9', 'frm_a8x2k9']);
		expect(loadStripe).not.toHaveBeenCalled();
		tap(hosts[0]);
		await cardStarted(1);
	});

	// PayPal's and Chariot's own loaders plant a script tag on the document, so that tag is what shows
	// their script started; the card's loader is the stub above.
	it('holds PayPal’s and Chariot’s scripts back until a touch, through the real runtime', async () => {
		const { hosts } = await page(['frm_a8x2k9'], {
			served: THREE_PROCESSORS
		});
		expect(planted(PAYPAL_CORE_URL)).toBe(0);
		expect(planted(CHARIOT_SCRIPT_URL)).toBe(0);
		expect(loadStripe).not.toHaveBeenCalled();

		tap(hosts[0]);
		await cardStarted(1);
		await vi.waitFor(() => {
			expect(planted(PAYPAL_CORE_URL)).toBe(1);
			expect(planted(CHARIOT_SCRIPT_URL)).toBe(1);
		});
	});

	// the answer comes with the script the touch starts, so the card opens on the form's first method
	// and leaves it once PayPal says this donor cannot use it. this test also holds the runtime to
	// passing `ruledOut` on: ../element.dom.spec.ts builds a runtime of its own.
	it('moves off Venmo once PayPal says this donor cannot use it, through the real runtime', async () => {
		vi.stubGlobal('paypal', {
			version: '6.0.0',
			createInstance: async () => ({
				findEligibleMethods: async () => ({ isEligible: () => false })
			})
		});
		const { hosts } = await page(['frm_a8x2k9'], {
			served: { ...THREE_PROCESSORS, paymentMethods: ['venmo', 'daf', 'card'] }
		});
		const action = () => hosts[0]?.shadowRoot?.querySelector('.step [part~="action"]')?.textContent;
		expect(action()).toBe('Continue with Venmo');

		tap(hosts[0]);
		await vi.waitFor(() => expect(action()).toBe('Continue with donor-advised fund'));
	});

	// the element's capture listeners outlive a disconnect, so a touch on a host taken off the page
	// reaches the checkout the teardown has dropped. it must start nothing.
	it('plants no PayPal or Chariot script and loads no card script for a host removed before any touch', async () => {
		const { hosts } = await page(['frm_a8x2k9'], {
			served: THREE_PROCESSORS
		});
		const host = hosts[0];
		if (host === undefined) throw new Error('no host');
		host.remove();
		await turn();
		tap(host);
		await turn();
		expect(planted(PAYPAL_CORE_URL)).toBe(0);
		expect(planted(CHARIOT_SCRIPT_URL)).toBe(0);
		expect(loadStripe).not.toHaveBeenCalled();
	});

	// the absences above hold for the removed host alone: a sibling on the same page, never removed,
	// takes the same touch and loads the card script, so the read behind them is live.
	it('loads the card script for a never-removed sibling of a host removed before any touch', async () => {
		const { hosts } = await page(['frm_a8x2k9', 'frm_b7y3m1'], {
			served: THREE_PROCESSORS
		});
		const [removed, kept] = hosts;
		if (removed === undefined || kept === undefined) throw new Error('no host');
		removed.remove();
		await turn();
		tap(removed);
		await turn();
		expect(loadStripe).not.toHaveBeenCalled();

		tap(kept);
		await cardStarted(1);
		await vi.waitFor(() => {
			expect(planted(PAYPAL_CORE_URL)).toBe(1);
			expect(planted(CHARIOT_SCRIPT_URL)).toBe(1);
		});
	});

	it.each(['pointerup', 'focusin', 'keydown'])(
		'takes a %s on the element as a touch',
		async (type) => {
			const { hosts } = await page(['frm_a8x2k9']);
			hosts[0]?.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
			await cardStarted(1);
		}
	);

	// a finger that starts on the form and pans the page gets a `pointercancel` in place of a
	// `pointerup`, and a scroll past the form is no donor's touch.
	it('takes no swipe across the element as a touch', async () => {
		const { hosts } = await page(['frm_a8x2k9']);
		hosts[0]?.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
		hosts[0]?.dispatchEvent(new Event('pointercancel', { bubbles: true, composed: true }));
		await turn();
		expect(loadStripe).not.toHaveBeenCalled();
		tap(hosts[0]);
		await cardStarted(1);
	});

	// a screen reader in browse mode, switch access or a voice command can activate a control with
	// a `click` alone, no pointer, focus or key event before it
	// (https://developer.mozilla.org/en-US/docs/Web/API/Element/click_event). a control inside the
	// card that stops its events from rising must not hide the donor's touch either, so the element
	// listens in the capture phase.
	it.each([
		['focusin', false],
		['click', false],
		['focusin', true],
		['click', true],
		['pointerup', true]
	])(
		'takes a %s from inside the element’s own shadow root as a touch (handler stops it rising: %s)',
		async (type, stops) => {
			const { hosts } = await page(['frm_a8x2k9']);
			const inside = hosts[0]?.shadowRoot?.firstElementChild;
			if (!inside) throw new Error('no shadow content');
			if (stops) inside.addEventListener(type, (event) => event.stopPropagation());
			inside.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
			await cardStarted(1);
		}
	);

	// the pair for the cases above: what is not a touch starts nothing, and the same read is live
	// because the touch that follows does start the script.
	it.each(['mouseover', 'focusout'])('takes a %s on the element as no touch', async (type) => {
		const { hosts } = await page(['frm_a8x2k9']);
		hosts[0]?.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
		await turn();
		expect(loadStripe).not.toHaveBeenCalled();
		tap(hosts[0]);
		await cardStarted(1);
	});

	it('starts the scripts once the read lands for a donor who touched while it was in flight', async () => {
		const { hosts, ready, release } = await page(['frm_a8x2k9'], { holdFirstRead: true });
		tap(hosts[0]);
		await turn();
		expect(ready).toEqual([]);
		expect(loadStripe).not.toHaveBeenCalled();
		release();
		await vi.waitFor(() => expect(ready).toEqual(['frm_a8x2k9']));
		await cardStarted(1);
	});

	it('starts a touched element’s scripts at once when it boots again', async () => {
		const { hosts, ready } = await page(['frm_a8x2k9']);
		tap(hosts[0]);
		await cardStarted(1);
		// a card that takes focus as it comes up is a touch of its own (focusin), which would start the
		// scripts without the element's memory of the donor's earlier touch.
		vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(() => {});
		hosts[0]?.setAttribute('form', 'frm_other');
		await vi.waitFor(() => expect(ready).toEqual(['frm_a8x2k9', 'frm_other']));
		await cardStarted(2);
	});

	// the orphaned checkout — the one the `form` change stopped — is shown unstarted for every
	// processor, not the card alone: the element's own memory of a touch is what starts the new one.
	it('holds an untouched element’s scripts through a boot of its own', async () => {
		const { hosts, ready } = await page(['frm_a8x2k9'], { served: THREE_PROCESSORS });
		hosts[0]?.setAttribute('form', 'frm_other');
		await vi.waitFor(() => expect(ready).toEqual(['frm_a8x2k9', 'frm_other']));
		await turn();
		expect(loadStripe).not.toHaveBeenCalled();
		expect(planted(PAYPAL_CORE_URL)).toBe(0);
		expect(planted(CHARIOT_SCRIPT_URL)).toBe(0);
		tap(hosts[0]);
		await cardStarted(1);
		await vi.waitFor(() => {
			expect(planted(PAYPAL_CORE_URL)).toBe(1);
			expect(planted(CHARIOT_SCRIPT_URL)).toBe(1);
		});
	});

	it('keeps its checkout, and so its touch path, when moved elsewhere on the page', async () => {
		const { fetched, hosts, ready } = await page(['frm_a8x2k9']);
		const host = hosts[0];
		if (host === undefined) throw new Error('no host');
		const elsewhere = document.createElement('div');
		document.body.appendChild(elsewhere);
		elsewhere.appendChild(host);
		// the touch is the marker that the move has been taken: it starts the card through the
		// checkout the move kept.
		tap(host);
		await cardStarted(1);
		// a move that tore the checkout down and booted another would read the form again and announce
		// it ready a second time.
		expect(fetched).toHaveBeenCalledTimes(1);
		expect(ready).toEqual(['frm_a8x2k9']);
	});

	it('gives the element that stays the shared read when its sibling leaves before the answer', async () => {
		const { fetched, hosts, ready, signals, release } = await page(['frm_a8x2k9', 'frm_a8x2k9'], {
			holdFirstRead: true
		});
		expect(fetched).toHaveBeenCalledTimes(1);
		expect(ready).toEqual([]);
		hosts[0]?.remove();
		await turn();
		expect(signals[0]?.aborted).toBe(false);
		release();
		await vi.waitFor(() => expect(ready).toEqual(['frm_a8x2k9']));
		expect(fetched).toHaveBeenCalledTimes(1);
	});

	it('reads afresh for an element that comes back after leaving a read unanswered', async () => {
		const { fetched, hosts, ready, signals } = await page(['frm_a8x2k9'], {
			holdFirstRead: true
		});
		const host = hosts[0];
		if (host === undefined) throw new Error('no host');
		host.remove();
		await vi.waitFor(() => expect(signals[0]?.aborted).toBe(true));
		document.body.appendChild(host);
		await vi.waitFor(() => expect(ready).toEqual(['frm_a8x2k9']));
		expect(fetched).toHaveBeenCalledTimes(2);
	});

	it('keeps a second element held until its own touch, and a repeat touch starts nothing more', async () => {
		const { hosts } = await page(['frm_a8x2k9', 'frm_a8x2k9']);
		tap(hosts[0]);
		await cardStarted(1);
		tap(hosts[0]);
		await turn();
		expect(loadStripe).toHaveBeenCalledTimes(1);
		tap(hosts[1]);
		await cardStarted(2);
		tap(hosts[1]);
		tap(hosts[0]);
		await turn();
		expect(loadStripe).toHaveBeenCalledTimes(2);
	});
});

// a page of the deployment's own can define the element itself, through the package's published
// entry, on a runtime whose read answers a configuration the page already holds: a draft's preview,
// which the public read refuses as not published.
describe('the element entry a page defines the element through', () => {
	const HELD = {
		formId: 'frm_draft',
		providers: [{ name: 'stripe', publishableKey: 'pk_test_x' }],
		currencies: [
			{
				code: 'USD',
				suggestedAmountsMinor: [2500, 10_000],
				feeRules: { card: { percent: 0.029, fixedMinor: 30 } }
			}
		],
		minAmountMinor: 500,
		maxAmountMinor: 5_000_000,
		frequencies: ['one_time'],
		paymentMethods: ['card'],
		feeCoverage: 'optional',
		locale: 'en-US',
		orgLegalName: 'Acme Relief Fund',
		ein: '12-3456789',
		deductibilityStatement: 'No goods or services were provided in exchange for this gift.'
	};

	it('boots the element on the configuration the page hands it, and reads nothing over the network', async () => {
		const fetched = stubFetch(json({ error: 'form_not_published' }, 409));
		const entry = await import('@better-giving/form/element');
		const reads: string[] = [];
		const tag = `${entry.DONATE_FORM_TAG}-held-${started++}`;
		entry.defineDonateForm(
			entry.createFormRuntime(DEPLOYMENT, document, async (formId) => {
				reads.push(formId);
				return HELD;
			}),
			tag
		);
		const host = document.createElement(tag);
		host.setAttribute('form', 'frm_draft');
		document.body.append(host);
		await settle();

		expect(reads).toEqual(['frm_draft']);
		expect(fetched).not.toHaveBeenCalled();
		expect(host.shadowRoot?.querySelectorAll('[part~="amount-option"]')).toHaveLength(3);
	});
});
