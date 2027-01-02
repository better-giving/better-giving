import { resizeImage } from '@better-giving/operator/images/resize';
import {
	type CSSProperties,
	type DragEvent,
	type KeyboardEvent,
	useEffect,
	useEffectEvent,
	useRef,
	useState
} from 'react';
import { LOGO_ACCEPT, takesLogo } from '$lib/admin/settings/logo-crop';
import { imageSrc } from '$lib/page/image-src';
import {
	ONE_PHOTO_AT_A_TIME,
	PHOTO_NOT_STORED,
	PHOTO_TOO_LARGE,
	PHOTO_UNREADABLE,
	PHOTO_WRONG_TYPE,
	type Refusal
} from './copy';
import { Mark } from './glyph';
import { keptSize, type PhotoRule, photoSourceRefusal } from './photo-crop';
import { PhotoCropDialog } from './photo-crop-dialog';

// a photo a supporter gives, in the registry's dropzone in the photo's own shape
// (file-dropzone-css.usage.md): the area it is pressed for or dropped on, with what the area takes
// written in it, then the picture over Replace, Crop and Remove. a chosen file is measured first, and
// one too small for its place is turned down under the area without a crop; the rest open the crop
// (./photo-crop-dialog.tsx), and what it keeps is drawn at its rule's size here (`keptSize` in
// ./photo-crop.ts). Crop is there while the file that was chosen is still held, which is until the
// page is left: all that is stored is the cut.
//
// given an `uploadUrl`, the cut is posted there and its answer's `id` is what the form posts under
// `name`; given none, the cut is the file the form posts under `name` itself, which a form doing so
// sends as `multipart/form-data`. a refusal, the server's included, is said under the area or the
// picture and describes the control that holds focus.
//
// it is drawn on a donor-dressed screen and in the dashboard, so it wears the registry's classes
// alone, which both link.

/** what `uploadUrl` answers: the stored photo's id, or why it was not stored. */
type UploadAnswer =
	| { readonly id: string }
	| { readonly error: string; readonly fix?: string | undefined };

/** the photo's own size, or null where the browser cannot open it. */
async function measure(file: Blob): Promise<{ width: number; height: number } | null> {
	try {
		const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
		const size = { width: bitmap.width, height: bitmap.height };
		bitmap.close();
		return size;
	} catch {
		return null;
	}
}

/** what the crop kept as the file to send, drawn at its rule's size, or why there is none. */
async function drawn(
	kept: HTMLCanvasElement,
	rule: PhotoRule
): Promise<{ readonly file: File } | { readonly refused: Refusal }> {
	const { width, height } = keptSize(rule, kept.width);
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext('2d');
	if (context === null) return { refused: PHOTO_UNREADABLE };
	context.imageSmoothingQuality = 'high';
	context.drawImage(kept, 0, 0, width, height);
	const whole = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
	if (whole === null) return { refused: PHOTO_UNREADABLE };
	const sized = await resizeImage(new File([whole], 'photo.png', { type: whole.type }));
	// the resize steps a photo with any transparent pixel down in size to fit the byte cap, which can
	// take it under the width the server takes.
	if (!sized.ok || sized.width < rule.keptMin) return { refused: PHOTO_TOO_LARGE };
	return { file: new File([sized.blob], 'photo.png', { type: sized.blob.type }) };
}

/**
 * the stored photo's id, or why there is none: the server's own words where it refused the photo or
 * the caller (routes/fundraise.photo.ts), ours where the server failed or never answered.
 */
async function upload(
	uploadUrl: string,
	file: File
): Promise<{ readonly id: string } | { readonly refused: Refusal }> {
	const body = new FormData();
	body.set('file', file);
	let answer: Response;
	let read: UploadAnswer;
	try {
		answer = await fetch(uploadUrl, { method: 'POST', body });
		read = (await answer.json()) as UploadAnswer;
	} catch {
		return { refused: PHOTO_NOT_STORED };
	}
	if (answer.ok && 'id' in read && typeof read.id === 'string') return { id: read.id };
	// a 5xx's `error` is written for the log, not for a supporter.
	if (answer.status < 500 && 'error' in read && typeof read.error === 'string') {
		return { refused: { wrong: read.error, fix: read.fix } };
	}
	return { refused: PHOTO_NOT_STORED };
}

