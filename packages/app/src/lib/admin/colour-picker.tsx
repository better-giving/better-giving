import { ColorPicker, parseColor } from '@ark-ui/react/color-picker';
import { Portal } from '@ark-ui/react/portal';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { useState } from 'react';

type ColourPickerProps = {
	/** the control's own id, which its label names. */
	readonly id: string;
	/** the id of the label the control is named by, ahead of the colour it holds. */
	readonly labelId: string;
	/** names the open picker. */
	readonly label: string;
	/** `#rrggbb`. */
	readonly colour: string;
	/** what the control reads as in place of the colour's hex. */
	readonly words?: string | undefined;
	/** told each colour picked, `#rrggbb` in lowercase, and nothing where the pick is the colour held. */
	readonly onPick: (colour: string) => void;
	readonly describedBy?: string | undefined;
	readonly refused?: boolean | undefined;
};

const hexOf = (colour: ReturnType<typeof parseColor>) => colour.toString('hex').toLowerCase();

/**
 * a colour, picked. the control shows it and opens ark's picker: the square, the hue and the hex.
 * nothing here posts.
 *
 * the picker's own colour is held beside `colour` because a hex keeps less: a grey has no hue, so a
 * picker drawn from the hex alone would put the hue back to red at every step.
 */
export function ColourPicker({
	id,
	labelId,
	label,
	colour,
	words,
	onPick,
	describedBy,
	refused = false
}: ColourPickerProps) {
	const [held, setHeld] = useState(() => parseColor(colour).toFormat('hsba'));
	const shown = hexOf(held) === colour ? held : parseColor(colour).toFormat('hsba');

	const take = (next: typeof held) => {
		setHeld(next.toFormat('hsba'));
		const picked = hexOf(next);
		if (picked !== colour) onPick(picked);
	};

	return (
		<ColorPicker.Root
			className="adm-colour"
			ids={{ trigger: id, label: labelId }}
			format="hsba"
			value={shown}
			onValueChange={(details) => take(details.value)}
			positioning={{ placement: 'bottom-start', gutter: 4 }}
			lazyMount
		>
			<ColorPicker.Trigger
				className="ds-field-input ds-select-trigger"
				data-placeholder-shown={words === undefined ? undefined : ''}
				aria-labelledby={`${labelId} ${id}-colour`}
				aria-describedby={describedBy}
				aria-invalid={refused || undefined}
			>
				<span className="adm-colour__held">
					<ColorPicker.ValueSwatch className="adm-colour__swatch" />
					<span id={`${id}-colour`}>{words ?? colour.toUpperCase()}</span>
				</span>
				<span className="ds-select-chevron">
					<Mark name="chevron-down" size="lg" />
				</span>
			</ColorPicker.Trigger>
			<Portal>
				<ColorPicker.Positioner>
					<ColorPicker.Content className="adm-colour__panel" aria-label={label}>
						<ColorPicker.Area className="adm-colour__area">
							<ColorPicker.AreaBackground className="adm-colour__ground" />
							<ColorPicker.AreaThumb className="adm-colour__thumb" />
						</ColorPicker.Area>
						<ColorPicker.ChannelSlider channel="hue" className="adm-colour__hue">
							<ColorPicker.ChannelSliderTrack className="adm-colour__track" />
							<ColorPicker.ChannelSliderThumb className="adm-colour__thumb" />
						</ColorPicker.ChannelSlider>
						<ColorPicker.ChannelInput
							channel="hex"
							className="ds-field-input ds-field-input-mono"
							aria-label="Hex code"
						/>
					</ColorPicker.Content>
				</ColorPicker.Positioner>
			</Portal>
		</ColorPicker.Root>
	);
}
