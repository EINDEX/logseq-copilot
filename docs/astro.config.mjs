// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import mdx from '@astrojs/mdx';
import starlightBlog from 'starlight-blog';

// https://astro.build/config
export default defineConfig({
	site: 'https://logseq-copilot.eindex.me',
	redirects: {
		// The extension's options page links to the setup guide at this old path.
		'/doc/setup': '/setup/',
	},
	vite: {
		// Astro turns on Vite's tsconfig paths resolution. Without a fixed tsconfig,
		// files that docs/tsconfig.json does not include (.mdx, .astro) fall through
		// to the repository's tsconfig.json, which needs the root's .wxt/ folder.
		tsconfig: './tsconfig.json',
	},
	integrations: [
		starlight({
			title: 'Logseq Copilot',
			description: 'A browser extension for Chrome, Edge, Firefox and Safari on the Mac that connects to your own Logseq: recall notes while you search and browse, clip pages, and keep highlights.',
			logo: {
				src: './src/assets/logo.png',
			},
			social: [
				{
					icon: 'github',
					label: 'GitHub',
					href: 'https://github.com/eindex/logseq-copilot'
				},
				{
					icon: 'twitter',
					label: 'Twitter',
					href: 'https://x.com/eindex'
				}
			],
			// The Docs and Blog links of the header (and of the menu on narrow
			// screens). starlight-blog's own header link is off: navigation 'none'.
			components: {
				ThemeSelect: './src/components/overrides/ThemeSelect.astro',
				Sidebar: './src/components/overrides/Sidebar.astro',
			},
			editLink: {
				baseUrl: 'https://github.com/eindex/logseq-copilot/edit/main/docs/',
			},
			sidebar: [
				{
					label: 'Getting Started',
					items: [
						{ label: 'Introduction', slug: 'introduction' },
						{ label: 'Installation', slug: 'installation' },
						{ label: 'Setup', slug: 'setup' },
					],
				},
				{
					label: 'Features',
					items: [
						{ label: 'Search Engines', slug: 'features/search-engines' },
						{ label: 'Recall Rules', slug: 'features/recall-rules' },
						{ label: 'Clipping & Templates', slug: 'features/clipping-and-templates' },
						{ label: 'Sidebar', slug: 'features/highlights-sidebar' },
						{ label: 'Highlight Comments', slug: 'features/highlight-comments' },
					],
				},
				{
					label: 'Development',
					items: [
						{ label: 'Testing Architecture', slug: 'development/testing-architecture' },
					],
				},
				{
					label: 'Community',
					items: [
						{ label: 'Sponsor', slug: 'sponsor' },
						{
							label: 'GitHub Discussions',
							link: 'https://github.com/EINDEX/logseq-copilot/discussions'
						},
						{
							label: 'Author',
							link: 'https://eindex.me'
						},
					],
				},
			],
			plugins: [
				starlightBlog({
					title: 'Blog',
					navigation: 'none',
					authors: {
						eindex: { name: 'EINDEX', url: 'https://eindex.me' },
					},
					postCount: 10,
					recentPostCount: 5,
					rss: true,
				}),
			],
			// Code blocks: github dark dimmed, the dark sibling of the light theme; a plain light theme.
			expressiveCode: {
				themes: ['github-dark-dimmed', 'github-light'],
			},
			customCss: [
				'@fontsource-variable/inter/opsz.css',
				'@fontsource-variable/inter/opsz-italic.css',
				'@fontsource-variable/bitter',
				'@fontsource-variable/jetbrains-mono',
				'./src/styles/custom.css',
			],
			head: [
				{
					tag: 'link',
					attrs: { rel: 'icon', href: '/favicon.ico', sizes: '48x48' },
				},
				{
					tag: 'link',
					attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
				},
				{
					tag: 'script',
					attrs: {
						src: 'https://a.eindex.me/api/script.js',
						'data-site-id': '3',
						'data-tracking-errors': 'true',
						'data-session-replay': 'true',
						defer: true,
					},
				},
				{
					tag: 'script',
					attrs: {
						async: true,
						src: 'https://www.googletagmanager.com/gtag/js?id=G-23WMVW5BP4',
					},
				},
				{
					tag: 'script',
					content: `window.dataLayer = window.dataLayer || [];
						function gtag(){dataLayer.push(arguments);}
						gtag('js', new Date());
						gtag('config', 'G-23WMVW5BP4');`,
				},
				{
					tag: 'script',
					attrs: {
						src: '/scripts/external-links.js',
						defer: true,
					},
				},
			],
		}),
		mdx(),
	],
});
