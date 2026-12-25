import type {
  NotedMoment,
  VideoMoment,
  VideoTimelineEntry,
} from '@/types/video-note';
import { t } from '@/i18n/core';
import { neutraliseNote } from '@/utils/clip-template';
import { escapeForLogseq, formatLogseqDate } from '@/utils/logseq-format';
import log from '@/utils/logger';
import { lastNotedMomentItem, videoNoteLocationItem } from '@/utils/storage';
import {
  canonicalVideoUrl,
  formatVideoTime,
  videoId,
  videoPageName,
  videoTimeUrl,
} from '@/utils/video';
import { blockTexts, blockUuid, LEADING_TASK_MARKER } from './logseq/clip-blocks';
import { throwIfClientError } from './logseq/error';
import type { LogseqServiceInterface } from './logseq/interfaces';
import { throwIfError } from './logseq/note-blocks';
import type { GraphPage, TextOnPage } from './logseq/page-blocks';
import { parseBlockText, refKey, type UuidRef } from './logseq/recall/block-text';
import { getLogseqService } from './logseq/tool';
import { runInOrder, runOnPage } from './page-queue';

/*
 * Notes taken while a video plays. Logseq is the only place they are kept: the
 * timeline is read back from the graph. A moment is a block that starts with a
 * link to the video at a time, its notes are the blocks below it. Blocks are
 * only ever added here, never changed or removed.
 */

/** Set on a block that is the value of a property of its parent (DB graph). */
const CREATED_FROM_PROPERTY = ':logseq.property/created-from-property';

/**
 * `[03:15](destination)`, right after a priority if there is one. A link with
 * another label is a clip, also when its URL has a time.
 */
