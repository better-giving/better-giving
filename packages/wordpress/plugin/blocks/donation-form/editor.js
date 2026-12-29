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

	const RESERVATION_CSS =
		'bg-donate-form:not(:defined) {\n\tdisplay: block;\n\tmin-height: var(--donate-reserve, 528px);\n}';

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

	function ensureEmbedLoaded(doc, siteUrl) {
		const origin = normalizeOrigin(siteUrl);
		if (!doc?.head || origin === '') {
			return;
		}

		if (!doc.querySelector('style[data-better-giving-reserve="true"]')) {
			const style = doc.createElement('style');
			style.setAttribute('data-better-giving-reserve', 'true');
			style.textContent = RESERVATION_CSS;
			doc.head.appendChild(style);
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

	function findMatchingForm(forms, formId, formName) {
		if (!Array.isArray(forms)) {
			return null;
		}
		if (formId) {
			const byId = forms.find((item) => item.id === formId);
			if (byId) {
				return byId;
			}
		}
		if (formName) {
			const trimmed = formName.trim();
			const exact = forms.find((item) => item.name.trim() === trimmed);
			if (exact) {
				return exact;
			}
			const needle = trimmed.toLowerCase();
			const byName = forms.find((item) => item.name.trim().toLowerCase() === needle);
			if (byName) {
				return byName;
			}
		}
		return null;
	}

	function Edit(props) {
		const { attributes, setAttributes } = props;
		const { formId, formName } = attributes;
		const config = readConfig();
		const blockProps = useBlockProps();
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
					error: __(
						'Could not load forms in the editor. Reload the page and try again.',
						'better-giving-donation-form'
					)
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
						error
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
										__(
											'Could not reach %s. Check the address in Better Giving under Settings.',
											'better-giving-donation-form'
										),
										prev.siteUrl
									)
								: __(
										'Could not load donation forms from your Better Giving site.',
										'better-giving-donation-form'
									))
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

		const matchedForm = findMatchingForm(state.forms, formId, formName);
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

		const selectOptions = [
			{
				label: __('Select a donation form', 'better-giving-donation-form'),
				value: ''
			}
		].concat(
			state.forms.map((item) => ({
				label: item.name,
				value: item.id
			}))
		);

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
								'Titles, colors, amounts, and payment methods are managed on the form in Better Giving.',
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
									disabled: state.loading
								},
								__('Refresh forms', 'better-giving-donation-form')
							)
						: null,
					config.canManageSettings
						? h(
								Button,
								{
									variant: 'link',
									href: config.settingsUrl,
									target: '_blank',
									rel: 'noopener noreferrer'
								},
								__('Site settings', 'better-giving-donation-form')
							)
						: null
				)
			)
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
					h(
						Notice,
						{
							status: 'error',
							isDismissible: false
						},
						state.error
					),
					h(
						'div',
						{ className: 'better-giving-block-inspector-actions' },
						h(
							Button,
							{
								variant: 'secondary',
								onClick: () => loadForms(true)
							},
							__('Try again', 'better-giving-donation-form')
						),
						config.canManageSettings
							? h(
									Button,
									{
										variant: 'link',
										href: config.settingsUrl,
										target: '_blank',
										rel: 'noopener noreferrer'
									},
									__('Open Better Giving settings', 'better-giving-donation-form')
								)
							: null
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
									'Enter your Better Giving site address once in plugin settings, then choose a donation form here.',
									'better-giving-donation-form'
								)
							: __(
									'Ask a site administrator to enter your Better Giving site address in Better Giving under Settings.',
									'better-giving-donation-form'
								)
					},
					config.canManageSettings
						? h(
								Button,
								{
									variant: 'primary',
									href: config.settingsUrl,
									target: '_blank',
									rel: 'noopener noreferrer'
								},
								__('Open Better Giving settings', 'better-giving-donation-form')
							)
						: null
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
					h(
						Notice,
						{
							status: 'warning',
							isDismissible: false
						},
						sprintf(
							/* translators: %s: configured Better Giving site address */
							__(
								'No active donation forms were found on %s. Publish a form in Better Giving, then refresh.',
								'better-giving-donation-form'
							),
							state.siteUrl
						)
					),
					h(
						Button,
						{
							variant: 'secondary',
							onClick: () => loadForms(true)
						},
						__('Refresh forms', 'better-giving-donation-form')
					)
				);
			}

			if (!matchedForm) {
				const missingMessage = hasSelection
					? sprintf(
							/* translators: 1: form name or ID, 2: Better Giving site address */
							__('No form named "%1$s" on %2$s.', 'better-giving-donation-form'),
							formName || formId,
							state.siteUrl
						)
					: null;

				return h(
					Placeholder,
					{
						className: 'better-giving-block-placeholder',
						icon: 'heart',
						label: __('Better Giving Donation Form', 'better-giving-donation-form'),
						instructions: missingMessage
							? null
							: __(
									'Choose an active donation form to preview and embed.',
									'better-giving-donation-form'
								)
					},
					missingMessage
						? h(
								Notice,
								{
									status: 'error',
									isDismissible: false
								},
								missingMessage
							)
						: null,
					h(SelectControl, {
						label: __('Form', 'better-giving-donation-form'),
						value: '',
						options: selectOptions,
						onChange: onSelectForm
					})
				);
			}

			return h(
				'div',
				{ className: 'better-giving-block-preview', ref: previewRef },
				h(
					'div',
					{ className: 'better-giving-block-preview__meta' },
					h('strong', null, matchedForm.name),
					h('span', null, state.siteUrl)
				),
				h(
					'div',
					{ className: 'better-giving-block-preview__surface', inert: true },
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
