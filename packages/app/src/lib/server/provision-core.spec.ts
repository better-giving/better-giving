import { describe, expect, it } from 'vitest';
import { STARTER_GIVING, websiteOrigins } from './provision-core';

describe('STARTER_GIVING', () => {
	it('holds the starter form amounts and bounds in major units', () => {
		expect(STARTER_GIVING).toEqual({
			suggested_amounts: ['25', '50', '100', '250'],
			min_minor: '1',
			max_minor: '10000'
		});
	});
});

describe('websiteOrigins()', () => {
	const PROBLEM = { problem: 'must be an https address, like https://give.example.org' };

	it.each([
		['empty', ''],
		['whitespace', '   '],
		['malformed URL', 'not-a-url'],
		['missing scheme', 'give.example.org'],
		['http origin', 'http://give.example.org'],
		['ftp origin', 'ftp://give.example.org']
	])('refuses %s', (_label, input) => {
		expect(websiteOrigins(input)).toEqual(PROBLEM);
	});

	it.each([
		[
			'named host adds www sibling',
			'https://give.example.org',
			['https://give.example.org', 'https://www.give.example.org']
		],
		[
			'named host with port preserves port on www sibling',
			'https://give.example.org:8443',
			['https://give.example.org:8443', 'https://www.give.example.org:8443']
		],
		[
			'trims spaces, strips path/query/userinfo, and lowercases host',
			'  https://nadia:secret@Give.Example.ORG:8443/donate?ref=mail#top  ',
			['https://give.example.org:8443', 'https://www.give.example.org:8443']
		],
		[
			'www host with port skips duplicate www sibling',
			'https://www.example.org:8443',
			['https://www.example.org:8443']
		],
		['single-label host skips www sibling', 'https://localhost', ['https://localhost']],
		[
			'numeric label that is not a 4-octet IPv4 still gets www sibling',
			'https://1.2.example',
			['https://1.2.example', 'https://www.1.2.example']
		]
	])('%s', (_label, input, origins) => {
		expect(websiteOrigins(input)).toEqual({ origins });
	});

	it.each([
		['IPv4 with port', 'https://203.0.113.5:8443', ['https://203.0.113.5:8443']],
		['IPv4 lower bound', 'https://0.0.0.0', ['https://0.0.0.0']],
		['IPv4 upper bound', 'https://255.255.255.255', ['https://255.255.255.255']],
		['IPv6 with port', 'https://[2001:db8::1]:8443', ['https://[2001:db8::1]:8443']]
	])('treats %s as an IP hostname and omits www sibling', (_label, input, origins) => {
		expect(websiteOrigins(input)).toEqual({ origins });
	});
});
