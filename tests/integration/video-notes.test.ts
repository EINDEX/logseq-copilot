/**
 * Notes of a video (background/video-notes.ts) against a real Logseq app, for
 * both graph types: the page Logseq makes, the query and the trees the timeline
 * is read from.
 *
 * Both settings write to today's journal, and a file graph re-reads a page file
 * it has just created, which can give its blocks new uuids or undo a later
 * edit. So the journal is made first, and a block is looked up in the timeline
 * before it is used.
 */
import { beforeAll, beforeEach, describe, expect, inject, test } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import {
  lastNotedMomentItem,
  logseqAuthTokenItem,
  logseqHostNameItem,
  logseqPortItem,
  videoNoteLocationItem,
} from '@/utils/storage';
import { formatLogseqDate } from '@/utils/logseq-format';
import { videoTimeUrl } from '@/utils/video';
import { getLogseqService } from '@/entrypoints/background/logseq/tool';
import { blockTexts } from '@/entrypoints/background/logseq/clip-blocks';
import {
  addVideoNote,
  noteVideoMoment,
  videoTimeline,
} from '@/entrypoints/background/video-notes';

const variant = inject('logseqVariant');

const api = async (method: string, args: unknown[] = []) => {
  const resp = await fetch(`${inject('logseqApi')}/api`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${inject('logseqToken')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ method, args }),
  });
  return await resp.json().catch(() => null);
};

const eventually = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean) => {
  let value = await fn();
  for (let i = 0; i < 40 && !ok(value); i++) {
    await new Promise((r) => setTimeout(r, 500));
    value = await fn();
  }
  return value;
};

type Node = { text: string; texts: string[]; children: Node[] };
const toNode = (block: any): Node => ({
  text: blockTexts(block)[0] ?? '',
  texts: blockTexts(block),
  children: (block?.children ?? []).map(toNode),
});
const readPage = async (page: string): Promise<Node[]> => {
  const tree = await api('logseq.Editor.getPageBlocksTree', [page]);
  return Array.isArray(tree) ? tree.map(toNode) : [];
};

let counter = 0;
/** A video no other test has: its id and title are new. */
const newVideo = () => {
  const stamp = `${Date.now().toString(36)}${++counter}`;
  return {
    url: `https://www.youtube.com/watch?v=vn_${stamp}`,
    title: `Video ${stamp}`,
  };
};
const link = (url: string, time: string, seconds: number) =>
  `[${time}](${videoTimeUrl(url, seconds)})`;
const seconds = (timeline: { seconds: number }[]) => timeline.map((m) => m.seconds);

let journal: string;

beforeAll(async () => {
  fakeBrowser.reset();
  const apiUrl = new URL(inject('logseqApi'));
  await logseqHostNameItem.setValue(apiUrl.hostname);
  await logseqPortItem.setValue(Number(apiUrl.port));
  await logseqAuthTokenItem.setValue(inject('logseqToken'));

  const service = await getLogseqService();
  const config = await service.client.getUserConfig();
  journal = formatLogseqDate(new Date(), config.preferredDateFormat);
  await service.client.appendBlock(journal, 'Before the video notes');
  // Until the file of the journal is written and read back.
  if (variant === 'file') await new Promise((r) => setTimeout(r, 6_000));
});

beforeEach(() => videoNoteLocationItem.setValue('videoPage'));

