// the logo of two payment methods' official marks, drawn in the Continue's method stack
// (`methodMarks` in ./views.ts), each in a 30px disc like every other method. generated from the
// published assets: each path's data and fill are verbatim (whitespace in a path's data collapsed to
// single spaces), and the `viewBox` is the box the logo's own path data spans, so nothing is
// recoloured, stretched or clipped. the lockup's frame, base and "Pay" wordmark are not drawn: that
// crop is not a use the brands' rules cover, and THIRD_PARTY_NOTICES.md says so.

/** one node of a mark's svg tree: a `path` or a `g`, with its attributes as published. */
export type MarkNode = {
	readonly tag: 'path' | 'g';
	readonly attrs: Readonly<Record<string, string>>;
	readonly children?: readonly MarkNode[];
};

export type OfficialMark = {
	/** the asset the nodes were copied from. */
	readonly source: string;
	/** the box the logo's path data spans. */
	readonly viewBox: string;
	readonly nodes: readonly MarkNode[];
};

export const OFFICIAL_MARKS = {
	// the Apple logo of Apple's Apple Pay mark: the leaf and the apple, in black, under the lockup's
	// own translate(22, 29), which the viewBox is computed after.
	// source: https://developer.apple.com/assets/elements/icons/apple-pay/apple-pay.svg
	apple_pay: {
		source: 'https://developer.apple.com/assets/elements/icons/apple-pay/apple-pay.svg',
		viewBox: '22.43 29.05 33.44 41.1',
		nodes: [
			{
				tag: 'g',
				attrs: { transform: 'translate(22.000000, 29.000000)', fill: '#000000' },
				children: [
					{
						tag: 'g',
						attrs: {},
						children: [
							{
								tag: 'path',
								attrs: {
									d: 'M23.1862,6.64053 C24.60344,4.86787 25.56517,2.48771 25.31152,0.05547 C23.23688,0.15863 20.70518,1.42418 19.23945,3.19823 C17.92338,4.71743 16.75855,7.19725 17.06222,9.52753 C19.39111,9.72954 21.71785,8.36345 23.1862,6.64053'
								}
							},
							{
								tag: 'path',
								attrs: {
									d: 'M25.28506,9.98252 C21.90295,9.78106 19.02733,11.90203 17.4122,11.90203 C15.79618,11.90203 13.32289,10.08404 10.64782,10.13304 C7.16605,10.18418 3.93537,12.1528 2.16852,15.28383 C-1.46559,21.54743 1.20948,30.83854 4.74346,35.93989 C6.45964,38.46369 8.52793,41.24258 11.25322,41.14276 C13.82816,41.04172 14.83743,39.47544 17.96738,39.47544 C21.09503,39.47544 22.00417,41.14276 24.7299,41.09225 C27.55655,41.04171 29.32371,38.56719 31.03987,36.04093 C33.00865,33.16393 33.8146,30.38595 33.86529,30.23345 C33.81459,30.18294 28.41471,28.11141 28.36464,21.89987 C28.31366,16.69886 32.60415,14.22497 32.80608,14.07155 C30.3832,10.4881 26.5975,10.08404 25.28506,9.98252'
								}
							}
						]
					}
				]
			}
		]
	},
	// the four-colour G of Google's Google Pay acceptance mark, in its own fills.
	// source: https://developers.google.com/static/pay/api/download-assets/Google-Pay-Acceptance.zip
	// file: Google Pay Mark/google-pay-mark_800.svg
	google_pay: {
		source:
			'https://developers.google.com/static/pay/api/download-assets/Google-Pay-Acceptance.zip',
		viewBox: '285.2 284.4 167.73 171.29',
		nodes: [
			{
				tag: 'path',
				attrs: {
					d: 'M452.93,372c0-6.26-0.56-12.25-1.6-18.01h-80.48v33L417.2,387 c-1.88,10.98-7.93,20.34-17.2,26.58v21.41h27.59C443.7,420.08,452.93,398.04,452.93,372z',
					fill: '#4285F4'
				}
			},
			{
				tag: 'path',
				attrs: {
					d: 'M400.01,413.58c-7.68,5.18-17.57,8.21-29.14,8.21c-22.35,0-41.31-15.06-48.1-35.36 h-28.46v22.08c14.1,27.98,43.08,47.18,76.56,47.18c23.14,0,42.58-7.61,56.73-20.71L400.01,413.58z',
					fill: '#34A853'
				}
			},
			{
				tag: 'path',
				attrs: {
					d: 'M320.09,370.05c0-5.7,0.95-11.21,2.68-16.39v-22.08h-28.46 c-5.83,11.57-9.11,24.63-9.11,38.47s3.29,26.9,9.11,38.47l28.46-22.08C321.04,381.26,320.09,375.75,320.09,370.05z',
					fill: '#FABB05'
				}
			},
			{
				tag: 'path',
				attrs: {
					d: 'M370.87,318.3c12.63,0,23.94,4.35,32.87,12.85l24.45-24.43 c-14.85-13.83-34.21-22.32-57.32-22.32c-33.47,0-62.46,19.2-76.56,47.18l28.46,22.08C329.56,333.36,348.52,318.3,370.87,318.3z',
					fill: '#E94235'
				}
			}
		]
	}
} as const satisfies Record<string, OfficialMark>;

export type OfficialMarkName = keyof typeof OFFICIAL_MARKS;
