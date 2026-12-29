import { image_cropper } from '@better-giving/operator/registry/styles/image-cropper-css.js';
import { type RefObject, useEffect, useEffectEvent, useId, useRef } from 'react';
import { Modal } from '$lib/modal';
import type { PhotoRule } from './photo-crop';

// the part of a photo that is kept, chosen before anything is sent: the registry's cropper
// (image-cropper-css.usage.md) in the registry's dialog. its script draws the photo and the frame
// into the empty box, and holds Use this photo until the photo has loaded. the photo reached here is
// one the field takes: ./photo-field.tsx turns down the rest first.
//
// it stands over a donor-dressed screen and over the dashboard, so it wears the name each one's sheet
// orders a dialog's buttons by: `.sa-dialog` in ./area.css, `.adm-owndialog` in
// ../dashboard/dashboard.css.

export function PhotoCropDialog({
	file,
	rule,
	onCrop,
	onCancel,
	fallbackFocus
}: {
	readonly file: File;
	readonly rule: PhotoRule;
	/** the kept part, at the size of the photo's own pixels. */
	readonly onCrop: (kept: HTMLCanvasElement) => void;
	readonly onCancel: () => void;
	/**
	 * where focus goes when the card comes down and no control opened it: a drop, or a browser that
	 * does not focus a pressed button.
	 */
	readonly fallbackFocus: RefObject<HTMLElement | null>;
}) {
	const title = `${useId()}-title`;
	const cancel = useRef<HTMLButtonElement>(null);
	const box = useRef<HTMLDivElement>(null);
	const crop = useEffectEvent(onCrop);
	useEffect(() => {
		const root = box.current?.parentElement;
		if (!root) return;
		const src = URL.createObjectURL(file);
		const off = image_cropper(root, {
			src,
			aspect: rule.aspect,
			round: rule.round,
			on_crop: (kept) => crop(kept)
		});
		return () => {
			off();
			URL.revokeObjectURL(src);
		};
	}, [file, rule]);
	return (
		<Modal
			role="dialog"
			labelledBy={title}
			onDismiss={onCancel}
			initialFocus={cancel}
			fallbackFocus={[fallbackFocus]}
			closeOnScrim
			className="ds-dialog-md sa-dialog adm-owndialog"
		>
			<h2 className="ds-dialog-title" id={title}>
				Crop your photo
			</h2>
			<div ref={box} className="ds-image-cropper" />
			<div className="ds-dialog-foot">
				<div className="ds-dialog-actions">
					<button
						ref={cancel}
						type="button"
						className="ds-btn ds-btn-secondary adm-btn"
						onClick={onCancel}
					>
						Cancel
					</button>
					<button type="button" className="ds-btn ds-btn-primary adm-btn" data-ds-apply="">
						Use this photo
					</button>
				</div>
			</div>
		</Modal>
	);
}
