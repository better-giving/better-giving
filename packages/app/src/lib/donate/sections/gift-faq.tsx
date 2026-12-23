import type { GiftFaq, GiftRun } from '../gift-terms';
import type { RichTextDocument } from '../../rich-text/document';
import { Faq } from './faq';

// "How your gift works": the questions a page answers about a gift made through the fiscal sponsor
// its form names, worded by `giftFaq` in ../gift-terms.ts. drawn as the page's own questions are
// (./faq.tsx), each answer one paragraph, its link drawn as a rich-text link is: in a tab of its
// own (../../rich-text/render.tsx). never folded, in any layout: the answers are the only place on
// the page that says who decides on the grant, so all four are stated.
//
// in the letter and the feature the group is a section of the layout, after the page's own
// questions where it has any (../page-view.tsx). in the card, the Donation page and under the
// profile head, and on the plain, program and fundraiser pages, it stands in a section of its own
// under what comes before it.

export function HowYourGiftWorks({ faq }: { readonly faq: GiftFaq }) {
	return (
		<Faq
			heading={faq.heading}
			items={faq.items.map(({ question, answer }) => ({ question, answer: paragraph(answer) }))}
			domId="page-gift"
			folded={false}
		/>
	);
}

function paragraph(runs: readonly GiftRun[]): RichTextDocument {
	return {
		type: 'doc',
		content: [
			{
				type: 'paragraph',
				content: runs.map((run) =>
					typeof run === 'string'
						? { type: 'text', text: run }
						: { type: 'text', text: run.text, marks: [{ type: 'link', attrs: { href: run.href } }] }
				)
			}
		]
	};
}
