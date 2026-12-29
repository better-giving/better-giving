import { Button } from '@better-giving/operator/components/controls/Button';
import { Stack } from '@better-giving/operator/components/shell/Layout';
import { PanelRoute } from '@better-giving/operator/components/shell/PanelRoute';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { IMAGE_UPLOAD_MAX } from '@better-giving/operator/images/resize';
import {
	type DragEvent,
	type FormEvent,
	type KeyboardEvent,
	useEffect,
	useId,
	useRef,
	useState
} from 'react';
import { data, Form, useFormAction, useNavigation } from 'react-router';
import { operatorLinks } from '$lib/admin/operator-links';
import { PressAnswer } from '$lib/admin/refusal';
import { LOGO_ACCEPT, LOGO_REFUSED, takesLogo } from '$lib/admin/settings/logo-crop';
import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { placePostedPhoto, readLiveLink } from '$lib/server/connector/photos';
import { database } from '../context';
import type { SupporterPolicyHandle } from '../document-policy';
import type { Route } from './+types/photo.$token';

// the page a chat's photo link opens ($lib/server/connector/photos.ts): one photo, for one page,
// once, within half an hour. no dashboard session — the link is the permission — so it shows only
// whether the link still works and a photo dropzone, and the photo lands on the page, which donors
// see at once where it is published.

const ONE_AT_A_TIME = 'Drop one file at a time.';
const CHOOSE_FIRST = 'Choose a photo first.';
const TOO_LARGE = 'That photo is larger than 1.9 MB. Choose a smaller one.';

/** allow `blob:` image URLs so the chosen photo's local preview renders under CSP. */
export const handle: SupporterPolicyHandle = { documentPolicy: 'photo' };

export const links = operatorLinks;

export function meta(): Route.MetaDescriptors {
	return [{ title: 'Add a photo' }, { name: 'robots', content: 'noindex' }];
}

export async function loader({ context, params }: Route.LoaderArgs) {
	const link = await readLiveLink(context.get(database), params.token);
	return data(
		{ live: link !== null },
		{ headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } }
	);
}

export async function action({ context, params, request }: Route.ActionArgs) {
	refuseWriteFromAnotherOrigin(request);
	const placed = await placePostedPhoto(context.get(database), params.token, request);
	if (placed.ok) return { placed: true as const };
	return data({ placed: false as const, error: placed.error }, { status: placed.status });
}

export default function PhotoLink({ loaderData, actionData }: Route.ComponentProps) {
	if (actionData?.placed) {
		return (
			<PanelRoute>
				<div className="adm-status-page">
					<header className="adm-connect__head">
						<span
							className="ds-avatar ds-avatar-lg-plus ds-avatar-square ds-avatar-logo"
							aria-hidden="true"
						>
							<Mark name="circle-check" size="lg" className="adm-status-page__done" />
						</span>
						<h1>Photo added</h1>
					</header>
					<p className="adm-prose">The photo is on the page. Go back to the chat to carry on.</p>
				</div>
			</PanelRoute>
		);
	}

	const refused = actionData?.placed === false;
	const notAdded = refused ? (
		<Banner tone="blocker" word="Not added">
			{actionData.error}
		</Banner>
	) : null;

	if (!loaderData.live) {
		return (
			<PanelRoute>
				{notAdded === null ? (
					<div className="adm-status-page">
						<header className="adm-connect__head">
							<span
								className="ds-avatar ds-avatar-lg-plus ds-avatar-square ds-avatar-logo"
								aria-hidden="true"
							>
								<Mark name="clock" size="lg" />
							</span>
							<h1>Link no longer works</h1>
						</header>
						<p className="adm-prose">
							This link was used already, has expired, or was disconnected. Ask the chat for a new
							one.
						</p>
					</div>
				) : (
					// a refused press can spend the link and take the form with it. the reason is then said here.
					<>
						<h1>Add a photo</h1>
						{notAdded}
					</>
				)}
			</PanelRoute>
		);
	}

	return (
		<PanelRoute>
			<h1>Add a photo</h1>
			<PhotoForm actionData={actionData} notAdded={notAdded} />
		</PanelRoute>
	);
}

