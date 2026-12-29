import { type ReactNode, type Ref, useId } from 'react';
import { Mark, type MarkName } from './glyph';

// the registry's two cards as the supporter's screens draw them (notice-card-css, state-card-css):
// a notice named by its title with its tone's glyph, and the state card, which stands where a list
// is empty or as the one card a whole screen draws.

type Tone = 'info' | 'success' | 'warning' | 'destructive';

const TONE_MARK: Record<Tone, MarkName> = {
	info: 'info',
	success: 'done',
	warning: 'warning',
	destructive: 'alert'
};

export function NoticeCard({
	tone,
	title,
	heading = 'h2',
	alert = false,
	actions,
	className,
	ref,
	children
}: {
	readonly tone: Tone;
	readonly title: string;
	readonly heading?: 'h1' | 'h2';
	/** a card that stands for a refusal the reader just met is said as it lands. */
	readonly alert?: boolean;
	readonly actions?: ReactNode;
	readonly className?: string | undefined;
	/** given, the card can take focus, so a screen can move the reader to an outcome it reports. */
	readonly ref?: Ref<HTMLElement> | undefined;
	readonly children: ReactNode;
}) {
	const titleId = `${useId()}-title`;
	const Heading = heading;
	return (
		<section
			className={`ds-notice-card ds-notice-card-${tone}${className ? ` ${className}` : ''}`}
			aria-labelledby={titleId}
			role={alert ? 'alert' : undefined}
			ref={ref}
			tabIndex={ref === undefined ? undefined : -1}
		>
			<span className="ds-notice-card-icon">
				<Mark name={TONE_MARK[tone]} />
			</span>
			<div className="ds-notice-card-content">
				<div className="ds-notice-card-text">
					<Heading className="ds-notice-card-title" id={titleId}>
						{title}
					</Heading>
					<div className="ds-notice-card-body">{children}</div>
				</div>
				{actions === undefined ? null : <div className="ds-notice-card-actions">{actions}</div>}
			</div>
		</section>
	);
}

export function StateCard({
	title,
	heading = 'h2',
	action,
	children
}: {
	readonly title: string;
	readonly heading?: 'h1' | 'h2' | 'h3';
	readonly action?: ReactNode;
	/** the line under the title, left out where the title and the action already say it. */
	readonly children?: ReactNode;
}) {
	const Heading = heading;
	return (
		<div className="ds-state-card">
			<Heading className="ds-state-card-title">{title}</Heading>
			{children === undefined ? null : <p className="ds-state-card-body">{children}</p>}
			{action === undefined ? null : <div className="ds-state-card-action">{action}</div>}
		</div>
	);
}
