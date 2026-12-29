import { ColorPicker, parseColor, useColorPicker } from '@ark-ui/react/color-picker';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { type FocusEvent, type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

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

/** a hex as the box takes it: three digits or six, and one or two more for an alpha. */
const TYPED_HEX = /^#?((?:[\da-f]{3}){1,2}|[\da-f]{4}|[\da-f]{8})$/i;

/** how far Page Up and Page Down move the hue, in degrees. */
const HUE_PAGE = 10;

const hexOf = (colour: ReturnType<typeof parseColor>) => colour.toString('hex').toLowerCase();

/**
 * a colour, picked. the control shows it and opens ark's picker: the square, the hue and the hex.
 * nothing here posts, and the hex box is kept out of the form around it (`form=""`) because conform
 * puts the keyboard on the first nameless box of a form whose save was refused as a whole.
 *
 * the picker's own colour is held beside `colour` because a hex keeps less: a grey has no hue, so a
 * picker drawn from the hex alone would put the hue back to red at every step.
 *
 * the panel is drawn beside the control rather than in a portal, so tab goes from its last box to the
 * page's next one.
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
		const picked = hexOf(next);
		// the hex box hands its colour back on every blur, with the hue a grey has lost.
		if (next.getFormat() !== 'hsba' && picked === hexOf(shown)) return;
		setHeld(next.toFormat('hsba'));
		if (picked !== colour) onPick(picked);
	};

	const panel = useRef<HTMLDivElement>(null);
	const picker = useColorPicker({
		ids: { trigger: id, label: labelId },
		format: 'hsba',
		value: shown,
		onValueChange: (details) => take(details.value),
		// ark closes by putting the keyboard back on the control, which would take it off whatever was
		// pressed or tabbed to. closed here without that, and a frame later, once the hex box has handed
		// over what was typed in it. a press on the page's scrollbar leaves the keyboard in the box, which
		// hands the hex over once the keyboard is taken off it here.
		onInteractOutside: (event) => {
			event.preventDefault();
			requestAnimationFrame(() => {
				const at = document.activeElement;
				if (at instanceof HTMLElement && panel.current?.contains(at)) at.blur();
				picker.setOpen(false);
			});
		},
		// fixed, so a dialog the control stands in does not cut the panel off at its edge.
		positioning: { strategy: 'fixed', placement: 'bottom-start', gutter: 4, fitViewport: true }
	});

	// on a device with a touch screen ark stays open when the keyboard moves on, by tab or by the arrows
	// over ios's own keyboard. only a stop the keyboard can move to counts: in safari a press on the
	// control hands the focus to the page's `<main>`, and closing on that would have the same press open
	// the picker again.
	const left = (event: FocusEvent) => {
		const to = event.relatedTarget;
		if (!(to instanceof HTMLElement) || to.tabIndex < 0 || event.currentTarget.contains(to)) return;
		picker.setOpen(false);
	};

	// ark starts a drag from the colour it holds and only then takes the keyboard off the hex box, whose
	// colour it no longer reads by then. taken here first, and drawn at once, so the drag starts from it.
	const typedFirst = (event: PointerEvent) => {
		const box = document.activeElement;
		if (!(box instanceof HTMLInputElement) || box === event.target) return;
		const typed = event.currentTarget.contains(box) ? TYPED_HEX.exec(box.value)?.[1] : undefined;
		if (typed !== undefined) {
			const colour = parseColor(`#${typed}`).withChannelValue('alpha', 1);
			flushSync(() => take(colour));
		}
	};

	// ark sends these two keys with no distance, which lands the hue on red.
	const pageHue = (event: KeyboardEvent) => {
		if (event.key !== 'PageUp' && event.key !== 'PageDown') return;
		event.preventDefault();
		event.stopPropagation();
		take(shown.incrementChannel('hue', event.key === 'PageUp' ? HUE_PAGE : -HUE_PAGE));
	};

	return (
		<ColorPicker.RootProvider value={picker} className="adm-colour" lazyMount onBlur={left}>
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
			<ColorPicker.Positioner>
				<ColorPicker.Content
					ref={panel}
					className="adm-colour__panel"
					aria-label={label}
					onPointerDownCapture={typedFirst}
				>
					<ColorPicker.Area className="adm-colour__area">
						<ColorPicker.AreaBackground className="adm-colour__ground" />
						<ColorPicker.AreaThumb className="adm-colour__thumb" />
					</ColorPicker.Area>
					<ColorPicker.ChannelSlider
						channel="hue"
						className="adm-colour__hue"
						onKeyDownCapture={pageHue}
					>
						<ColorPicker.ChannelSliderTrack className="adm-colour__track" />
						<ColorPicker.ChannelSliderThumb className="adm-colour__thumb" />
					</ColorPicker.ChannelSlider>
					<ColorPicker.ChannelInput
						channel="hex"
						className="ds-field-input ds-field-input-mono"
						aria-label="Hex code"
						form=""
					/>
				</ColorPicker.Content>
			</ColorPicker.Positioner>
		</ColorPicker.RootProvider>
	);
}