function PhotoForm({
	actionData,
	notAdded
}: {
	readonly actionData: Route.ComponentProps['actionData'];
	readonly notAdded: React.ReactNode;
}) {
	const id = useId();
	const factsId = `${id}-facts`;
	const errId = `${id}-err`;
	const chooserRef = useRef<HTMLInputElement>(null);
	const postedRef = useRef<HTMLInputElement>(null);
	const zoneRef = useRef<HTMLDivElement>(null);
	const replaceRef = useRef<HTMLButtonElement>(null);
	const navigation = useNavigation();
	const here = useFormAction();
	// hold disabled through the loading revalidation that follows the POST so a second press
	// cannot race against the spent one-time link.
	const submitting = navigation.state !== 'idle' && navigation.formAction === here;

	const [dragging, setDragging] = useState(false);
	const [selected, setSelected] = useState<{ file: File; url: string } | null>(null);
	const [localError, setLocalError] = useState('');
	const [errorCount, setErrorCount] = useState(0);
	const [status, setStatus] = useState('');
	const [landing, setLanding] = useState<object | null>(null);
	const [dismissedAction, setDismissedAction] = useState<unknown>(null);

	useEffect(() => {
		return () => {
			if (selected !== null) URL.revokeObjectURL(selected.url);
		};
	}, [selected]);

	// the empty dropzone and the preview replace each other; when focus falls to `<body>` with the
	// unmounted node, land it on Replace photo or the returned dropzone.
	useEffect(() => {
		if (landing === null || document.activeElement !== document.body) return;
		(replaceRef.current ?? zoneRef.current)?.focus();
	}, [landing]);

	const refuse = (text: string) => {
		setLocalError(text);
		setErrorCount((n) => n + 1);
	};

	const hold = (file: File | null) => {
		if (postedRef.current !== null) {
			if (file === null) {
				postedRef.current.value = '';
			} else if (typeof DataTransfer !== 'undefined') {
				const transfer = new DataTransfer();
				transfer.items.add(file);
				postedRef.current.files = transfer.files;
			}
		}
		setSelected(file === null ? null : { file, url: URL.createObjectURL(file) });
	};

	const openPicker = () => {
		if (submitting || chooserRef.current === null) return;
		chooserRef.current.value = '';
		chooserRef.current.click();
	};

	const acceptFile = (file: File) => {
		setDismissedAction(actionData ?? null);
		if (!takesLogo(file)) {
			refuse(LOGO_REFUSED['not-a-logo-type']);
			return;
		}
		if (file.size > IMAGE_UPLOAD_MAX) {
			refuse(TOO_LARGE);
			return;
		}
		setLocalError('');
		hold(file);
		setStatus(`Selected ${file.name}.`);
		setLanding({});
	};

	const removeFile = () => {
		setDismissedAction(actionData ?? null);
		hold(null);
		setLocalError('');
		setStatus('Photo removed.');
		setLanding({});
	};

	const onKeyDown = (event: KeyboardEvent) => {
		if (submitting || (event.key !== 'Enter' && event.key !== ' ')) return;
		event.preventDefault();
		openPicker();
	};

	const onDragOver = (event: DragEvent) => {
		event.preventDefault();
		if (!submitting) setDragging(true);
	};

	const onDragLeave = (event: DragEvent) => {
		if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
			setDragging(false);
		}
	};

	const onDrop = (event: DragEvent) => {
		event.preventDefault();
		setDragging(false);
		if (submitting) return;
		const { files } = event.dataTransfer;
		if (files.length > 1) {
			refuse(ONE_AT_A_TIME);
		} else if (files[0] !== undefined) {
			acceptFile(files[0]);
		}
	};

	const onSubmit = (event: FormEvent<HTMLFormElement>) => {
		if (submitting) {
			event.preventDefault();
			return;
		}
		if (selected === null) {
			event.preventDefault();
			refuse(CHOOSE_FIRST);
			zoneRef.current?.focus();
		}
	};

	const shownNotAdded =
		actionData !== undefined && dismissedAction === actionData ? null : notAdded;
	const describedBy = localError === '' ? factsId : `${errId} ${factsId}`;

	return (
		<Form method="post" encType="multipart/form-data" onSubmit={onSubmit}>
			<input ref={postedRef} type="file" name="file" hidden tabIndex={-1} aria-hidden="true" />
			<Stack tight>
				<div className="ds-field">
					{selected === null ? (
						// biome-ignore lint/a11y/useSemanticElements: the registry dropzone is a `div` (file-dropzone-css.usage.md).
						<div
							ref={zoneRef}
							className="ds-dropzone"
							role="button"
							tabIndex={0}
							aria-label="Choose a photo"
							aria-describedby={describedBy}
							aria-invalid={localError === '' ? undefined : 'true'}
							data-dragging={dragging || undefined}
							onClick={openPicker}
							onKeyDown={onKeyDown}
							onDragEnter={onDragOver}
							onDragOver={onDragOver}
							onDragLeave={onDragLeave}
							onDrop={onDrop}
						>
							<Mark name="image-up" size="lg" />
							<span className="ds-dropzone-title">
								{dragging ? (
									'Drop the photo to upload'
								) : (
									<>
										Drop a photo here, or <span className="ds-dropzone-link">choose a file</span>
									</>
								)}
							</span>
							<span className="ds-dropzone-touch ds-dropzone-link">Choose a photo</span>
							<div className="ds-dropzone-facts" id={factsId}>
								<span className="ds-dropzone-types">
									PNG, JPEG or WebP<span className="ds-sr-only">. </span>
								</span>
								<span className="ds-dropzone-sizes">
									<span className="ds-dropzone-limit">Up to 1.9 MB</span>
								</span>
							</div>
						</div>
					) : (
						// biome-ignore lint/a11y/useSemanticElements: the registry preview is a `div` with `role="group"` (file-dropzone-css.usage.md).
						<div
							className="ds-dropzone-preview"
							role="group"
							aria-label="Selected photo"
							aria-describedby={localError === '' ? undefined : errId}
							data-dragging={dragging || undefined}
							onDragEnter={onDragOver}
							onDragOver={onDragOver}
							onDragLeave={onDragLeave}
							onDrop={onDrop}
						>
							<div className="ds-dropzone-img">
								<img src={selected.url} alt={selected.file.name} />
							</div>
							<div className="ds-dropzone-actions">
								<button
									ref={replaceRef}
									type="button"
									className="ds-btn ds-btn-secondary ds-btn-sm"
									disabled={submitting}
									onClick={openPicker}
								>
									<Mark name="image-up" />
									Replace photo
								</button>
								<button
									type="button"
									className="ds-btn ds-btn-ghost ds-btn-sm"
									disabled={submitting}
									onClick={removeFile}
								>
									<Mark name="trash-2" />
									Remove
								</button>
							</div>
						</div>
					)}
					<input
						ref={chooserRef}
						type="file"
						accept={LOGO_ACCEPT}
						hidden
						tabIndex={-1}
						aria-hidden="true"
						onChange={(event) => {
							const file = event.currentTarget.files?.[0];
							event.currentTarget.value = '';
							if (file !== undefined) acceptFile(file);
						}}
					/>
					<p key={errorCount} className="ds-field-err ds-dropzone-err" id={errId} role="alert">
						{localError === '' ? null : <span>{localError}</span>}
					</p>
					<p className="ds-sr-only" role="status">
						{status}
					</p>
				</div>
				<PressAnswer id="photo-refusal" refusal={shownNotAdded}>
					<div className="adm-actions">
						<Button
							variant="primary"
							aria-describedby={shownNotAdded === null ? undefined : 'photo-refusal'}
							aria-busy={submitting || undefined}
							aria-disabled={submitting || undefined}
						>
							Add photo
						</Button>
					</div>
				</PressAnswer>
			</Stack>
		</Form>
	);
}
