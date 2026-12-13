import { PRE_UPGRADE_RESERVATION_CSS } from '@better-giving/form/embed/reservation';
import type { FormConfig } from '@better-giving/form/v1';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { DonateForm, type DonateFormProps } from './donate-form';

// the one place a donor page mounts the gift form (./donate-form.tsx): the element and its
// attributes as the server writes them and as react keeps them, the loader script and the
// reservation the page carries for it, the program the element reports, and the preview's own
// definition of the element over the draft's config.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const element = vi.hoisted(() => ({
	createFormRuntime: vi.fn(
		(_origin: string, _doc: Document, loadConfig: () => Promise<unknown>) => ({ loadConfig })
	),
	defineDonateForm: vi.fn()
}));
vi.mock('@better-giving/form/element', () => element);

const FORM_ID = 'ff000000-0000-4000-8000-000000000001';

function mount(props: DonateFormProps) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	act(() => {
		root.render(<DonateForm {...props} />);
	});
	onTestFinished(() => {
		act(() => {
			root.unmount();
		});
		host.remove();
	});
	const node = host.querySelector('bg-donate-form');
	if (node === null) throw new Error('no bg-donate-form');
	return {
		host,
		node,
		rerender: (next: DonateFormProps) => act(() => root.render(<DonateForm {...next} />))
	};
}

describe('the server’s first html', () => {
	it('writes the element with its attributes, the reservation and the loader', () => {
		const html = renderToString(
			<DonateForm formId={FORM_ID} program="" programId="prog-food" openMonthly openTribute />
		);
		expect(html).toContain(
			`<bg-donate-form form="${FORM_ID}" program="" program-id="prog-food" open-monthly="" open-tribute=""></bg-donate-form>`
		);
		expect(html).toContain('<script src="/embed.js" async="">');
		expect(html).toContain(`<style>${PRE_UPGRADE_RESERVATION_CSS}</style>`);
	});

	it('writes only the form where nothing else is set, and no amount of its own', () => {
		const html = renderToString(<DonateForm formId={FORM_ID} />);
		expect(html).toContain(`<bg-donate-form form="${FORM_ID}"></bg-donate-form>`);
		expect(html).not.toMatch(/\$\d/);
	});
});

describe('the mounted element', () => {
	it('carries the attributes it is handed and drops the ones taken away', () => {
		const { node, rerender } = mount({ formId: FORM_ID, program: '', openMonthly: true });
		expect(node.getAttribute('form')).toBe(FORM_ID);
		expect(node.getAttribute('program')).toBe('');
		expect(node.getAttribute('open-monthly')).toBe('');
		expect(node.hasAttribute('open-tribute')).toBe(false);
		expect(node.hasAttribute('program-id')).toBe(false);
		rerender({ formId: FORM_ID, program: 'prog-coats', openTribute: true });
		expect(node.getAttribute('program')).toBe('prog-coats');
		expect(node.hasAttribute('open-monthly')).toBe(false);
		expect(node.getAttribute('open-tribute')).toBe('');
	});

	it('hands on the program the element reports', () => {
		const onProgram = vi.fn();
		const { node } = mount({ formId: FORM_ID, onProgram });
		act(() => {
			node.dispatchEvent(
				new CustomEvent('bg-donate:program', { detail: { programId: 'prog-food', locked: true } })
			);
		});
		expect(onProgram).toHaveBeenCalledExactlyOnceWith({ programId: 'prog-food', locked: true });
	});

	it('loads the element through the same-origin loader and defines nothing itself', () => {
		mount({ formId: FORM_ID });
		expect(document.head.querySelector('script[src="/embed.js"]')).not.toBeNull();
		expect(element.defineDonateForm).not.toHaveBeenCalled();
	});
});

describe('the preview of a draft', () => {
	it('defines the element over the draft’s config on this origin, and loads no loader', async () => {
		const draft = { formId: FORM_ID } as FormConfig;
		expect(renderToString(<DonateForm formId={FORM_ID} draftConfig={draft} />)).not.toContain(
			'<script'
		);
		mount({ formId: FORM_ID, draftConfig: draft });
		await act(async () => {
			await vi.waitFor(() => expect(element.defineDonateForm).toHaveBeenCalledOnce());
		});
		const [origin, doc, loadConfig] = element.createFormRuntime.mock.calls[0] ?? [];
		expect(origin).toBe(window.location.origin);
		expect(doc).toBe(document);
		await expect(loadConfig?.()).resolves.toBe(draft);
		expect(element.defineDonateForm).toHaveBeenCalledWith(
			element.createFormRuntime.mock.results[0]?.value
		);
	});
});