export type PhotoFieldProps = {
	/**
	 * the id of the control that takes focus, the area or Replace; `${id}-err`, `${id}-fix` and
	 * `${id}-facts` describe it, and `${id}-label` names the area.
	 */
	readonly id: string;
	/**
	 * what the photo posts under: the stored photo's id in a hidden box where there is an
	 * `uploadUrl`, the cut itself where there is none.
	 */
	readonly name: string;
	/** the shape the photo is cut to and how large it has to be (./photo-crop.ts). */
	readonly rule: PhotoRule;
	/** the photo saved now, or null: what the form's reset puts back. */
	readonly photoId: string | null;
	/** where a cut is posted, answering `{ id }`; absent, the cut posts with the form. */
	readonly uploadUrl?: string | undefined;
	/** a refusal the server answered with, a new object each answer, about the photo last posted. */
	readonly error?: Refusal | undefined;
	/** told as a cut is being drawn or sent, and how it ended (./use-form-post.ts). */
	readonly onProgress: (progress: PhotoProgress) => void;
};

/** where a chosen photo is: nothing on its way, on its way, in, or turned down. */
export type PhotoProgress = 'still' | 'working' | 'added' | 'refused';

export function PhotoField({
	id,
	name,
	rule,
	photoId,
	uploadUrl,
	error,
	onProgress
}: PhotoFieldProps) {
	const [stored, setStored] = useState(photoId);
	/** the preview address of a cut held to post with the form, or null. */
	const [held, setHeld] = useState<string | null>(null);
	/** the file the photo now drawn was cut from, which Crop opens again. */
	const [original, setOriginal] = useState<File | null>(null);
	const [cropping, setCropping] = useState<File | null>(null);
	const [working, setWorking] = useState(false);
	const [dragging, setDragging] = useState(false);
	/** our refusal, numbered: a new one replaces the alert, so a repeat is read. */
	const refusals = useRef(0);
	const [refused, setRefused] = useState<{ readonly why: Refusal; readonly n: number } | null>(
		null
	);
	/** the server's refusal the supporter has since answered with another photo, or by taking it out. */
	const [answered, setAnswered] = useState<Refusal | undefined>(undefined);
	const [said, setSaid] = useState('');
	/** set where the control that held focus went with the screen it stood on. */
	const [landing, setLanding] = useState<object | null>(null);
	const chooser = useRef<HTMLInputElement>(null);
	const area = useRef<HTMLDivElement>(null);
	const replace = useRef<HTMLButtonElement>(null);
	const posted = useRef<HTMLInputElement>(null);

	// a preview's address lives as long as the cut it draws.
	useEffect(() => (held === null ? undefined : () => URL.revokeObjectURL(held)), [held]);

	// an uploaded or removed photo writes a hidden input; notify conform after commit so form.dirty follows.
	const lastStored = useRef(stored);
	useEffect(() => {
		if (lastStored.current === stored) return;
		lastStored.current = stored;
		if (uploadUrl !== undefined) {
			posted.current?.dispatchEvent(new Event('input', { bubbles: true }));
		}
	}, [stored, uploadUrl]);

	/* the cut goes into the posted file box's `files`, which a script can set only as a whole
	   `FileList` and only one a `DataTransfer` made: so the box holds exactly the cut, or nothing. */
	const hold = (file: File | null) => {
		const list = new DataTransfer();
		if (file !== null) list.items.add(file);
		if (posted.current !== null) posted.current.files = list.files;
		setHeld(file === null ? null : URL.createObjectURL(file));
	};

	/* the form's reset puts back the photo saved last, as it does every box. it also runs as a save
	   lands (`useAdminForm`), when the photo drawn is the one just saved and keeps its Crop. */
	const putBack = useEffectEvent(() => {
		clear();
		if (held !== null) hold(null);
		if (held === null && stored === photoId) return;
		setStored(photoId);
		setOriginal(null);
		setSaid('');
	});
	useEffect(() => {
		const form = posted.current?.form;
		if (!form) return;
		const onReset = () => putBack();
		form.addEventListener('reset', onReset);
		return () => form.removeEventListener('reset', onReset);
	}, []);

	// the area and the picture replace each other, so focus that fell to the body with the one that
	// went lands on whichever stands now: Replace, or the empty area. focus the supporter moved
	// elsewhere stays where they put it.
	useEffect(() => {
		if (landing === null || document.activeElement !== document.body) return;
		(replace.current ?? area.current)?.focus();
	}, [landing]);

	const refuse = (why: Refusal) => {
		refusals.current += 1;
		setRefused({ why, n: refusals.current });
	};
	const clear = () => {
		setRefused(null);
		setAnswered(error);
	};

	const choose = async (file: File) => {
		clear();
		if (!takesLogo(file)) {
			refuse(PHOTO_WRONG_TYPE);
			return;
		}
		const size = await measure(file);
		const refusal =
			size === null ? PHOTO_UNREADABLE : photoSourceRefusal(rule, size.width, size.height);
		if (refusal !== null) refuse(refusal);
		else setCropping(file);
	};

	const settle = (refusal: Refusal | null) => {
		setWorking(false);
		onProgress(refusal === null ? 'added' : 'refused');
		setLanding({});
		setSaid(refusal === null ? 'Photo added.' : '');
		if (refusal !== null) refuse(refusal);
	};

	const keep = async (file: File, kept: HTMLCanvasElement) => {
		setCropping(null);
		clear();
		setWorking(true);
		onProgress('working');
		setSaid('Adding your photo…');
		const cut = await drawn(kept, rule);
		if ('refused' in cut) {
			settle(cut.refused);
			return;
		}
		if (uploadUrl === undefined) {
			hold(cut.file);
		} else {
			const uploaded = await upload(uploadUrl, cut.file);
			if ('refused' in uploaded) {
				settle(uploaded.refused);
				return;
			}
			setStored(uploaded.id);
		}
		setOriginal(file);
		settle(null);
	};

	const pick = () => chooser.current?.click();

	const pressed = (event: KeyboardEvent<HTMLElement>) => {
		if (event.key !== 'Enter' && event.key !== ' ') return;
		event.preventDefault();
		pick();
	};

	/* a file held over the area or the picture, and dropped on either. */
	const drop = {
		'data-dragging': dragging || undefined,
		onDragEnter: (event: DragEvent<HTMLElement>) => {
			event.preventDefault();
			setDragging(true);
		},
		onDragOver: (event: DragEvent<HTMLElement>) => {
			event.preventDefault();
			setDragging(true);
		},
		onDragLeave: (event: DragEvent<HTMLElement>) => {
			if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
		},
		onDrop: (event: DragEvent<HTMLElement>) => {
			event.preventDefault();
			setDragging(false);
			const { files } = event.dataTransfer;
			if (files.length > 1) refuse(ONE_PHOTO_AT_A_TIME);
			else if (files[0] !== undefined) void choose(files[0]);
		}
	};

	const shown = refused?.why ?? (error === answered ? undefined : error);
	const src = held ?? (stored === null ? null : imageSrc(stored));
	const describedBy = [
		shown === undefined ? null : `${id}-err`,
		shown?.fix === undefined ? null : `${id}-fix`,
		src === null && !working ? `${id}-facts` : null
	]
		.filter((part) => part !== null)
		.join(' ');
	const circle = rule.round ? ' ds-dropzone-square ds-dropzone-square-fixed ds-dropzone-round' : '';
	return (
		<div
			className="ds-field"
			style={{ '--ds-dropzone-aspect': String(rule.aspect) } as CSSProperties}
		>
			<span className="ds-label" id={`${id}-label`} data-required="false">
				Photo
			</span>
			{uploadUrl === undefined ? (
				<input ref={posted} type="file" name={name} hidden tabIndex={-1} />
			) : (
				<input ref={posted} type="hidden" name={name} value={stored ?? ''} />
			)}
			{/* the busy area and the empty one stand in one place as one element type, so the node, and
			    focus on it, carries from the one to the other. the picture is keyed apart: the busy
			    node it would take over can't hold focus, so focus on it falls to the body and lands. */}
			{working ? (
				// biome-ignore lint/a11y/useSemanticElements: the busy area is the empty one's own node, and a `<fieldset>` would replace it.
				<div
					ref={area}
					id={id}
					className={`ds-dropzone ds-dropzone-shaped${circle}`}
					role="group"
					tabIndex={-1}
					aria-labelledby={`${id}-label`}
					aria-busy="true"
				>
					<Mark name="image-up" />
					<span>Adding your photo…</span>
				</div>
			) : src === null ? (
				// biome-ignore lint/a11y/useSemanticElements: the area is a `div` (file-dropzone-css.usage.md), and the busy area takes over its node.
				<div
					ref={area}
					id={id}
					className={`ds-dropzone ds-dropzone-shaped${circle}`}
					role="button"
					tabIndex={0}
					aria-labelledby={`${id}-label`}
					aria-describedby={describedBy}
					aria-invalid={shown ? 'true' : undefined}
					onClick={pick}
					onKeyDown={pressed}
					{...drop}
				>
					<Mark name="image-up" />
					<span className="ds-dropzone-title">
						{dragging ? (
							'Drop the photo to upload'
						) : (
							<>
								Drop a photo here, or <span className="ds-dropzone-link">choose a file</span>
							</>
						)}
					</span>
					<span className="ds-dropzone-touch ds-dropzone-link">Add photo</span>
					<div className="ds-dropzone-facts" id={`${id}-facts`}>
						<span className="ds-dropzone-types">
							PNG, JPEG or WebP
							{rule.keptMin > 1 ? <span className="ds-sr-only">. </span> : null}
						</span>
						{/* the least a photo needs is said before one is chosen only where many fall short of it. */}
						{rule.keptMin > 1 ? (
							<span className="ds-dropzone-sizes">
								<span className="ds-dropzone-dimensions">At least {rule.widthMin} px wide</span>
							</span>
						) : null}
					</div>
				</div>
			) : (
				// biome-ignore lint/a11y/useSemanticElements: a `<fieldset>` groups boxes, and these are buttons (file-dropzone-css.usage.md).
				<div
					key="preview"
					className="ds-dropzone-preview"
					role="group"
					aria-labelledby={`${id}-label`}
					{...drop}
				>
					<div className={`ds-dropzone-img${circle}`}>
						<img src={src} alt="" />
					</div>
					<div className="ds-dropzone-actions">
						<button
							ref={replace}
							type="button"
							id={id}
							className="ds-btn ds-btn-secondary ds-btn-sm adm-btn"
							aria-label="Replace photo"
							aria-describedby={describedBy || undefined}
							onClick={pick}
						>
							<Mark name="image-up" />
							Replace
						</button>
						{original === null ? null : (
							<button
								type="button"
								className="ds-btn ds-btn-secondary ds-btn-sm adm-btn"
								aria-label="Crop photo"
								onClick={() => setCropping(original)}
							>
								<Mark name="crop" />
								Crop
							</button>
						)}
						<button
							type="button"
							className="ds-btn ds-btn-ghost ds-btn-sm adm-btn"
							aria-label="Remove photo"
							onClick={() => {
								if (held === null) setStored(null);
								else hold(null);
								setOriginal(null);
								clear();
								setSaid('Photo removed.');
								setLanding({});
							}}
						>
							<Mark name="trash" />
							Remove
						</button>
					</div>
				</div>
			)}
			<input
				ref={chooser}
				type="file"
				accept={LOGO_ACCEPT}
				hidden
				tabIndex={-1}
				aria-hidden="true"
				onChange={(event) => {
					const file = event.currentTarget.files?.[0];
					event.currentTarget.value = '';
					if (file !== undefined) void choose(file);
				}}
			/>
			{/* kept as direct siblings rather than wrapped: the sheet reads the refusal as the area's own sibling. */}
			<p
				key={`err-${refused?.n ?? 0}`}
				className="ds-field-err ds-dropzone-err"
				id={`${id}-err`}
				role="alert"
			>
				{shown === undefined ? null : <span>{shown.wrong}</span>}
			</p>
			<p key={`fix-${refused?.n ?? 0}`} className="ds-field-help" id={`${id}-fix`}>
				{shown?.fix}
			</p>
			<p className="ds-sr-only" role="status">
				{said}
			</p>
			{cropping === null ? null : (
				<PhotoCropDialog
					file={cropping}
					rule={rule}
					onCrop={(kept) => void keep(cropping, kept)}
					onCancel={() => setCropping(null)}
					fallbackFocus={area}
				/>
			)}
		</div>
	);
}
