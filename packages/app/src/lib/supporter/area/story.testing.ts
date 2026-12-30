import type { Editor } from '@tiptap/react';
import { act } from 'react';
import { one } from './area.testing';

// happy-dom lacks contenteditable typing. Use the editor's own commands, like rich-text-editor.dom.spec.
export function storyBox(root: HTMLElement) {
	return one<HTMLElement & { editor: Editor }>(root, '[role="textbox"][contenteditable="true"]');
}

export function writeStory(root: HTMLElement, text: string) {
	act(() => {
		storyBox(root).editor.commands.setContent(text);
	});
}
