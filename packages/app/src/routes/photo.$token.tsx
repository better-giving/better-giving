import { Button } from '@better-giving/operator/components/controls/Button';
import { Stack } from '@better-giving/operator/components/shell/Layout';
import { PanelRoute } from '@better-giving/operator/components/shell/PanelRoute';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { Mark } from '@better-giving/operator/components/status/Mark';
import {
	type DragEvent,
	type FormEvent,
	type KeyboardEvent,
	useEffect,
	useId,
	useRef,
	useState
} from 'react';
import { data, Form, useNavigation } from 'react-router';
import { operatorLinks } from '$lib/admin/operator-links';
import { PressAnswer } from '$lib/admin/refusal';
import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { placePostedPhoto, readLiveLink } from '$lib/server/connector/photos';
import { database } from '../context';
import type { Route } from './+types/photo.$token';

// the page a chat's photo link opens ($lib/server/connector/photos.ts): one photo, for one page,
// once, within half an hour. no dashboard session — the link is the permission — so it shows only
// whether the link still works and a photo dropzone, and the photo lands on the page, which donors
// see at once where it is published.

const PHOTO_ACCEPT = 'image/webp,image/jpeg,image/png';
const ONE_AT_A_TIME = 'Drop one file at a time.';
const CHOOSE_FIRST = 'Choose a photo first.';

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
			<PhotoForm notAdded={notAdded} refused={refused} />
		</PanelRoute>
	);
}

function PhotoForm({
	notAdded,
	refused
}: {
	readonly notAdded: React.ReactNode;
	readonly refused: boolean;
}) {
	const id = useId();
	const factsId = `${id}-facts`;
	const errId = `${id}-err`;
	const inputRef = useRef<HTMLInputElement>(null);
	const zoneRef = useRef<HTMLDivElement>(null);
	const navigation = useNavigation();
	const submitting = navigation.state === 'submitting';

	const [dragging, setDragging] = useState(false);
	const [selected, setSelected] = useState<{ file: File; url: string } | null>(null);
	const [localError, setLocalError] = useState('');
	const [errorCount, setErrorCount] = useState(0);
	const [status, setStatus] = useState('');

	useEffect(() => {
		return () => {
			if (selected !== null) URL.revokeObjectURL(selected.url);
		};
	}, [selected]);

	const openPicker = () => {
		if (!submitting) inputRef.current?.click();
	};

	const acceptFile = (file: File, syncInput: boolean) => {
		if (syncInput && inputRef.current !== null && typeof DataTransfer !== 'undefined') {
			const transfer = new DataTransfer();
			transfer.items.add(file);
			inputRef.current.files = transfer.files;
		}
		setLocalError('');
		setSelected({ file, url: URL.createObjectURL(file) });
		setStatus(`Selected ${file.name}.`);
	};

	const removeFile = () => {
		if (inputRef.current !== null) inputRef.current.value = '';
		setSelected(null);
		setLocalError('');
		setStatus('Photo removed.');
		queueMicrotask(() => zoneRef.current?.focus());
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

	const onDrop = (event: DragEvent) => {
		event.preventDefault();
		setDragging(false);
		if (submitting) return;
		const { files } = event.dataTransfer;
		if (files.length > 1) {
			setLocalError(ONE_AT_A_TIME);
			setErrorCount((n) => n + 1);
		} else if (files[0] !== undefined) {
			acceptFile(files[0], true);
		}
	};

	const onSubmit = (event: FormEvent<HTMLFormElement>) => {
		if (submitting) {
			event.preventDefault();
			return;
		}
		if (selected === null && (inputRef.current?.files?.length ?? 0) === 0) {
			event.preventDefault();
			setLocalError(CHOOSE_FIRST);
			setErrorCount((n) => n + 1);
			zoneRef.current?.focus();
		}
	};

	const describedBy = localError === '' ? factsId : `${factsId} ${errId}`;

	return (
		<Form method="post" encType="multipart/form-data" onSubmit={onSubmit}>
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
							aria-busy={submitting || undefined}
							data-dragging={dragging || undefined}
							onClick={openPicker}
							onKeyDown={onKeyDown}
							onDragEnter={onDragOver}
							onDragOver={onDragOver}
							onDragLeave={(event) => {
								if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
									setDragging(false);
								}
							}}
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
						<div className="ds-dropzone-preview">
							<div className="ds-dropzone-img">
								<img src={selected.url} alt={selected.file.name} />
							</div>
							<div className="ds-dropzone-actions">
								<button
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
						ref={inputRef}
						type="file"
						name="file"
						accept={PHOTO_ACCEPT}
						hidden
						tabIndex={-1}
						aria-hidden="true"
						onChange={(event) => {
							const file = event.currentTarget.files?.[0];
							if (file !== undefined) acceptFile(file, false);
						}}
					/>
					<p key={errorCount} className="ds-field-err ds-dropzone-err" id={errId} role="alert">
						{localError === '' ? null : <span>{localError}</span>}
					</p>
					<p className="ds-sr-only" role="status">
						{status}
					</p>
				</div>
				<PressAnswer id="photo-refusal" refusal={notAdded}>
					<div className="adm-actions">
						<Button
							variant="primary"
							aria-describedby={refused ? 'photo-refusal' : undefined}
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
