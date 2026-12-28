import { useEffect, useId, useRef, useState } from 'react';
import { ReplacePhotoControl } from '../page-edit/replace-photo';
import { type CropSquare, LOGO_ACCEPT } from './logo-crop';
import { LogoCropDialog } from './logo-crop-dialog';
import { LogoDropzone } from './logo-dropzone';
import { type Squared, squareLogo } from './logo-square';

export type LogoPickerProps = {
	/** the logo as it is served; absent while none is stored. */
	readonly src: string | undefined;
	/**
	 * `uploading` while the route posts the square; `removing` while it takes the logo off; or the
	 * sentence of the last refusal, under the press.
	 */
	readonly state?: 'uploading' | 'removing' | { readonly refused: string } | undefined;
	/** why no logo can be added yet, under a tile held for it. */
	readonly held?: string | undefined;
	/** a saved crop, cropped and resized, or refused. the route posts `blob` and moves `state`. */
	readonly onSquared: (squared: Squared) => void;
	readonly onRemove: () => void;
};

/**
 * the organisation's logo: a tile to press or drop on while none is stored (./logo-dropzone.tsx), the
 * logo with its Replace and Remove once one is, and between a pick and its upload the crop card the
 * operator keeps a square of the file in. Cancel posts nothing; Save crops the file to the square
 * and resizes it here (./logo-square.ts), and hands the result to the route.
 */
export function LogoPicker({ src, state, held, onSquared, onRemove }: LogoPickerProps) {
	const [chosen, setChosen] = useState<File | null>(null);
	const [squaring, setSquaring] = useState(false);
	const tile = useRef<HTMLDivElement>(null);
	const pressId = useId();
	const placed = src !== undefined;

	// the tile and the stored logo replace each other, so focus that went with the one lands on the
	// other. focus moved elsewhere meanwhile stays there.
	const wasPlaced = useRef(placed);
	useEffect(() => {
		if (wasPlaced.current === placed) return;
		wasPlaced.current = placed;
		if (document.activeElement !== document.body) return;
		(tile.current ?? document.getElementById(pressId))?.focus();
	}, [placed, pressId]);

	// the press and the tile stay closed while `squaring` is up, so no second save starts under this one.
	const save = async (file: File, square: CropSquare) => {
		setChosen(null);
		setSquaring(true);
		const squared = await squareLogo(file, square);
		setSquaring(false);
		onSquared(squared);
	};

	return (
		<>
			{placed ? (
				<ReplacePhotoControl
					noun="logo"
					imageSrc={src}
					describe={false}
					frame="square"
					accept={LOGO_ACCEPT}
					onChosen={setChosen}
					state={squaring ? 'resizing' : state}
					onRemove={onRemove}
					pressId={pressId}
				/>
			) : (
				<LogoDropzone
					ref={tile}
					onChosen={setChosen}
					busy={squaring || state === 'uploading'}
					refusal={typeof state === 'object' ? state.refused : ''}
					held={held}
				/>
			)}
			{chosen === null ? null : (
				<LogoCropDialog
					file={chosen}
					onSave={(square) => save(chosen, square)}
					onCancel={() => setChosen(null)}
					onSwap={setChosen}
					fallbackFocus={tile}
				/>
			)}
		</>
	);
}
