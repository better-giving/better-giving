import { Banner } from '@better-giving/operator/components/status/Banner';
import type { ReactNode } from 'react';
import { href, Link } from 'react-router';
import { type FormReadinessJob, type FormReadinessLine, takesNoGifts } from '$lib/forms/readiness';

// what stands between this deployment and a donor giving, on the donation form's page. it holds no
// state and reaches no server: everything it renders arrives as a prop.
//
// it is mounted directly under the screen's heading and never above it, where a reader jumping to
// the page's heading would land past it.
//
// the forms list does not carry it: a row there says Not taking gifts, and its form's page says why.
//
// **every blocker is one band.** the blockers are one question — can a donor give through this
// form — so they are one list under one title. a missing notice value blocks. where the processor
// line blocks too, no form is served (`servedProcessors` in `$lib/server/payments/factory.ts`
// requires the notice value as well as the charge keys) and a gift is not charged. the processor
// sentence names the deployment with no charge keys. those keys are set when the notices line
// blocks, so that sentence is not drawn beside it.
//
// **a notices line that blocks alone gets its own band.** another processor works, so forms take
// gifts without the one still missing its notices, and the band says that.
//
// a resolved line is not drawn. `$lib/server/forms/readiness.ts` keeps it in the list beside an
// unresolved one, and answers `null` once every line is resolved, so this renders nothing when there
// is nothing to say and a caller states no condition of its own around it.

// the list of processors: each one's page shows how it and its notices are set up.
const PAYMENTS = href('/admin/payments');

/** where a processor's notices are set up, or who to ask. */
function noticesFix(deployer: boolean): ReactNode {
	return deployer ? (
		<>
			<Link to={PAYMENTS}>Payments</Link> shows how.
		</>
	) : (
		'Ask whoever set up this site to add them.'
	);
}

/**
 * each job's sentence, worded for who is reading.
 *
 * the person who deployed the site can open the page each one is settled from, so theirs links
 * there; a member can open neither, so theirs names who to ask and links nowhere — a link to a
 * screen that refuses them is a press with one answer. a processor's keys and its notices secret
 * are environment variables (AGENTS.md → Boundaries), so its page under Payments shows the
 * steps rather than holding a box.
 */
const SENTENCES: Record<FormReadinessJob, (deployer: boolean) => ReactNode> = {
	organisation: (deployer) =>
		deployer ? (
			<>
				Receipts need the organization’s EIN and registered name. Add them in{' '}
				<Link to={href('/admin/settings/organisation')}>Organization</Link>.
			</>
		) : (
			'Receipts need the organization’s EIN and registered name, which only the person who ' +
			'deployed this site can add. Ask them to add it in Organization.'
		),
	processor: (deployer) =>
		deployer ? (
			<>
				No payment processor is set up. <Link to={PAYMENTS}>Payments</Link> shows how.
			</>
		) : (
			'No payment processor is set up. Ask whoever set up this site to add one.'
		),
	notices: (deployer) => (
		<>Payment notices aren’t set up, so a gift couldn’t be marked paid. {noticesFix(deployer)}</>
	)
};

type FormsReadinessProps = {
	/**
	 * the lines as `formsReadiness` in `$lib/server/forms/readiness.ts` wrote them.
	 *
	 * the vocabulary is `$lib/forms/readiness.ts`, which both a component and that module may
	 * import; the module itself lives under `$lib/server/**` and a component may not reach it.
	 */
	readonly lines: readonly FormReadinessLine[] | null;
	/** whether the viewer deployed the site, which is who each sentence is worded for. */
	readonly deployer: boolean;
};

export function FormsReadiness({ lines, deployer }: FormsReadinessProps) {
	if (!lines) return null;

	const blockers = lines.filter((line) => line.severity === 'blocker');
	const drawn = blockers.some((line) => line.job === 'notices')
		? blockers.filter((line) => line.job !== 'processor')
		: blockers;
	if (drawn.length === 0) return null;

	if (!takesNoGifts(lines)) {
		return (
			<Banner tone="attention" word="One payment processor isn’t ready">
				Its payment notices aren’t set up, so forms leave it out. {noticesFix(deployer)}
			</Banner>
		);
	}

	// a blocker other than the processor stands here, so the notices line must not speak for the
	// processor that works.
	const oneWorks = !blockers.some((line) => line.job === 'processor');

	return (
		<Banner
			tone="blocker"
			word="This form can’t take gifts yet"
			body={
				<ul className="adm-banner__list">
					{drawn.map((line) => (
						<li key={line.job}>
							{line.job === 'notices' && oneWorks ? (
								<>
									One payment processor’s notices aren’t set up, so forms leave it out.{' '}
									{noticesFix(deployer)}
								</>
							) : (
								SENTENCES[line.job](deployer)
							)}
						</li>
					))}
				</ul>
			}
		/>
	);
}
