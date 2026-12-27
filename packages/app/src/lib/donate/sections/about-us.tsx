import { Fragment, useId } from 'react';
import { paragraphsOf, type ProfileWords } from '../../page/profile-shape';

// the organisation's mission and vision, as plain text from the Donation page's document. a
// campaign's feature and the Donation page's own layout close on them (`AboutUs`), the first of the
// two at heading size with the other beneath it; under the Donation page's profile head they are
// short words under the name (`ShortWords`) or a story under its own heading (`ProfileStory`), as
// $lib/page/profile-shape.ts counts them.
//
// a blank line starts a new paragraph and a single line break stays a break inside one, which is
// how the words were typed; nothing in them is read as markup.

export function AboutUs({
	mission,
	vision
}: {
	/** each is null where the organisation has written none; with neither, nothing is drawn. */
	readonly mission: string | null;
	readonly vision: string | null;
}) {
	if (mission === null && vision === null) return null;
	const [statement, beneath] = mission === null ? [vision, null] : [mission, vision];
	return (
		<div className="page-about">
			<h2 className="page-label ds-eyebrow">About us</h2>
			{statement === null ? null : (
				<div className="page-about-statement">
					<Paragraphs text={statement} />
				</div>
			)}
			{beneath === null ? null : (
				<div className="page-about-beneath">
					<Paragraphs text={beneath} />
				</div>
			)}
		</div>
	);
}

/** the short words under the name, with no heading. */
export function ShortWords({
	lead,
	beneath
}: Omit<Extract<ProfileWords, { kind: 'short' }>, 'kind'>) {
	return (
		<div className="page-profile-words" data-area="words">
			<div className="page-profile-lead">
				<Paragraphs text={lead} />
			</div>
			{beneath === null ? null : (
				<div className="page-profile-beneath">
					<Paragraphs text={beneath} />
				</div>
			)}
		</div>
	);
}

/** a longer story under "About us", and the paragraphs that run on under both columns. */
export function ProfileStory({
	beside,
	rest
}: Omit<Extract<ProfileWords, { kind: 'story' }>, 'kind'>) {
	const headingId = useId();
	return (
		<>
			<section className="page-profile-story" aria-labelledby={headingId} data-area="about">
				<h2 className="page-profile-heading" id={headingId}>
					About us
				</h2>
				<Paragraphs text={beside} />
			</section>
			{rest === null ? null : (
				<div className="page-profile-story" data-area="about-rest">
					<Paragraphs text={rest} />
				</div>
			)}
		</>
	);
}

/** plain text as paragraphs, split as this file's header states; nothing in it is read as markup. */
export function Paragraphs({ text }: { readonly text: string }) {
	return paragraphsOf(text).map((paragraph, at) => (
		<p key={`${at}-${paragraph}`}>
			{paragraph.split('\n').map((line, index) => (
				<Fragment key={`${index}-${line}`}>
					{index === 0 ? null : <br />}
					{line}
				</Fragment>
			))}
		</p>
	));
}
