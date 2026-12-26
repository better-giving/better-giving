// the AI assistants the connector connects from, by the id it names each with. imports nothing, so
// the schema, the server and the screens all read it.

/** every assistant this app has a name and a logo for. */
export const ASSISTANTS = ['chatgpt', 'claude', 'gemini'] as const;

export type Assistant = (typeof ASSISTANTS)[number];

export const ASSISTANT_NAMES: Record<Assistant, string> = {
	chatgpt: 'ChatGPT',
	claude: 'Claude',
	gemini: 'Gemini'
};

/** the assistant `raw` names, or null for any value that is not one of {@link ASSISTANTS}. */
export function assistantFrom(raw: string | null): Assistant | null {
	return ASSISTANTS.find((id) => id === raw) ?? null;
}
