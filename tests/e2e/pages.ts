/**
 * Fixture pages served through `context.route`, so no test ever reaches the
 * real Google, Bing, DuckDuckGo, Brave Search or example.com. The content
 * script injects into them exactly like into the real sites.
 *
 * The search result pages copy the parts of the real layouts the sidebar
 * depends on: the mount point of the built-in engine config (Google `#rhs`,
 * Bing `#b_context`, DuckDuckGo `.js-react-sidebar`, Brave `#mixed-side`),
 * the column widths, the
 * page fonts and colors. Dark mode follows `html.dark`, which is what the
 * screenshot spec toggles (together with the body background that Google's
 * theme detection reads). The numbers are approximations of the real pages
 * (measured on desktop at 1440px), not copies.
 */
import type { BrowserContext } from '@playwright/test';
import zlib from 'node:zlib';

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Organic results shared by the engine fixtures. */
const organicResults = (q: string) => [
  {
    site: 'Logseq',
    url: 'https://docs.logseq.com',
    path: 'https://docs.logseq.com › #/page/search',
    title: `Search in Logseq: how to find ${q} in your graph`,
    snippet: `Logseq search covers pages and blocks of the current graph. Results for ${q} are ranked by relevance; full-text matches of long pages are cut to a snippet.`,
  },
  {
    site: 'GitHub',
    url: 'https://github.com/logseq/logseq',
    path: 'https://github.com › logseq › logseq',
    title: 'logseq/logseq: A privacy-first, open-source platform for knowledge management',
    snippet: 'A privacy-first, open-source platform for knowledge management and collaboration. Download link: http://github.com/logseq/logseq/releases.',
  },
  {
    site: 'Wikipedia',
    url: 'https://en.wikipedia.org/wiki/Zettelkasten',
    path: 'https://en.wikipedia.org › wiki › Zettelkasten',
    title: 'Zettelkasten - Wikipedia',
    snippet: 'A Zettelkasten consists of many individual notes with ideas and other short pieces of information that are taken down as they occur or are acquired.',
  },
  {
    site: 'Forum',
    url: 'https://discuss.logseq.com',
    path: 'https://discuss.logseq.com › t › 1234',
    title: `Tips for organizing ${q} notes`,
    snippet: 'Use page references and tags for the things you want to find again, and keep one idea per block so search results stay readable.',
  },
  {
    site: 'Blog',
    url: 'https://example.org',
    path: 'https://example.org › blog › second-brain',
    title: 'Building a second brain with outliners',
    snippet: 'Capture what resonates, organize by project, distill to the essence and express it in your own words.',
  },
];

/**
 * A page that renders `selector` again after load, as new nodes from its
 * own markup and without what a content script put in it, like Brave
 * Search (Svelte throws away the server-rendered `#main` when hydration
 * fails). The Bing page renders only its right rail `#b_context` again.
 *
 * It happens about a second after load, and not before the search card is
 * in the element, so a test always gets a card the page took out.
 * `window.__rerendered` says when it happened: `hadCard` (the card was in
 * the element) and `card` (its host element).
 */
const rerenderScript = (selector: string) => `<script>
  (() => {
    const SELECTOR = ${JSON.stringify(selector)};
    const HOST = 'logseq-copilot-search-engine';
    const markup = document.querySelector(SELECTOR).outerHTML;
    const rerender = () => {
      const old = document.querySelector(SELECTOR);
      const card = old.querySelector(HOST);
      const fresh = document.createElement('template');
      fresh.innerHTML = markup;
      old.replaceWith(fresh.content);
      window.__rerendered = { hadCard: !!card, card };
    };
    window.addEventListener('load', () => setTimeout(() => {
      if (document.querySelector(SELECTOR + ' ' + HOST)) return rerender();
      const observer = new MutationObserver(() => {
        if (!document.querySelector(SELECTOR + ' ' + HOST)) return;
        observer.disconnect();
        rerender();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }, 1000));
  })();
</script>`;

