/**
 * Recall scope: how many URL path segments a recall keeps (a rule's
 * `queryProcessing.scopeDepth`). Never broader than the first segment: the
 * bare host would recall every note that mentions the site.
 */

import { escapeForLogseq } from './logseq-format';

const segmentsOf = (url: URL) => url.pathname.split('/').filter(Boolean);

/**
 * `url.host + url.pathname` the way a clip writes it into a link destination.
 * It is the same text unless the path has a parenthesis that no other one
 * pairs with: the destination writes it as `%28` or `\)` (see
 * `escapeForLogseq`, `linkDest`).
 */
export const storedHostPath = (url: URL): string => {
  const plain = url.host + url.pathname;
  const dest = escapeForLogseq(url.href, { context: 'linkDest' });
  const from = dest.indexOf(url.host);
  if (from < 0) return plain;
  const end = dest.slice(from).search(/[?#]/);
  return end < 0 ? dest.slice(from) : dest.slice(from, from + end);
};

/**
 * The prefixes (host + path, no scheme, no trailing slash) to search for a
 * page already processed by its rules, narrowest first: the page itself,
 * then each parent path down to `depth` segments. Without depth (or 0), or
 * when the page is no deeper than it, only the page. Empty for a page with
 * no path, whose only prefix would be the bare host.
 */
export const scopePrefixes = (url: URL, depth?: number): string[] => {
  const segments = segmentsOf(url);
  if (segments.length === 0) return [];
  const keep = depth && depth > 0 ? Math.min(Math.floor(depth), segments.length) : segments.length;
  const prefixes: string[] = [];
  for (let n = segments.length; n >= keep; n--) {
    prefixes.push([url.host, ...segments.slice(0, n)].join('/'));
  }
  return prefixes;
};

/** The broadest prefix a recall reaches, or undefined (see scopePrefixes). */
export const broadestScopePrefix = (
  url: URL,
  depth?: number,
): string | undefined => {
  const prefixes = scopePrefixes(url, depth);
  return prefixes[prefixes.length - 1];
};

// Characters that continue a path segment. Non-ASCII text (CJK written right
// after a link) cannot be part of a URL, so it ends one.
const PATH_CHAR = /[A-Za-z0-9\-_~%$&*+=@]/;
// Punctuation that is part of a path when more of it follows, and ends a URL
// in prose otherwise ("see github.com/foo/bar." vs "github.com/foo/bar.js").
const TRAILING_PUNCTUATION = /[.,;:!]/;

const endsPath = (content: string, index: number): boolean => {
  let i = index;
  const first = content[i];
  if (first === undefined || '/?#'.includes(first)) return true;
  if (!TRAILING_PUNCTUATION.test(first)) return !PATH_CHAR.test(first);
  while (content[i] !== undefined && TRAILING_PUNCTUATION.test(content[i])) i++;
  return content[i] === undefined || !PATH_CHAR.test(content[i]);
};

/**
 * Whether `content` mentions `prefix` as a whole path: Logseq search matches
 * substrings, so `github.com/foo/bar` must not recall `github.com/foo/barbaz`.
 * Case-insensitive.
 */
export const mentionsScope = (
  content: string | undefined,
  prefix: string,
): boolean => {
  if (!content || !prefix) return false;
  const text = content.toLowerCase();
  const needle = prefix.toLowerCase();
  for (
    let at = text.indexOf(needle);
    at !== -1;
    at = text.indexOf(needle, at + 1)
  ) {
    if (endsPath(text, at + needle.length)) return true;
  }
  return false;
};

/**
 * Whether `content` has `term` (host + path, maybe a query) in it,
 * case-insensitive, with the host written with or without `www.` / `m.`.
 * A search does not only answer blocks that have the term: a DB graph's
 * search is fuzzy and semantic (`youtube.com/watch?v=…` also answers
 * "Apple Watch"). A block that does not have it is not about the page.
 */
export const mentionsTerm = (
  content: string | undefined,
  term: string,
): boolean => {
  if (!content || !term) return false;
  const text = content.toLowerCase();
  const needle = term.toLowerCase().replace(/^(www|m)\./, '');
  if (text.includes(needle)) return true;
  // The page's path is percent-encoded, a note may have the text itself.
  try {
    const decoded = decodeURI(needle);
    return decoded !== needle && text.includes(decoded);
  } catch {
    return false;
  }
};
