((wp, globalConfig) => {
	if (!wp?.blocks || !wp.element || !wp.blockEditor || !wp.components || !wp.i18n) {
		return;
	}

	const { registerBlockType } = wp.blocks;
	const { createElement: h, Fragment, useEffect, useRef, useState } = wp.element;
	const { InspectorControls, useBlockProps } = wp.blockEditor;
	const { Button, Notice, PanelBody, Placeholder, SelectControl, Spinner } = wp.components;
	const { __, sprintf } = wp.i18n;
	const apiFetch = wp.apiFetch;

	function readConfig() {
		const cfg = globalConfig || window.betterGivingDonationForm || {};
		return {
			siteUrl: typeof cfg.siteUrl === 'string' ? cfg.siteUrl : '',
			settingsUrl:
				typeof cfg.settingsUrl === 'string'
					? cfg.settingsUrl
					: 'options-general.php?page=better-giving-donation-form',
			restPath: typeof cfg.restPath === 'string' ? cfg.restPath : '/better-giving/v1/forms',
			canManageSettings: cfg.canManageSettings !== false
		};
	}

	function normalizeOrigin(raw) {
		if (typeof raw !== 'string' || raw.trim() === '') {
			return '';
		}
		try {
			const parsed = new URL(raw);
			if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
				return '';
			}
			return parsed.origin;
		} catch {
			return '';
		}
	}

	// react 18 drops a boolean inert prop on a div.
	function keepPreviewInert(surface) {
		if (surface) {
			surface.inert = true;
		}
	}

	function ensureEmbedLoaded(doc, siteUrl) {
		const origin = normalizeOrigin(siteUrl);
		if (!doc?.head || origin === '') {
			return;
		}

		const scriptSrc = `${origin}/embed.js`;
		const scripts = doc.getElementsByTagName('script');
		for (let i = 0; i < scripts.length; i += 1) {
			if (scripts[i].getAttribute('src') === scriptSrc) {
				return;
			}
		}

		const script = doc.createElement('script');
		script.src = scriptSrc;
		script.async = true;
		doc.head.appendChild(script);
	}

	function findMatchingForms(forms, formId, formName) {
		if (formId) {
			return forms.filter((form) => form.id === formId);
		}
		const name = formName?.trim();
		if (!name) {
			return [];
		}
		// the editor can escape a block attribute when saving the post.
		const names = [name, wp.htmlEntities.decodeEntities(name).trim()];
		const exact = forms.filter((form) => names.includes(form.name.trim()));
		if (exact.length) {
			return exact;
		}
		const patterns = names.map((value) => {
			const literal = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
			return new RegExp(`^${literal}$`, 'iu');
		});
		return forms.filter((form) => patterns.some((pattern) => pattern.test(form.name.trim())));
	}

	// options collapse spaces. grouping ς with σ can add an ID to a label but must never pick a form.
	function displayNameKey(form) {
		return form.name.trim().replace(/ {2,}/g, ' ').toLowerCase().toUpperCase();
	}

	function notice(status, message, action) {
		return h(
			Notice,
			{ status, isDismissible: false, spokenMessage: action ? `${message} ${action}` : message },
			message,
			action ? h('div', null, action) : null
		);
	}

	function Edit(props) {
		const { attributes, setAttributes } = props;
		const { formId, formName } = attributes;
		const config = readConfig();
		const blockRef = useRef(null);
		const blockProps = useBlockProps({ ref: blockRef });
		const canvasControl = useRef(null);
		const refreshingCanvas = useRef(false);
		const previewRef = useRef(null);
		const requestIdRef = useRef(0);
		const mountedRef = useRef(true);

		const [state, setState] = useState({
			loading: true,
			configured: Boolean(config.siteUrl),
			siteUrl: config.siteUrl,
			forms: [],
			error: null
		});

		function loadForms(refresh) {
			if (!apiFetch) {
				setState({
					loading: false,
					configured: Boolean(config.siteUrl),
					siteUrl: config.siteUrl,
					forms: [],
					error: __('Could not load forms in the editor.', 'better-giving-donation-form'),
					action: __('Reload the page and try again.', 'better-giving-donation-form')
				});
				return;
			}

			const requestId = requestIdRef.current + 1;
			requestIdRef.current = requestId;
			setState((prev) => ({ ...prev, loading: true, error: null }));
			const path = refresh ? `${config.restPath}?refresh=1` : config.restPath;

			apiFetch({ path })
				.then((response) => {
					if (!mountedRef.current || requestIdRef.current !== requestId) {
						return;
					}
					const configured = Boolean(response?.configured);
					const siteUrl = response && typeof response.siteUrl === 'string' ? response.siteUrl : '';
					const forms = response && Array.isArray(response.forms) ? response.forms : [];
					const error = response && typeof response.error === 'string' ? response.error : null;

					setState({
						loading: false,
						configured,
						siteUrl,
						forms,
						error,
						action: typeof response?.action === 'string' ? response.action : null
					});
				})
				.catch((err) => {
					if (!mountedRef.current || requestIdRef.current !== requestId) {
						return;
					}
					const apiMessage =
						err && typeof err.message === 'string' && err.message.trim() !== ''
							? err.message.trim()
							: null;
					setState((prev) => ({
						...prev,
						loading: false,
						forms: [],
						error:
							apiMessage ??
							(prev.siteUrl
								? sprintf(
										/* translators: %s: Better Giving site address */
										__('Could not load donation forms for %s.', 'better-giving-donation-form'),
										prev.siteUrl
									)
								: __(
										'Could not load donation forms from your Better Giving site.',
										'better-giving-donation-form'
									)),
						action: apiMessage
							? null
							: config.canManageSettings
								? __(
										'Check the address in Better Giving under Settings.',
										'better-giving-donation-form'
									)
								: __(
										'Ask a site administrator to check the Better Giving site address.',
										'better-giving-donation-form'
									)
					}));
				});
		}

		useEffect(() => {
			mountedRef.current = true;
			loadForms(false);
			return () => {
				mountedRef.current = false;
			};
		}, []);

		const matches = findMatchingForms(state.forms, formId, formName);
		const matchedForm = matches.length === 1 ? matches[0] : null;
		const hasSelection = Boolean(formId || formName);

		useEffect(() => {
			if (matchedForm && (matchedForm.id !== formId || matchedForm.name !== formName)) {
				setAttributes({
					formId: matchedForm.id,
					formName: matchedForm.name
				});
			}
		}, [matchedForm, formId, formName, setAttributes]);

		useEffect(() => {
			if (!matchedForm || !state.siteUrl || !previewRef.current) {
				return;
			}
			ensureEmbedLoaded(previewRef.current.ownerDocument, state.siteUrl);
		}, [matchedForm, state.siteUrl]);

		function onSelectForm(nextId) {
			if (!nextId) {
				setAttributes({ formId: '', formName: '' });
				return;
			}
			const picked = state.forms.find((item) => item.id === nextId);
			setAttributes({
				formId: picked ? picked.id : nextId,
				formName: picked ? picked.name : ''
			});
		}

		const nameCounts = new Map();
		for (const form of state.forms) {
			const key = displayNameKey(form);
			nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
		}

		function hasDuplicateName(form) {
			return nameCounts.get(displayNameKey(form)) > 1;
		}

		function formLabel(form) {
			if (!hasDuplicateName(form)) {
				return form.name;
			}
			return sprintf(
				/* translators: 1: form name, 2: form ID */
				__('%1$s (ID %2$s)', 'better-giving-donation-form'),
				form.name,
				form.id
			);
		}

		const selectOptions = [
			{
				label: __('Select a donation form', 'better-giving-donation-form'),
				value: ''
			}
		].concat(
			state.forms.map((item) => ({
				label: formLabel(item),
				value: item.id
			}))
		);

		function settingsButton(variant) {
			if (!config.canManageSettings) return null;
			return h(
				Button,
				{
					variant,
					href: config.settingsUrl,
					target: '_blank',
					rel: 'noopener noreferrer'
				},
				__('Open Better Giving settings', 'better-giving-donation-form')
			);
		}

		const inspector = h(
			InspectorControls,
			null,
			h(
				PanelBody,
				{
					title: __('Donation form', 'better-giving-donation-form'),
					initialOpen: true
				},
				state.configured && state.forms.length > 0
					? h(SelectControl, {
							label: __('Form', 'better-giving-donation-form'),
							value: matchedForm ? matchedForm.id : '',
							options: selectOptions,
							onChange: onSelectForm,
							help: __(
								'Manage the color, suggested amounts and ways to give in Better Giving.',
								'better-giving-donation-form'
							)
						})
					: null,
				h(
					'div',
					{ className: 'better-giving-block-inspector-actions' },
					state.configured
						? h(
								Button,
								{
									variant: 'secondary',
									onClick: () => loadForms(true),
									disabled: state.loading,
									accessibleWhenDisabled: true
								},
								__('Refresh forms', 'better-giving-donation-form')
							)
						: null,
					settingsButton('link')
				)
			)
		);

		function refreshCanvas() {
			refreshingCanvas.current = true;
			blockRef.current.focus();
			loadForms(true);
		}

		useEffect(() => {
			if (state.loading || !refreshingCanvas.current) return;
			refreshingCanvas.current = false;
			const block = blockRef.current;
			if (block.ownerDocument.activeElement === block) {
				canvasControl.current?.focus();
			}
		}, [state.loading]);

		const refreshButton = h(
			Button,
			{
				variant: 'secondary',
				ref: canvasControl,
				onClick: refreshCanvas
			},
			__('Refresh forms', 'better-giving-donation-form')
		);

		function renderCanvas() {
			if (state.loading) {
				return h(
					Placeholder,
					{
						className: 'better-giving-block-placeholder',
						icon: 'heart',
						label: __('Better Giving Donation Form', 'better-giving-donation-form')
					},
					h(Spinner, null),
					h('span', null, __('Loading donation forms…', 'better-giving-donation-form'))
				);
			}

			if (state.error) {
				return h(
					Placeholder,
					{
						className: 'better-giving-block-placeholder',
						icon: 'heart',
						label: __('Better Giving Donation Form', 'better-giving-donation-form')
					},
					notice('error', state.error, state.action),
					h(
						'div',
						{ className: 'better-giving-block-inspector-actions' },
						h(
							Button,
							{
								variant: 'secondary',
								ref: canvasControl,
								onClick: refreshCanvas
							},
							__('Try again', 'better-giving-donation-form')
						),
						settingsButton('link')
					)
				);
			}

			if (!state.configured) {
				return h(
					Placeholder,
					{
						className: 'better-giving-block-placeholder',
						icon: 'heart',
						label: __('Better Giving Donation Form', 'better-giving-donation-form'),
						instructions: config.canManageSettings
							? __(
									'Save your Better Giving site address, then select Refresh forms.',
									'better-giving-donation-form'
								)
							: __(
									'Ask a site administrator to save the Better Giving site address in WordPress, then select Refresh forms.',
									'better-giving-donation-form'
								)
					},
					h(
						'div',
						{ className: 'better-giving-block-inspector-actions' },
						settingsButton('primary'),
						refreshButton
					)
				);
			}

			if (state.forms.length === 0) {
				return h(
					Placeholder,
					{
						className: 'better-giving-block-placeholder',
						icon: 'heart',
						label: __('Better Giving Donation Form', 'better-giving-donation-form')
					},
					notice(
						'warning',
						sprintf(
							/* translators: %s: configured Better Giving site address */
							__('No active donation forms were found on %s.', 'better-giving-donation-form'),
							state.siteUrl
						),
						__(
							'In Better Giving, open Donation forms and create a form or set an existing form to Active.',
							'better-giving-donation-form'
						)
					),
					refreshButton
				);
			}

			if (!matchedForm) {
				const missingMessage = hasSelection
					? sprintf(
							matches.length > 1
								? /* translators: 1: form name, 2: Better Giving site address */
									__(
										'More than one active form matches "%1$s" on %2$s.',
										'better-giving-donation-form'
									)
								: /* translators: 1: form name or ID, 2: Better Giving site address */
									__('No active form matches "%1$s" on %2$s.', 'better-giving-donation-form'),
							formId || formName,
							state.siteUrl
						)
					: null;

				return h(
					Placeholder,
					{
						className: 'better-giving-block-placeholder',
						icon: 'heart',
						label: __('Better Giving Donation Form', 'better-giving-donation-form')
					},
					h(SelectControl, {
						label: __('Form', 'better-giving-donation-form'),
						value: '',
						options: selectOptions,
						ref: canvasControl,
						onChange: (id) => {
							blockRef.current.focus();
							onSelectForm(id);
						}
					}),
					missingMessage ? notice('error', missingMessage) : null
				);
			}

			return h(
				'div',
				{ className: 'better-giving-block-preview', ref: previewRef },
				h(
					'div',
					{ className: 'better-giving-block-preview__meta' },
					h('strong', null, matchedForm.name),
					hasDuplicateName(matchedForm)
						? h(
								'span',
								null,
								sprintf(
									/* translators: %s: form ID */
									__('ID %s', 'better-giving-donation-form'),
									matchedForm.id
								)
							)
						: null,
					h('span', null, state.siteUrl)
				),
				h(
					'div',
					{ className: 'better-giving-block-preview__surface', ref: keepPreviewInert },
					h('bg-donate-form', {
						key: matchedForm.id,
						form: matchedForm.id
					})
				)
			);
		}

		return h(Fragment, null, inspector, h('div', blockProps, renderCanvas()));
	}

	registerBlockType('better-giving/donation-form', {
		edit: Edit,
		save: () => null
	});
})(window.wp, window.betterGivingDonationForm);
