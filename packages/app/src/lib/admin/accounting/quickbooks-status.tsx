import quickbooksMark from '@better-giving/operator/brand/quickbooks.png';
import { Button } from '@better-giving/operator/components/controls/Button';
import { PanelRoute } from '@better-giving/operator/components/shell/PanelRoute';
import { Mark, type MarkName } from '@better-giving/operator/components/status/Mark';
import type { ReactNode } from 'react';
import { href } from 'react-router';
import betterGivingMark from '$lib/admin/connector/better-giving.webp';

/** where every page of the QuickBooks round trip leads back to: QuickBooks in Integrations. */
const QUICKBOOKS_PAGE = href('/admin/integrations/quickbooks');

type QuickbooksStatusProps = {
	readonly mark: MarkName;
	readonly tone?: 'done' | 'muted';
	readonly title: string;
	readonly children?: ReactNode;
};

/**
 * the standalone status page for QuickBooks OAuth start refusals and callback outcomes: the paired
 * QuickBooks and Better Giving tiles over the heading, any short explanation, and a full-document
 * link back to QuickBooks in Integrations.
 */
export function QuickbooksStatus({ mark, tone = 'muted', title, children }: QuickbooksStatusProps) {
	return (
		<PanelRoute>
			<div className="adm-status-page">
				<header className="adm-connect__head">
					<div className="adm-connect__apps" aria-hidden="true">
						<span className="ds-avatar ds-avatar-lg-plus ds-avatar-square ds-avatar-logo">
							<img className="ds-avatar-img adm-connect__inset" src={quickbooksMark} alt="" />
						</span>
						<Mark name={mark} className={tone === 'done' ? 'adm-status-page__done' : undefined} />
						<span className="ds-avatar ds-avatar-lg-plus ds-avatar-square ds-avatar-logo">
							<img className="ds-avatar-img adm-connect__inset" src={betterGivingMark} alt="" />
						</span>
					</div>
					<h1>{title}</h1>
				</header>
				{children}
				<div className="adm-status-page__actions">
					<Button as="a" href={QUICKBOOKS_PAGE}>
						Back to QuickBooks
					</Button>
				</div>
			</div>
		</PanelRoute>
	);
}
