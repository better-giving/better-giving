import { render } from '@react-email/render';
import { describe, expect, it } from 'vitest';
import { MEASURE } from '../tokens';
import { Layout, Paragraph } from './layout';

function rendered() {
	return render(
		<Layout title="A subject">
			<Paragraph>The body.</Paragraph>
		</Layout>
	);
}

/** the opening tag of the measure's table: the one element in the shell that states a max-width. */
function frameTable(html: string): string {
	const open = html.lastIndexOf('<table', html.indexOf(`max-width:${MEASURE}px`));
	return html.slice(open, html.indexOf('>', open) + 1);
}

describe('Layout', () => {
	/**
	 * Outlook for Windows ignores `max-width`, so a table sized by the style alone fills its reading
	 * pane. the width attribute is what it honours; every other client caps on the style and still
	 * shrinks to a phone, since `width:100%` in the style outranks the attribute.
	 */
	it('holds the measure as a width attribute and still shrinks on a phone', async () => {
		const table = frameTable(await rendered());
		expect(table).toContain(`width="${MEASURE}"`);
		expect(table).toContain('width:100%');
		expect(table).toContain(`max-width:${MEASURE}px`);
	});
});