const LEADING_LINK =
  /^\s*(?:\[#[A-C]\]\s*)?\[\s*(?:\d+:)?\d{1,3}:\d{2}\s*\]\(\s*<?([^\s()<>]+)>?(?:\s+"[^"]*")?\s*\)/;

/** The seconds of a `t` parameter: `195`, `195.5`, `195s`, `3m15s`, `1h2m3s`. */
const parseTime = (value: string | null): number | undefined => {
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)(?:\.\d+)?s?)?$/.exec(value ?? '');
  if (!value || !match) return undefined;
  const [hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
  return hours * 3600 + minutes * 60 + seconds;
};

/**
 * The moment of the video `url` a block is, or undefined. Only a task marker
 * may be in front of the link, and a link without a time is a clip of the page.
 */
const parseMoment = (
  text: string,
  url: string,
): { seconds: number; rest: string } | undefined => {
  const unmarked = text.trimStart().replace(LEADING_TASK_MARKER, '');
  const link = LEADING_LINK.exec(unmarked);
  if (!link || canonicalVideoUrl(link[1]) !== url) return undefined;
  const seconds = parseTime(new URL(link[1]).searchParams.get('t'));
  return seconds === undefined
    ? undefined
    : { seconds, rest: unmarked.slice(link[0].length) };
};

/** The text of a block with page names where a DB graph has uuids. */
const readableText = (block: any): string =>
  block?.fullTitle || block?.content || block?.title || '';

const childrenOf = (block: any): any[] =>
  (Array.isArray(block?.children) ? block.children : []).filter(
    (child: any) => child?.[CREATED_FROM_PROPERTY] === undefined,
  );

interface FoundMoment {
  uuid: string;
  seconds: number;
  page: string;
  /** What is written about it, as Logseq stores it. */
  texts: string[];
}

/** The moments of the video on the pages of `blocks`, in the order of the graph. */
const findMoments = async (
  service: LogseqServiceInterface,
  url: string,
  blocks: TextOnPage[],
): Promise<FoundMoment[]> => {
  const pages = new Map<string, GraphPage>();
  for (const { text, page } of blocks) {
    if (parseMoment(text, url)) pages.set(page.ref, page);
  }
  const found: FoundMoment[] = [];
  const walk = (block: any, page: string) => {
    const moment = parseMoment(readableText(block), url);
    const children = childrenOf(block);
    if (moment && typeof block.uuid === 'string') {
      found.push({
        uuid: block.uuid,
        seconds: moment.seconds,
        page,
        texts: [
          moment.rest,
          ...children
            .map(readableText)
            // A moment below another one is a row of its own.
            .filter((text) => !parseMoment(text, url)),
        ],
      });
    }
    for (const child of children) walk(child, page);
  };
  // One read per page, whatever the number of moments on it.
  for (const page of pages.values()) {
    const tree = await service.client.getPageBlocksTree(page.ref);
    throwIfError(tree);
    for (const block of Array.isArray(tree) ? tree : []) walk(block, page.name);
  }
  return found;
};

/** The canonical URL of the video and its id, or a readable error. */
const requireVideo = (href: string): { url: string; id: string } => {
  const url = canonicalVideoUrl(href);
  const id = url && videoId(url);
  if (!url || !id) throw new Error(t('content.video.noVideo'));
  return { url, id };
};

const todaysJournal = async (service: LogseqServiceInterface): Promise<string> => {
  const config = throwIfClientError(await service.client.getUserConfig());
  return formatLogseqDate(new Date(), config['preferredDateFormat']);
};

/** Leaves one `[[page]]` in today's journal. */
const linkFromJournal = async (service: LogseqServiceInterface, page: GraphPage) => {
  const journal = await todaysJournal(service);
  // In line with the clips to the journal.
  await runOnPage(journal, async () => {
    const link = `[[${page.name}]]`;
    // A DB graph stores the reference by uuid.
    const links = [link, `[[${page.ref}]]`];
    const linked = (block: any): boolean =>
      blockTexts(block).some((text) => links.some((l) => text.includes(l))) ||
      childrenOf(block).some(linked);
    // Null or an error object while the journal of today does not exist.
    const tree = await service.client.getPageBlocksTree(journal);
    if (Array.isArray(tree) && tree.some(linked)) return;
    blockUuid(await service.client.appendBlock(journal, link));
  });
};

/**
 * Writes `content` at the end of the page of the video. The page is known by
 * its `{{video}}` block, so it stays the page of the video when the title of
 * the video, or the name of the page, changes.
 */
const writeToVideoPage = async (
  service: LogseqServiceInterface,
  video: { url: string; id: string; title: string },
  content: string,
  blocks: TextOnPage[],
): Promise<{ uuid: string; page: string }> => {
  const header = `{{video ${video.url}}}`;
  // The first line: a file graph has the properties of a block in its text.
  const isHeader = ({ text }: TextOnPage) => text.split('\n')[0].trim() === header;

  let page = blocks.find((block) => isHeader(block) && !block.page.journal)?.page;
  if (!page) {
    const opened = await service.openPage(videoPageName(video.title, video.url), {
      url: video.url,
      tags: 'video',
    });
    page = opened;
    // It may have been there: the user's own page, or one just restored.
    const hasHeader = (await service.blocksWith(video.id)).some(
      (block) => block.page.ref === opened.ref && isHeader(block),
    );
    if (!hasHeader) blockUuid(await service.client.appendBlock(page.ref, header));
  }
  const uuid = blockUuid(await service.client.appendBlock(page.ref, content));

  // The moment is in Logseq: a missing link must not fail it. The next moment
  // of the video adds it.
  await linkFromJournal(service, page).catch((error) =>
    log.warn('The moment was noted, but not linked from the journal.', error),
  );
  return { uuid, page: page.name };
};

/** Writes `content` to today's journal, below the one block of the video. */
const writeToJournal = async (
  service: LogseqServiceInterface,
  video: { url: string; title: string },
  content: string,
): Promise<{ uuid: string; page: string }> => {
  const journal = await todaysJournal(service);
  const label = escapeForLogseq(video.title.trim() || video.url, { context: 'linkText' });
  const target = escapeForLogseq(video.url, { context: 'linkDest' });
  const written = await runOnPage(journal, () =>
    service.clipBlocks(
      journal,
      {
        content: `[${label}](${target})`,
        // `note`: the result then has the uuid of this block. `rootUuid` is the
        // block of the video when that is new, and this one when it is not.
        children: [{ content, children: [], note: true }],
      },
      { group: { url: video.url } },
    ),
  );
  return { uuid: written.noteUuid ?? written.rootUuid, page: journal };
};

/**
 * Writes a moment of a video where the "Video notes" setting says. A moment the
 * graph has already is not written again. One at a time, so two quick presses
 * do not both find no page and no block of the video.
 */
export const noteVideoMoment = async (moment: VideoMoment): Promise<NotedMoment> => {
  const { url, id } = requireVideo(moment.url);
  const seconds = Math.max(0, Math.floor(Number(moment.seconds) || 0));

  return await runInOrder('video-notes:write', async () => {
    const service = await getLogseqService();
    const blocks = await service.blocksWith(id);
    let written: { uuid: string; page: string } | undefined = (
      await findMoments(service, url, blocks)
    ).find((found) => found.seconds === seconds);

    if (!written) {
      const content = `[${formatVideoTime(seconds)}](${videoTimeUrl(url, seconds)})`;
      const video = { url, id, title: moment.title };
      written =
        (await videoNoteLocationItem.getValue()) === 'journal'
          ? await writeToJournal(service, video, content)
          : await writeToVideoPage(service, video, content, blocks);
    }

    const noted = { url, seconds, uuid: written.uuid, page: written.page };
    await lastNotedMomentItem
      .setValue({ ...noted, at: Date.now() })
      .catch((error) => log.warn('Could not tell the sidebar about the moment.', error));
    return noted;
  });
};

/** The names of the pages and the texts of the blocks `texts` refer to by uuid. */
const readRefs = async (service: LogseqServiceInterface, texts: string[]) => {
  const refs = new Map<string, UuidRef>();
  for (const text of texts) {
    for (const ref of parseBlockText(text).unresolved) refs.set(refKey(ref), ref);
  }
  const names = new Map<string, string>();
  await Promise.all(
    [...refs].map(async ([key, { kind, uuid }]) => {
      try {
        if (kind === 'page') {
          const page = await service.client.getPage({ uuid });
          const name = page?.originalName ?? page?.title ?? page?.name;
          if (name) names.set(key, name);
        } else {
          const { text } = parseBlockText(
            readableText(await service.client.getBlockViaUuid(uuid)),
          );
          if (text) names.set(key, text);
        }
      } catch (error) {
        // Shown as a placeholder.
        log.debug('[video-notes] could not read a reference:', error);
      }
    }),
  );
  return (ref: UuidRef) => names.get(refKey(ref));
};

/** The moments of the video in the open graph, on whatever page, by time. */
export const videoTimeline = async (href: string): Promise<VideoTimelineEntry[]> => {
  const { url, id } = requireVideo(href);
  const service = await getLogseqService();
  const moments = await findMoments(service, url, await service.blocksWith(id));
  const lookup = await readRefs(service, moments.flatMap(({ texts }) => texts));
  return moments
    .map(({ uuid, seconds, texts }) => ({
      uuid,
      seconds,
      notes: texts.map((text) => parseBlockText(text, { lookup }).text).filter(Boolean),
    }))
    .sort((a, b) => a.seconds - b.seconds);
};

/** Adds `note` as the last block below the moment `uuid`, in the order asked. */
export const addVideoNote = async (uuid: string, note: string): Promise<void> => {
  const text = neutraliseNote(note);
  if (text === '') return;
  await runInOrder(`video-notes:${uuid}`, async () => {
    const service = await getLogseqService();
    if ((await service.readBlock(uuid)) === null) {
      throw new Error(t('background.video.momentGone'));
    }
    await service.insertChildBlock(uuid, text);
  });
};
