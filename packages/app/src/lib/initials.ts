/** the first letter of the first and the last word of a name, as the avatar draws them. */
export function initialsOf(name: string): string {
	const words = name.trim().split(/\s+/).filter(Boolean);
	const ends = words.length > 1 ? [words[0], words[words.length - 1]] : words;
	// by code point, since an index cuts an emoji in half.
	return ends
		.map((word = '') => [...word][0])
		.join('')
		.toUpperCase();
}
