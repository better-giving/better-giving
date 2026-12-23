import { Button } from '@better-giving/operator/components/controls/Button';
import { CheckboxGroup } from '@better-giving/operator/components/forms/CheckboxGroup';
import { Section } from '@better-giving/operator/components/shell/Layout';
import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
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

/** a break point after each `/`, so a long address wraps between its parts. */
const wrapped = (address: string) =>
	address.split('/').map((part, i, parts) => (
		<Fragment key={i}>
			{part}
			{i < parts.length - 1 ? (
				<>
					/<wbr />
				</>
			) : null}
		</Fragment>
	));

/** the "QR code" card: one address's code, its color and logo, and its download. */
export function QrCode({ name, address, fileId, logo }: QrCodeProps) {
	const id = useId();
	const [color, setColor] = useState('#000000');
	const [showLogo, setShowLogo] = useState(true);
	// the logo that failed and not a flag, so a new logo gets its own attempt.
	const [failedLogo, setFailedLogo] = useState<string | null>(null);
	const logoRef = useRef<HTMLImageElement>(null);

	const shape = useMemo(() => qrShape(address), [address]);
	const logoSrc = logo === null || logo === failedLogo ? buildingMark : logo;

	// a logo that failed before hydration fired its error before react was listening.
	useEffect(() => {
		const image = logoRef.current;
		if (image?.complete && image.naturalWidth === 0) setFailedLogo(logo);
	}, [logo]);

	const download = async () => {
		const link = document.createElement('a');
		link.href = await qrPng(shape, color, showLogo ? logoSrc : null);
		link.download = `qr-code-${fileId}.png`;
		link.click();
	};

	return (
		<Section card labelledBy={`${id}-title`}>
			<h2 className="adm-cardtitle" id={`${id}-title`}>
				QR code
			</h2>
			<div className="adm-stack">
				<div className="adm-qr__code">
					<div className="adm-qr__plate">
						<svg viewBox={`0 0 ${shape.size} ${shape.size}`} aria-hidden="true">
							<path d={shape.path} fill={color} />
						</svg>
						{showLogo ? (
							<img
								ref={logoRef}
								className="adm-qr__logo"
								src={logoSrc}
								alt=""
								onError={() => setFailedLogo(logo)}
							/>
						) : null}
					</div>
					<p className="adm-hint">
						{name}: <span className="adm-url">{wrapped(address)}</span>
					</p>
				</div>
				<div className="adm-actions">
					<label className="adm-field__label" htmlFor={`${id}-color`}>
						Color
					</label>
					{/* carries the well's target (`.adm-wellwrap` in packages/operator/src/styles/adm.css). */}
					<label className="adm-wellwrap">
						<input
							id={`${id}-color`}
							type="color"
							className="adm-swatch adm-swatch--well"
							value={color}
							onChange={(event) => setColor(event.currentTarget.value)}
						/>
					</label>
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
				<div className="adm-actions">
					<Button
						type="button"
						variant="primary"
						mark="arrow-down-to-line"
						aria-label="Download QR code"
						onClick={download}
					>
						Download
					</Button>
				</div>
			</div>
		</Section>
	);
}