export type GoogleRightColumn = 'empty' | 'panel' | 'none' | 'wide';

/**
 * Google result page. The built-in Google engine matches the `.google.com`
 * host, reads `?q` and mounts the sidebar first into `#rhs`; without `#rhs`
 * (most queries, no knowledge panel) it makes its own column next to
 * `#center_col` (src/entrypoints/content/searchingEngines).
 *
 * The layout is the real one (2026-12): `#rcnt` is a grid of 20 columns
 * between the page margins, which follow the width of the page. `#center_col`
 * sits in a `display: contents` wrapper and `#rhs` next to that wrapper.
 * With `#rhs` the results span 12 columns; without it they span all of them
 * and only `max-width` keeps them narrow, so what follows them falls into the
 * margin column. `#main` and `body` clip what is out of the window, without a
 * scrollbar. Below 800px `#rhs` is hidden.
 *
 * `rhs`: `empty` (default) an empty `#rhs`, `panel` a knowledge panel in it,
 * `none` no right column at all, `wide` neither, with the wider results column
 * of shopping queries (876px). Without a right column the first result has
 * sitelinks. A white body keeps theme-detection on "light" until a test
 * switches it.
 */
export function googleResultsHtml(query: string, rhs: GoogleRightColumn = 'empty') {
  const q = escapeHtml(query);
  const hasRhs = rhs === 'empty' || rhs === 'panel';
  const sitelinks = `<div class="sitelinks">${[
    ['Getting started', 'Install the app and open your first graph.'],
    ['Queries', 'Find blocks by tag, page or property.'],
    ['Plugins', 'Add themes and commands from the marketplace.'],
  ]
    .map(([title, text]) => `<div><a href="https://docs.logseq.com">${title}</a><div class="snippet">${text}</div></div>`)
    .join('')}</div>`;
  const results = organicResults(q)
    .map(
      (r, i) => `<div class="g">
        <div class="site"><span class="favicon">${r.site[0]}</span>
          <div><div class="site-name">${r.site}</div><cite>${r.path}</cite></div></div>
        <h3><a href="${r.url}">${r.title}</a></h3>
        <div class="snippet">${r.snippet}</div>
        ${i === 0 && !hasRhs ? sitelinks : ''}
      </div>`,
    )
    .join('\n');
  const panel = `<div class="kp">
      <div class="kp-title">Logseq</div>
      <div class="kp-sub">Software</div>
      <div class="kp-text">Logseq is a privacy-first, open-source knowledge base that works on top of local plain-text Markdown and Org-mode files.</div>
      <div class="kp-row"><b>Developer:</b> Logseq team</div>
      <div class="kp-row"><b>License:</b> AGPL-3.0</div>
    </div>`;
  const rightColumn = hasRhs ? `<div id="rhs">${rhs === 'panel' ? panel : ''}</div>` : '';
  // Google's own class names for the two layouts.
  const rcntClass = hasRhs ? 'tXI1nd' : rhs === 'wide' ? 'KpqFHb' : '';
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${q} - Google Search</title>
<style>
  html, body { margin: 0; }
  body, #main { overflow-x: clip; }
  body { background: #ffffff; color: #202124; font-family: Arial, sans-serif; font-size: 14px; line-height: 1.58;
    --results-left: calc(max(64px, (100vw - 1140px) / 2) + 20px); }
  a { text-decoration: none; }
  #searchform { display: flex; align-items: center; height: 72px; padding: 14px 0 0 max(0px, var(--results-left) - 148px); box-sizing: border-box; }
  .logo { width: 116px; margin-right: 32px; font: 500 28px/1 Arial, sans-serif; letter-spacing: -1px; color: #4285f4; }
  .sbox { box-sizing: border-box; width: 692px; height: 46px; padding: 0 20px; display: flex; align-items: center;
    border: 1px solid #dfe1e5; border-radius: 24px; box-shadow: 0 1px 6px rgba(32,33,36,.18); font-size: 16px; }
  .sbox input { flex: 1; border: 0; outline: 0; background: transparent; color: inherit; font: inherit; }
  #top_nav { display: flex; gap: 24px; height: 46px; align-items: center; padding-left: var(--results-left); border-bottom: 1px solid #ebebeb; color: #5f6368; font-size: 14px; }
  #top_nav .on { color: #1a73e8; box-shadow: inset 0 -3px #1a73e8; height: 100%; display: flex; align-items: center; }
  #cnt { container-type: inline-size; }
  #rcnt { display: grid; column-gap: 20px; padding: 20px 0 40px;
    grid-template-columns: minmax(64px, 1fr) repeat(12, 36px) minmax(0, 1fr); }
  #center_col { grid-column: 2 / -2; max-width: 652.02px; }
  #rcnt.KpqFHb #center_col { max-width: 876.02px; }
  #rcnt.tXI1nd #center_col { grid-column: 2 / span 12; }
  #rhs { display: none; grid-column: span 7 / -2; }
  @container (min-width: 800px) {
    #rcnt { grid-template-columns: minmax(64px, 1fr) repeat(12, minmax(12.6667px, 36px)) repeat(8, 20px) minmax(0, 1fr); }
    #rhs { display: block; }
  }
  @container (min-width: 1076px) {
    #rcnt { grid-template-columns: minmax(64px, 1fr) repeat(12, 36px) repeat(8, minmax(20px, 36px)) minmax(0, 1fr); }
  }
  @container (min-width: 1224px) {
    #rcnt { grid-template-columns: minmax(84px, 1fr) repeat(20, 36px) minmax(0, 1fr); }
  }
  .stats { color: #70757a; margin-bottom: 18px; }
  .g { margin-bottom: 30px; }
  .site { display: flex; align-items: center; gap: 12px; margin-bottom: 4px; }
  .favicon { width: 26px; height: 26px; border-radius: 50%; background: #f1f3f4; border: 1px solid #ecedef; display: flex; align-items: center; justify-content: center; font-size: 12px; color: #5f6368; }
  .site-name { font-size: 14px; line-height: 20px; color: #202124; }
  cite { display: block; font-style: normal; font-size: 12px; line-height: 18px; color: #4d5156; }
  .g h3 { margin: 6px 0 3px; font-size: 20px; line-height: 26px; font-weight: 400; }
  .g h3 a { color: #1a0dab; }
  .snippet { color: #4d5156; font-size: 14px; line-height: 22px; }
  .sitelinks { margin: 12px 0 0 16px; }
  .sitelinks > div { padding: 10px 0; border-top: 1px solid #ebebeb; }
  .sitelinks a { color: #1a0dab; font-size: 18px; }
  .kp { border: 1px solid #dadce0; border-radius: 8px; padding: 16px; }
  .kp-title { font-size: 28px; line-height: 36px; }
  .kp-sub { color: #70757a; margin-bottom: 12px; }
  .kp-text { color: #4d5156; margin-bottom: 10px; }
  html.dark .sbox { border-color: #5f6368; background: #303134; box-shadow: none; }
  html.dark #top_nav { border-color: #3c4043; color: #9aa0a6; }
  html.dark #top_nav .on { color: #8ab4f8; box-shadow: inset 0 -3px #8ab4f8; }
  html.dark .stats { color: #9aa0a6; }
  html.dark .favicon { background: #303134; border-color: #3c4043; color: #bdc1c6; }
  html.dark .site-name { color: #dadce0; }
  html.dark cite, html.dark .snippet, html.dark .kp-text { color: #bdc1c6; }
  html.dark .g h3 a, html.dark .sitelinks a { color: #99c3ff; }
  html.dark .sitelinks > div { border-color: #3c4043; }
  html.dark .kp { border-color: #3c4043; }
</style></head>
<body>
  <div id="searchform"><div class="logo">Google</div>
    <form role="search" class="sbox"><input name="q" value="${q}"></form></div>
  <div id="top_nav"><span class="on">All</span><span>Images</span><span>Videos</span><span>News</span><span>Maps</span><span>More</span></div>
  <div id="main"><div id="cnt"><div id="rcnt" class="${rcntClass}">
    <div style="display: contents">
      <div id="center_col"><div id="res"><div id="search"><div id="rso">
        <div class="stats">About 1,230,000 results (0.31 seconds)</div>
        ${results}
      </div></div></div></div>
    </div>
    ${rightColumn}
  </div></div></div>
</body>
</html>`;
}

/**
 * Bing as GitHub's runners get it (the layout with the "AI MODE" tab): it
 * removes elements added to the page whose class names it does not use, a
 * few ms after they are added, in the right rail and next to it. Elements
 * without a class stay.
 */
const dropUnknownClassesScript = `<script>
  (() => {
    const known = new Set([...document.querySelectorAll('[class]')].flatMap((e) => [...e.classList]));
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof Element && [...node.classList].some((c) => !known.has(c))) node.remove();
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  })();
</script>`;

/**
 * Bing result page: the built-in Bing engine mounts an `li` first into the
 * right rail `#b_context`, whose modules are white cards on Bing.
 * `rerender`: the page renders `#b_context` again after load
 * (rerenderScript). `strict`: the page removes added elements with class
 * names it does not use (dropUnknownClassesScript).
 */
export function bingResultsHtml(query: string, { rerender = false, strict = false } = {}) {
  const q = escapeHtml(query);
  const results = organicResults(q)
    .map(
      (r) => `<li class="b_algo">
        <div class="b_attribution"><span class="favicon">${r.site[0]}</span><div><div class="site-name">${r.site}</div><cite>${r.url}</cite></div></div>
        <h2><a href="${r.url}">${r.title}</a></h2>
        <p>${r.snippet}</p>
      </li>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${q} - Search</title>
<style>
  html, body { margin: 0; }
  body { background: #ffffff; color: #111111; font-family: "Segoe UI", "Segoe UI Web (West European)", -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", Arial, sans-serif; font-size: 14px; line-height: 22px; }
  a { text-decoration: none; }
  #b_header { display: flex; align-items: center; gap: 28px; height: 64px; padding: 12px 0 0 24px; box-sizing: border-box; }
  .logo { width: 108px; font: 600 24px/1 "Segoe UI", Arial, sans-serif; color: #174ae4; }
  .sbox { box-sizing: border-box; width: 608px; height: 44px; padding: 0 18px; display: flex; align-items: center;
    border-radius: 24px; box-shadow: 0 0 0 1px rgba(0,0,0,.1), 0 2px 4px 1px rgba(0,0,0,.18); font-size: 16px; }
  .sbox input { flex: 1; border: 0; outline: 0; background: transparent; color: inherit; font: inherit; }
  #b_scopes { display: flex; gap: 24px; height: 40px; align-items: center; padding-left: 160px; border-bottom: 1px solid #ececec; color: #444; font-size: 13px; text-transform: uppercase; }
  #b_scopes .on { color: #111; box-shadow: inset 0 -3px #174ae4; height: 100%; display: flex; align-items: center; }
  #b_content { display: flex; align-items: flex-start; padding: 16px 0 40px 160px; }
  #b_results { list-style: none; margin: 0; padding: 0; width: 608px; flex: 0 0 auto; }
  #b_context { list-style: none; margin: 0 0 0 40px; padding: 0; width: 432px; flex: 0 0 auto; }
  #b_context > li.b_ans { background: #ffffff; border-radius: 6px; padding: 16px 20px; margin-bottom: 16px;
    box-shadow: 0 0 0 1px rgba(0,0,0,.05), 0 2px 3px 0 rgba(0,0,0,.1); }
  .b_algo { padding: 12px 0 18px; }
  .b_attribution { display: flex; align-items: center; gap: 8px; }
  .favicon { width: 18px; height: 18px; border-radius: 50%; background: #f1f1f1; font-size: 11px; line-height: 18px; text-align: center; color: #444; }
  .site-name { font-size: 14px; line-height: 18px; }
  cite { display: block; font-style: normal; font-size: 12px; line-height: 16px; color: #006d21; }
  .b_algo h2 { margin: 6px 0 4px; font-size: 20px; line-height: 26px; font-weight: 400; }
  .b_algo h2 a { color: #1a0dab; }
  .b_algo p { margin: 0; color: #71777d; }
  .related h2 { margin: 0 0 8px; font-size: 18px; font-weight: 600; }
  .related a { display: block; color: #1a0dab; padding: 4px 0; }
  html.dark #b_scopes { border-color: #333; color: #b3b3b3; }
  html.dark #b_scopes .on { color: #fff; box-shadow: inset 0 -3px #7da5ff; }
  html.dark .sbox { background: #2b2b2b; box-shadow: 0 0 0 1px rgba(255,255,255,.12); }
  html.dark #b_context > li.b_ans { background: #2b2b2b; box-shadow: 0 0 0 1px rgba(255,255,255,.08); }
  html.dark .favicon { background: #3a3a3a; color: #ddd; }
  html.dark cite { color: #8ac496; }
  html.dark .b_algo h2 a, html.dark .related a { color: #9ab6ff; }
  html.dark .b_algo p { color: #b3b3b3; }
</style></head>
<body>
  <header id="b_header"><div class="logo">Microsoft Bing</div>
    <form class="sbox"><input name="q" value="${q}"></form></header>
  <nav id="b_scopes"><span class="on">All</span><span>Search</span><span>Images</span><span>Videos</span><span>Maps</span><span>News</span></nav>
  <main id="b_content">
    <ol id="b_results">${results}</ol>
    <ol id="b_context">
      <li class="b_ans related"><h2>Related searches</h2>
        <a href="#">${q} tutorial</a><a href="#">${q} vs obsidian</a><a href="#">${q} plugins</a></li>
    </ol>
  </main>
  ${rerender ? rerenderScript('#b_context') : ''}
  ${strict ? dropUnknownClassesScript : ''}
</body>
</html>`;
}

/**
 * DuckDuckGo result page: the built-in engine mounts a div (8px left margin)
 * first into `.js-react-sidebar`, next to the result column.
 */
export function duckDuckGoResultsHtml(query: string) {
  const q = escapeHtml(query);
  const results = organicResults(q)
    .map(
      (r) => `<article class="result">
        <div class="result-url"><span class="favicon">${r.site[0]}</span><span>${r.site}</span><span class="path">${r.path}</span></div>
        <h2><a href="${r.url}">${r.title}</a></h2>
        <div class="result-snippet">${r.snippet}</div>
      </article>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${q} at DuckDuckGo</title>
<style>
  html, body { margin: 0; }
  body { background: #ffffff; color: #1c1c1c; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; font-size: 14px; line-height: 1.5; }
  a { text-decoration: none; }
  #header { display: flex; align-items: center; gap: 24px; height: 76px; padding: 0 0 0 28px; }
  .logo { width: 120px; font: 700 20px/1 -apple-system, Arial, sans-serif; color: #de5833; }
  .sbox { box-sizing: border-box; width: 656px; height: 44px; padding: 0 16px; display: flex; align-items: center;
    border: 1px solid #ddd; border-radius: 8px; font-size: 16px; }
  .sbox input { flex: 1; border: 0; outline: 0; background: transparent; color: inherit; font: inherit; }
  #tabs { display: flex; gap: 24px; height: 40px; align-items: center; padding-left: 172px; border-bottom: 1px solid #eaeaea; color: #666; }
  #tabs .on { color: #1c1c1c; box-shadow: inset 0 -2px #de5833; height: 100%; display: flex; align-items: center; }
  #react-layout { display: flex; align-items: flex-start; padding: 20px 0 40px 172px; }
  section[data-area="mainline"] { width: 672px; flex: 0 0 auto; }
  .js-react-sidebar { width: 448px; margin-left: 32px; flex: 0 0 auto; }
  .module { border: 1px solid rgba(0,0,0,.08); border-radius: 8px; padding: 16px; margin-bottom: 16px; }
  .module h2 { margin: 0 0 6px; font-size: 18px; }
  .module p { margin: 0; color: #666; }
  .result { margin-bottom: 26px; }
  .result-url { display: flex; align-items: center; gap: 8px; color: #1c1c1c; font-size: 13px; }
  .result-url .path { color: #666; }
  .favicon { width: 16px; height: 16px; border-radius: 4px; background: #eee; font-size: 10px; line-height: 16px; text-align: center; }
  .result h2 { margin: 4px 0; font-size: 18px; line-height: 24px; font-weight: 400; }
  .result h2 a { color: #2b4ac4; }
  .result-snippet { color: #494949; }
  html.dark #tabs { border-color: #333; color: #aaa; }
  html.dark #tabs .on { color: #eee; }
  html.dark .sbox { border-color: #444; background: #282828; }
  html.dark .module { border-color: rgba(255,255,255,.1); }
  html.dark .module p, html.dark .result-url .path { color: #aaa; }
  html.dark .result-url { color: #eee; }
  html.dark .favicon { background: #333; color: #ddd; }
  html.dark .result h2 a { color: #8bb1ff; }
  html.dark .result-snippet { color: #bbb; }
</style></head>
<body>
  <div id="header"><div class="logo">DuckDuckGo</div>
    <form class="sbox" id="search_form"><input id="search_form_input" name="q" value="${q}"></form></div>
  <nav id="tabs"><span class="on">All</span><span>Images</span><span>Videos</span><span>News</span><span>Maps</span></nav>
  <div id="react-layout">
    <section data-area="mainline">${results}</section>
    <section data-area="sidebar" class="js-react-sidebar">
      <div class="module"><h2>Logseq</h2><p>Open-source outliner for knowledge management. More at Wikipedia.</p></div>
    </section>
  </div>
</body>
</html>`;
}

/**
 * Brave Search result page: the results (`#mixed-main`, 672px) and the
 * right column (`#mixed-side`, 400px, 48px gap). Brave hides the column
 * while it is empty, here with `:has()`. The built-in engine mounts a div
 * first into `#mixed-side`, or first into `#mixed-main` when the window has
 * no room for the column. Brave sets `html.dark` / `html.light` for a theme
 * picked in its settings.
 *
 * Brave is a SvelteKit app: SvelteKit adds `#svelte-announcer` once it has
 * hydrated the server-rendered page, here 400 ms after DOMContentLoaded.
 * `rerender`: the page renders `#main` again after load (rerenderScript).
 */
export function braveResultsHtml(query: string, rerender = false) {
  const q = escapeHtml(query);
  const results = organicResults(q)
    .map(
      (r) => `<div class="snippet">
        <div class="site"><span class="favicon">${r.site[0]}</span><div><div class="site-name">${r.site}</div><cite>${r.path}</cite></div></div>
        <a class="title" href="${r.url}">${r.title}</a>
        <div class="description">${r.snippet}</div>
      </div>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${q} - Brave Search</title>
<style>
  html, body { margin: 0; }
  body { background: #ffffff; color: #000000; font-family: "Inter Variable", Helvetica, sans-serif; font-size: 14px; line-height: 1.5; }
  a { text-decoration: none; }
  #site-header { display: flex; align-items: center; gap: 51px; height: 85px; padding: 0 24px; box-sizing: border-box; }
  .logo { width: 103px; font: 700 26px/1 Helvetica, sans-serif; color: #fb542b; }
  .searchform { box-sizing: border-box; width: 672px; height: 52px; padding: 0 24px; display: flex; align-items: center;
    border: 1px solid #dadce0; border-radius: 26px; font-size: 16px; }
  .searchform input { flex: 1; border: 0; outline: 0; background: transparent; color: inherit; font: inherit; }
  #nav-tabs { display: flex; gap: 36px; height: 42px; align-items: center; padding-left: 202px; border-bottom: 1px solid #e8e8e8; color: #686868; font-size: 15px; }
  #nav-tabs .on { color: #000; font-weight: 600; }
  .serp-columns { display: grid; grid-template-columns: 672px 400px; column-gap: 48px; padding: 0 0 40px 178px; }
  .serp-columns-side:not(:has(#mixed-side > *)) { display: none; }
  #mixed-main, #mixed-side { display: flex; flex-direction: column; }
  .snippet { padding: 24px 24px 0; }
  .site { display: flex; align-items: center; gap: 12px; }
  .favicon { width: 32px; height: 32px; border-radius: 8px; background: #f2f2f2; font-size: 13px; line-height: 32px; text-align: center; color: #444; }
  .site-name { font-size: 12px; font-weight: 600; line-height: 16px; }
  cite { display: block; font-style: normal; font-size: 12px; line-height: 16px; color: #686868; }
  .title { display: block; margin: 8px 0 4px; font-size: 22px; line-height: 30px; color: #3b3bc4; }
  .description { color: #000; font-size: 15px; line-height: 22px; }
  html.dark body { background: #1c1c1d; color: #ffffff; }
  html.dark .searchform { background: #2a2a2c; border-color: #3a3a3c; }
  html.dark #nav-tabs { border-color: #2f2f31; color: #a5a5a8; }
  html.dark #nav-tabs .on { color: #fff; }
  html.dark .favicon { background: #2f2f31; color: #ddd; }
  html.dark cite { color: #a5a5a8; }
  html.dark .title { color: #a5b4fc; }
  html.dark .description { color: #fff; }
</style></head>
<body class="is-pc is-serp">
  <div id="main">
    <header id="site-header"><div class="logo">brave</div>
      <form class="searchform" id="searchform"><input id="searchbox" name="q" value="${q}"></form></header>
    <div id="nav-tabs"><span>Ask</span><span class="on">All</span><span>Images</span><span>News</span><span>Videos</span><span>Maps</span></div>
    <main id="search-page">
      <div class="serp-columns">
        <div class="serp-columns-main"><main class="main-column"><section id="mixed-main">${results}</section></main></div>
        <div class="serp-columns-side"><section id="mixed-side"></section></div>
      </div>
    </main>
  </div>
  <script>
    document.addEventListener('DOMContentLoaded', () => setTimeout(() => {
      const announcer = document.createElement('div');
      announcer.id = 'svelte-announcer';
      announcer.setAttribute('aria-live', 'assertive');
      document.body.append(announcer);
    }, 400));
  </script>
  ${rerender ? rerenderScript('#main') : ''}
</body>
</html>`;
}

/** An article of the fixture site; with `image`, a figure after the paragraph. */
export interface Article {
  title: string;
  paragraph: string;
  /**
   * `src` under https://example.com/images/ or, cross-origin and without
   * CORS, https://cdn.example.org/images/ is served (fixtureImage).
   */
  image?: { src: string; alt: string };
}

/** An article page with a unique title and paragraph to select and clip. */
export function articleHtml(title: string, paragraph: string, image?: Article['image']) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body { background: #fff; color: #111; font: 16px/1.5 sans-serif; margin: 40px; }
html.dark body { background: #111; color: #eee; }</style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <p id="target">${escapeHtml(paragraph)}</p>
  ${
    image
      ? `<figure><img id="target-image" src="${escapeHtml(image.src)}" alt="${escapeHtml(image.alt)}" width="320" height="200"></figure>`
      : ''
  }
  <p>Some other text that is not part of the selection.</p>
</body>
</html>`;
}

/** A 320x200 PNG: a teal-to-blue gradient with a light band, for the article image. */
export function fixtureImage(): Buffer {
  const width = 320;
  const height = 200;
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const byte of buf) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const band = Math.abs(y - height / 2 - (x - width / 2) * 0.3) < 14;
      const at = y * (width * 3 + 1) + 1 + x * 3;
      raw[at] = band ? 235 : 40 + (x * 60) / width;
      raw[at + 1] = band ? 245 : 140 - (y * 50) / height;
      raw[at + 2] = band ? 245 : 160 + (x * 80) / width;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** `rhs` is read by the fixture route only; the extension reads `q`. */
export const googleUrl = (query: string, rhs?: GoogleRightColumn) =>
  `https://www.google.com/search?q=${encodeURIComponent(query)}${rhs ? `&rhs=${rhs}` : ''}`;

/** `rerender` is read by the fixture routes only (rerenderScript). */
const rerenderParam = (rerender?: boolean) => (rerender ? '&rerender=1' : '');

/** `strict` is read by the fixture route only (dropUnknownClassesScript). */
export const bingUrl = (
  query: string,
  { rerender, strict }: { rerender?: boolean; strict?: boolean } = {},
) =>
  `https://www.bing.com/search?q=${encodeURIComponent(query)}${rerenderParam(rerender)}${strict ? '&strict=1' : ''}`;

export const duckDuckGoUrl = (query: string) =>
  `https://duckduckgo.com/?q=${encodeURIComponent(query)}`;

export const braveUrl = (query: string, { rerender }: { rerender?: boolean } = {}) =>
  `https://search.brave.com/search?q=${encodeURIComponent(query)}${rerenderParam(rerender)}`;

/**
 * Route the fixture sites. Article pages are looked up by URL in `articles`;
 * unknown example.com URLs get a generic article.
 */
export async function routeFixtureSites(
  context: BrowserContext,
  articles: Map<string, Article>,
) {
  // Anything else stays offline. Registered first because Playwright tries
  // the most recently added route first.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => route.abort());
  await context.route('https://www.google.com/search*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const rhs = (params.get('rhs') as GoogleRightColumn | null) ?? 'empty';
    return route.fulfill({ contentType: 'text/html', body: googleResultsHtml(params.get('q') ?? '', rhs) });
  });
  await context.route('https://www.bing.com/search*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const body = bingResultsHtml(params.get('q') ?? '', {
      rerender: params.has('rerender'),
      strict: params.has('strict'),
    });
    return route.fulfill({ contentType: 'text/html', body });
  });
  await context.route('https://duckduckgo.com/?*', (route) => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    return route.fulfill({ contentType: 'text/html', body: duckDuckGoResultsHtml(query) });
  });
  await context.route('https://search.brave.com/search*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const body = braveResultsHtml(params.get('q') ?? '', params.has('rerender'));
    return route.fulfill({ contentType: 'text/html', body });
  });
  await context.route('https://example.com/**', (route) => {
    const url = route.request().url();
    const article = articles.get(url) ?? {
      title: `Fixture ${new URL(url).pathname}`,
      paragraph: 'Fixture article body.',
    };
    return route.fulfill({
      contentType: 'text/html',
      body: articleHtml(article.title, article.paragraph, article.image),
    });
  });
  // Video pages (#59): any video is a generic page, so a test can visit
  // several of them.
  for (const pattern of ['https://www.youtube.com/watch*', 'https://youtu.be/**']) {
    await context.route(pattern, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: articleHtml(`Fixture video ${new URL(route.request().url()).search}`, 'Fixture video page.'),
      }),
    );
  }
  // After example.com/**: Playwright tries the route added last first.
  // The same image on another origin, without CORS headers: it shows, but
  // could not be loaded in CORS mode.
  await context.route('https://cdn.example.org/images/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: fixtureImage() }),
  );
  await context.route('https://example.com/images/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: fixtureImage() }),
  );
}