describe(`video notes (${variant})`, () => {
  test('makes the page of the video, and reads the moments and notes back', async () => {
    const { url, title } = newVideo();
    expect(await videoTimeline(url)).toEqual([]);

    const later = await noteVideoMoment({ url, title, seconds: 195 });
    expect(later).toMatchObject({ url, seconds: 195, page: title });
    expect(await lastNotedMomentItem.getValue()).toMatchObject(later);
    await noteVideoMoment({ url, title, seconds: 62 });

    const page = await eventually(
      () => readPage(title),
      (blocks) => blocks.filter((b) => b.text.includes('&t=')).length >= 2,
    );
    const texts = page.map((b) => b.text.trim());
    // A page of its own: no empty block, the properties on a file graph only.
    if (variant === 'file') {
      expect(texts[0]).toContain(`url:: ${url}`);
      expect(texts[0]).toContain('tags:: video');
    }
    expect(variant === 'file' ? texts.slice(1) : texts).toEqual([
      `{{video ${url}}}`,
      link(url, '03:15', 195),
      link(url, '01:02', 62),
    ]);

    const [first, second] = await eventually(
      () => videoTimeline(url),
      (timeline) => timeline.length >= 2,
    );
    expect(seconds([first, second])).toEqual([62, 195]);

    await addVideoNote(first.uuid, 'first note');
    await addVideoNote(first.uuid, 'with [[Copilot Test Page]]');
    const timeline = await eventually(
      () => videoTimeline(url),
      (rows) => (rows[0]?.notes.length ?? 0) >= 2,
    );
    expect(timeline.map(({ seconds, notes }) => ({ seconds, notes }))).toEqual([
      { seconds: 62, notes: ['first note', 'with Copilot Test Page'] },
      { seconds: 195, notes: [] },
    ]);
  });

  test('links the page from the journal once', async () => {
    const { url, title } = newVideo();
    await noteVideoMoment({ url, title, seconds: 1 });
    await noteVideoMoment({ url, title, seconds: 2 });

    const page = await api('logseq.Editor.getPage', [title]);
    const links = (blocks: Node[]) =>
      blocks.filter((b) =>
        b.texts.some((t) => t.includes(`[[${title}]]`) || t.includes(`[[${page?.uuid}]]`)),
      );
    const blocks = await eventually(
      () => readPage(journal),
      (tree) => links(tree).length >= 1,
    );
    expect(links(blocks)).toHaveLength(1);
  });

  test('two presses at once make one header, and one block for one time', async () => {
    const { url, title } = newVideo();
    const noted = await Promise.all([
      noteVideoMoment({ url, title, seconds: 5 }),
      noteVideoMoment({ url, title, seconds: 5 }),
      noteVideoMoment({ url, title, seconds: 6 }),
    ]);
    expect(noted[1].uuid).toBe(noted[0].uuid);

    const page = await eventually(
      () => readPage(title),
      (blocks) => blocks.filter((b) => b.text.includes('&t=')).length >= 2,
    );
    expect(page.filter((b) => b.text.includes('{{video'))).toHaveLength(1);
    expect(seconds(await videoTimeline(url))).toEqual([5, 6]);
  });

  test('stays on the page of the video when its title changes', async () => {
    const { url, title } = newVideo();
    await noteVideoMoment({ url, title, seconds: 1 });
    const second = await noteVideoMoment({ url, title: `${title} renamed`, seconds: 2 });
    expect(second.page).toBe(title);
    expect(await readPage(`${title} renamed`)).toEqual([]);
  });

  test('a page the user has already gets blocks at its end, nothing else', async () => {
    const { url, title } = newVideo();
    const service = await getLogseqService();
    await service.openPage(title, {});
    await service.client.appendBlock(title, 'my own text');
    await noteVideoMoment({ url, title, seconds: 1 });

    const page = await eventually(
      () => readPage(title),
      (blocks) => blocks.some((b) => b.text.includes('&t=')),
    );
    expect(page.map((b) => b.text.trim()).filter(Boolean)).toEqual([
      'my own text',
      `{{video ${url}}}`,
      link(url, '00:01', 1),
    ]);
  });

  test('in the journal, the moments are below one block of the video', async () => {
    await videoNoteLocationItem.setValue('journal');
    const { url, title } = newVideo();
    const first = await noteVideoMoment({ url, title, seconds: 1 });
    await noteVideoMoment({ url, title, seconds: 2 });
    expect(first.page).toBe(journal);

    const groups = (blocks: Node[]) => blocks.filter((b) => b.text.includes(`[${title}]`));
    const blocks = await eventually(
      () => readPage(journal),
      (tree) => (groups(tree)[0]?.children.length ?? 0) >= 2,
    );
    expect(groups(blocks)).toHaveLength(1);
    expect(groups(blocks)[0].text).toContain(`[${title}](${url})`);
    expect(groups(blocks)[0].children.map((b) => b.text.trim())).toEqual([
      link(url, '00:01', 1),
      link(url, '00:02', 2),
    ]);
    expect(seconds(await videoTimeline(url))).toEqual([1, 2]);
    expect(await readPage(title)).toEqual([]);
  });

  test('a note for a moment that is gone is refused', async () => {
    const { url, title } = newVideo();
    const { uuid } = await noteVideoMoment({ url, title, seconds: 1 });
    await api('logseq.Editor.removeBlock', [uuid]);
    await eventually(
      () => videoTimeline(url),
      (timeline) => timeline.length === 0,
    );
    await expect(addVideoNote(uuid, 'never written')).rejects.toThrow(
      'This time is gone from Logseq',
    );
  });
});
