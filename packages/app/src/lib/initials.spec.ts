import { expect, it } from 'vitest';
import { initialsOf } from './initials';

it.each([
	['Maya Reyes', 'MR'],
	['Ana de la Cruz', 'AC'],
	['Cher', 'C'],
	['🏃 Run for the shelter', '🏃S'],
	['  ', '']
])('draws %s as %s', (name, initials) => {
	expect(initialsOf(name)).toBe(initials);
});
