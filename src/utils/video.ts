/**
 * The videos whose moments can be noted (YouTube, Bilibili): their URLs, titles
 * and times. Runs in content scripts too, so it only builds on the built-in
 * recall rules, never on the rules in the user's storage.
 */
import { BUILTIN_RECALL_RULES } from './recall-builtin-rules';
import { canonicalUrl, matchForm, type UrlMatchOptions } from './recall-url-match';

interface VideoSite extends UrlMatchOptions {
  id: RegExp;
}

const site = (ruleId: string, id: RegExp, extraForms: string[] = []): VideoSite => {
  const rule = BUILTIN_RECALL_RULES.find((builtin) => builtin.id === ruleId);
  return {
    id,
    keepQueryParams: rule?.queryProcessing.keepQueryParams,
    urlForms: [...(rule?.queryProcessing.urlForms ?? []), ...extraForms],
  };
};

const SITES: VideoSite[] = [
  site('builtin:youtube-video', /^[\w-]+$/, ['youtube.com/live/{id}']),
  // Other pages live under /video/ as well.
  site('builtin:bilibili-video', /^(BV[0-9A-Za-z]+|av\d+)$/),
];

const parseUrl = (href: string): URL | undefined => {
  try {
    return new URL(href);
  } catch {
    return undefined;
  }
};

const siteOf = (url: URL): { site: VideoSite; id: string } | undefined => {
  if (!/^https?:$/.test(url.protocol)) return undefined;
  for (const candidate of SITES) {
    const id = matchForm(url, candidate.urlForms)?.id;
    if (id !== undefined && candidate.id.test(id)) return { site: candidate, id };
  }
  return undefined;
};

/** The id of the video in its URL (letters, digits, `_` and `-` only). */
export const videoId = (href: string): string | undefined => {
  const url = parseUrl(href);
  return url && siteOf(url)?.id;
};

/**
 * The one URL of a YouTube (watch, youtu.be, shorts, live) or Bilibili
 * (/video/BV…, av…) video: no time, playlist or tracking. Undefined for any
 * other page. A part of a Bilibili video (`p`) is a video of its own.
 */
export function canonicalVideoUrl(href: string): string | undefined {
  const url = parseUrl(href);
  const found = url && siteOf(url);
  const canonical = found && canonicalUrl(url, found.site);
  if (!canonical) return undefined;
  canonical.protocol = 'https:';
  canonical.hostname = `www.${canonical.hostname.replace(/^www\./, '')}`;
  canonical.hash = '';
  // Without `p` Bilibili plays the first part.
  const part = canonical.searchParams.get('p');
  if (part !== null) {
    if (/^\d+$/.test(part) && Number(part) > 1) {
      canonical.searchParams.set('p', String(Number(part)));
    } else {
      canonical.searchParams.delete('p');
    }
  }
  return canonical.href;
}

/** `url` (canonical) at `seconds`: both sites read `t` in whole seconds. */
export function videoTimeUrl(url: string, seconds: number): string {
  const timed = new URL(url);
  timed.searchParams.set('t', String(Math.max(0, Math.floor(seconds))));
  return timed.href;
}

const YOUTUBE_SUFFIX = /(^|\s+-\s+)YouTube$/;
// Three digits at most: "(2024) …" is part of a title.
const YOUTUBE_UNREAD = /^\(\d{1,3}\+?\)\s+/;
const BILIBILI_SUFFIX =
  /(^|[_-])(哔哩哔哩([_-]bilibili|\s*\(゜-゜\)つロ\s*干杯~-bilibili)?|bilibili)$/i;

/** The title of the video from `document.title`; its URL while there is none. */
export function videoTitle(documentTitle: string, url: string): string {
  const raw = documentTitle.trim();
  const title = /^https:\/\/www\.youtube\.com\//.test(url)
    ? raw.replace(YOUTUBE_UNREAD, '').replace(YOUTUBE_SUFFIX, '')
    : raw.replace(BILIBILI_SUFFIX, '');
  return title.trim() || url;
}

/** `03:15`, `1:02:03`. */
export function formatVideoTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const rest = `${two(Math.floor(total / 60) % 60)}:${two(total % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}

// A page is a file on a file graph, and file names end at 255 bytes.
const MAX_PAGE_NAME_BYTES = 200;

const limitBytes = (text: string, max: number): string => {
  const encoder = new TextEncoder();
  let size = 0;
  let kept = '';
  // By code point, so no character is cut in half.
  for (const char of text) {
    size += encoder.encode(char).length;
    if (size > max) break;
    kept += char;
  }
  return kept;
};

/**
 * The Logseq page of a video. `/` would make a namespace, `#`, `[` and `]` break
 * a `[[reference]]` to it, and `::` reads as a property.
 */
export function videoPageName(title: string, url: string): string {
  const clean = (text: string) =>
    text
      .replace(/[/\\]/g, '-')
      .replace(/#/g, '')
      .replace(/\[/g, '(')
      .replace(/\]/g, ')')
      .replace(/:{2,}/g, ':')
      .replace(/\s+/g, ' ')
      .trim();
  // A video without a title yet comes with its URL as the title.
  const name = title.trim() === url ? '' : clean(title);
  return limitBytes(
    name || clean(url.replace(/^https?:\/\/(www\.)?/, '')),
    MAX_PAGE_NAME_BYTES,
  ).trim();
}
