import { Button } from '@better-giving/operator/components/controls/Button';
import { CheckboxGroup } from '@better-giving/operator/components/forms/CheckboxGroup';
import { Section } from '@better-giving/operator/components/shell/Layout';
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ColourPicker } from '../colour-picker';
import buildingMark from './org-building.svg';
import { qrPng, qrShape } from './qr-png';

export type QrCodeProps = {
	/** what the address opens, said before it. */
	readonly name: string;
	readonly address: string;
	/** ends the downloaded file's name: `qr-code-<fileId>.png`. */
	readonly fileId: string;
	/** the organization's logo, or null for the building mark. */
	readonly logo: string | null;
};

/** one address's code as it is being designed, and the press that saves it as a PNG. */
export function useQrDesign({ address, fileId, logo }: Omit<QrCodeProps, 'name'>) {
	const [color, setColor] = useState('#000000');
	const [showLogo, setShowLogo] = useState(true);
	// the logo that failed and not a flag, so a new logo gets its own attempt.
	const [failedLogo, setFailedLogo] = useState<string | null>(null);
	const shape = useMemo(() => qrShape(address), [address]);
	const logoFailed = useCallback(() => setFailedLogo(logo), [logo]);
	const logoSrc = logo === null || logo === failedLogo ? buildingMark : logo;

	const download = async () => {
		const link = document.createElement('a');
		link.href = await qrPng(shape, color, showLogo ? logoSrc : null);
		link.download = `qr-code-${fileId}.png`;
		link.click();
	};

	return {
		shape,
		color,
		setColor,
		showLogo,
		setShowLogo,
		logoSrc,
		logoFailed,
		download
	};
}

/** the code, with `caption` under it, and the color and the logo it is drawn with. */
export function QrDesign({
	design,
	caption
}: {
	readonly design: ReturnType<typeof useQrDesign>;
	readonly caption?: ReactNode;
}) {
	const id = useId();
	const { shape, color, setColor, showLogo, setShowLogo, logoSrc, logoFailed } = design;
	const logoRef = useRef<HTMLImageElement>(null);

	// a logo that failed before hydration fired its error before react was listening.
	useEffect(() => {
		const image = logoRef.current;
		if (image?.complete && image.naturalWidth === 0) logoFailed();
	}, [logoFailed]);

	return (
		<>
			<div className="adm-qr__code">
				<div className="adm-qr__plate">
					<svg viewBox={`0 0 ${shape.size} ${shape.size}`} aria-hidden="true">
						<path d={shape.path} fill={color} />
					</svg>
					{showLogo ? (
						<img ref={logoRef} className="adm-qr__logo" src={logoSrc} alt="" onError={logoFailed} />
					) : null}
				</div>
				{caption}
			</div>
			<div className="adm-actions">
				<label className="adm-field__label" id={`${id}-color-label`} htmlFor={`${id}-color`}>
					Color
				</label>
				<ColourPicker
					id={`${id}-color`}
					labelId={`${id}-color-label`}
					label="Color"
					colour={color}
					onPick={setColor}
				/>
				<CheckboxGroup
					id={`${id}-logo`}
					items={[
						{
							id: `${id}-logo-shown`,
							label: 'Show logo in center',
							checked: showLogo,
							onChange: (event) => setShowLogo(event.currentTarget.checked)
						}
					]}
				/>
			</div>
		</>
	);
}

/** the "QR code" card: one address's code, its color and logo, and its download. */
export function QrCode({ name, ...address }: QrCodeProps) {
	const id = useId();
	const design = useQrDesign(address);

	return (
		<Section card labelledBy={`${id}-title`}>
			<h2 className="adm-cardtitle" id={`${id}-title`}>
				QR code
			</h2>
			<div className="adm-stack">
				<QrDesign
					design={design}
					caption={
						<p className="adm-hint">
							{name}: <span className="adm-url">{address.address}</span>
						</p>
					}
				/>
				<div className="adm-actions">
					<Button
						type="button"
						variant="primary"
						mark="arrow-down-to-line"
						aria-label="Download QR code"
						onClick={design.download}
					>
						Download
					</Button>
				</div>
			</div>
		</Section>
	);
}
