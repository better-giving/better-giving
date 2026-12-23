import { Mark } from '@better-giving/operator/components/status/Mark';
import { type DragEvent, type KeyboardEvent, type RefObject, useId, useState } from 'react';
import { usePhotoPicker } from '../photo-picker';
import { LOGO_ACCEPT } from './logo-crop';

const ONE_AT_A_TIME = 'Drop one file at a time.';
const ADDING = 'Adding your logo';

export type LogoDropzoneProps = {
	/** the tile, for a caller that moves the focus to it. */
	readonly ref: RefObject<HTMLDivElement | null>;
	/** one file, chosen or dropped, of any type: the crop card refuses what a logo is not taken in. */
	readonly onChosen: (file: File) => void;
	/** a logo is being resized or stored. */
	readonly busy: boolean;
	/** the last refusal's sentence, or `''`. */
	readonly refusal: string;
};

/**
 * where the logo goes before there is one: the registry's dropzone (file-dropzone-css.usage.md) as
 * a square tile, pressed for a file or dropped on. one element in every state, so the focus on it
 * stays through the crop and the upload.
 */
export function LogoDropzone({ ref, onChosen, busy, refusal }: LogoDropzoneProps) {
	const errId = `${useId()}-err`;
	const [dragging, setDragging] = useState(false);
	/** drops refused here, counted so that a repeat is a new alert and is read again. */
	const [refusedDrops, setRefusedDrops] = useState(0);
	const [several, setSeveral] = useState(false);
	const chosen = (file: File) => {
		setSeveral(false);
		onChosen(file);
	};
	const picker = usePhotoPicker({ onChosen: chosen, accept: LOGO_ACCEPT });

	const pressed = (event: KeyboardEvent) => {
		if (busy || (event.key !== 'Enter' && event.key !== ' ')) return;
		event.preventDefault();
		picker.open();
	};
	// taken while busy too, or the browser opens the file in the dashboard's place.
	const heldOver = (event: DragEvent) => {
		event.preventDefault();
		if (!busy) setDragging(true);
	};
	const dropped = (event: DragEvent) => {
		event.preventDefault();
		setDragging(false);
		if (busy) return;
		const { files } = event.dataTransfer;
		if (files.length > 1) {
			setSeveral(true);
			setRefusedDrops((n) => n + 1);
		} else if (files[0] !== undefined) chosen(files[0]);
	};

	const said = busy ? '' : several ? ONE_AT_A_TIME : refusal;
	return (
		<div>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: it has a role in every state, one the lint does not read out of a condition. */}
			<div
				ref={ref}
				className="ds-dropzone adm-dropsquare"
				role={busy ? 'group' : 'button'}
				tabIndex={busy ? -1 : 0}
				aria-busy={busy || undefined}
				aria-invalid={said === '' ? undefined : 'true'}
				aria-describedby={said === '' ? undefined : errId}
				data-dragging={dragging || undefined}
				onClick={() => {
					if (!busy) picker.open();
				}}
				onKeyDown={pressed}
				onDragEnter={heldOver}
				onDragOver={heldOver}
				onDragLeave={(event) => {
					if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
				}}
				onDrop={dropped}
			>
				{busy ? (
					<div className="ds-dropzone-file">
						<Mark name="image-up" size="lg" />
						<span className="ds-dropzone-name">{ADDING}</span>
					</div>
				) : (
					<>
						<Mark name="image-up" size="lg" />
						<span className="ds-dropzone-title">
							Drop a logo here, or <span className="ds-dropzone-link">choose a file</span>
						</span>
						<span className="ds-dropzone-touch ds-btn ds-btn-secondary ds-btn-sm">
							<Mark name="image-up" />
							Add logo
						</span>
					</>
				)}
			</div>
			{picker.field}
			<p key={refusedDrops} className="ds-field-err" id={errId} role="alert">
				{said}
			</p>
			<p className="adm-vh" role="status">
				{busy ? ADDING : null}
			</p>
		</div>
	);
}
