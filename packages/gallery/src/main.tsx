import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';

/*
 * the component gallery: a dev-only page whose whole job is rendering @better-giving/operator's
 * components and their states so a builder can save a file and see it. it is never deployed and
 * never built — ./package.json declares no `build` script, and the root package.json's `build` and
 * `deploy` scripts filter to @better-giving/app alone.
 *
 * registration is the file existing. `import.meta.glob` below reads every module under
 * src/previews/*.tsx, eagerly, and renders its default export under the filename as the label.
 * there is no list of previews kept anywhere else — a config list is a second place to update, and
 * it is the half that gets forgotten: a component ships and is missing from the one surface a
 * builder opens to find out what exists. under the glob, adding a preview is one file and removing
 * one is a delete.
 *
 * the page wears two classes and defines no css: this package has none of its own (./app.css says
 * so), so both are what every operator screen already stands in. `ds-shell-main` is the registry
 * shell's page (packages/operator/src/registry/styles/app-shell-css.css), which sizes a page state
 * to its content rather than to the viewport. its gutter is not drawn here: the shell's spacing
 * step is declared on `.ds-shell` alone, so outside one the padding computes to nothing, and the
 * gutter is written beside it from the operator's spacing tokens, the registry shell's own narrow
 * gutter (six and five of its quarter-rem steps). the gutter is load-bearing rather than
 * decoration — with none a full-width specimen sits flush against the viewport edge, which is a
 * width no screen puts it at and a state the specimen is then wrong about. `.adm-section`
 * (packages/operator/src/styles/adm.css) on each preview is the space between one component's
 * specimens and the next's, without which a page of dozens runs together and a reader cannot tell
 * whose state they are looking at.
 */

const previews = import.meta.glob<{ default: () => ReactNode }>('./previews/*.tsx', {
	eager: true
});

function App() {
	const entries = Object.entries(previews).sort(([a], [b]) => a.localeCompare(b));
	return (
		// no `main` here: the `Shell` and `PanelRoute` previews each draw their own.
		<div className="ds-shell-main" style={{ padding: 'var(--admin-space-8) var(--admin-space-7)' }}>
			<h1>component gallery</h1>
			{entries.map(([path, mod]) => {
				const label = path.replace('./previews/', '').replace(/\.tsx$/, '');
				const Preview = mod.default;
				return (
					<section className="adm-section" key={path}>
						<h2>{label}</h2>
						<Preview />
					</section>
				);
			})}
		</div>
	);
}

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root element');
createRoot(root).render(<App />);
