import { expect, it } from 'vitest';
import { formSites } from './sites';

const OWN = 'https://give.example.org';

it('puts a form that lists nothing on the deployment’s own address', () => {
	expect(formSites(OWN, [])).toEqual([OWN]);
});

it('leads with the deployment’s own address, then the row’s sites in their own order', () => {
	expect(formSites(OWN, ['https://b.example', 'https://a.example'])).toEqual([
		OWN,
		'https://b.example',
		'https://a.example'
	]);
});

it('keeps a listed site on the same host at another port', () => {
	// a browser reads another port as another origin.
	expect(formSites(OWN, [`${OWN}:8443`])).toEqual([OWN, `${OWN}:8443`]);
});

it('names the deployment’s own address once when a row holds it too', () => {
	expect(formSites(OWN, ['https://a.example', OWN])).toEqual([OWN, 'https://a.example']);
});
