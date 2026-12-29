import { useState } from 'react';

/**
 * how many answers have refused the photo a start posted, for its field's `key`: each puts the box
 * back to empty, under its refusal, since the cut it holds is the one refused and posted again it
 * would be refused again. an answer about anything else leaves the cut where it is.
 */
export function usePhotoRefusals(refused: boolean, answer: unknown): number {
	const [refusals, setRefusals] = useState({ answer, count: 0 });
	if (refused && refusals.answer !== answer) {
		setRefusals({ answer, count: refusals.count + 1 });
	}
	return refusals.count;
}
