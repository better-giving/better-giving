import { Mark } from '@better-giving/operator/components/status/Mark';
import type { Assistant } from '$lib/connector/assistants';
import chatgptMark from './chatgpt.svg';
import claudeMark from './claude.svg';
import geminiMark from './gemini.svg';

const LOGOS: Record<Assistant, string> = {
	chatgpt: chatgptMark,
	claude: claudeMark,
	gemini: geminiMark
};

/** an assistant's logo at the size of the text it stands beside, or the general icon for `null`. */
export function AssistantLogo({ app }: { readonly app: Assistant | null }) {
	if (app === null) return <Mark name="bot" className="adm-assistant__general" />;
	return (
		<img
			className={
				app === 'chatgpt'
					? 'adm-assistant__logo adm-assistant__logo--chatgpt'
					: 'adm-assistant__logo'
			}
			src={LOGOS[app]}
			alt=""
		/>
	);
}

/** an assistant's logo and name on one line, the logo staying by the first line of a name that wraps. */
export function AssistantName({
	app,
	name
}: {
	readonly app: Assistant | null;
	readonly name: string;
}) {
	return (
		<span className="adm-assistant">
			<AssistantLogo app={app} />
			{name}
		</span>
	);
}
