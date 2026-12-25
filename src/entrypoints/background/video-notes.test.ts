/**
 * Runs on the real services of both kinds of graph, on top of a small graph in
 * memory in place of the Logseq client.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { lastNotedMomentItem, videoNoteLocationItem } from '@/utils/storage';
import { formatLogseqDate } from '@/utils/logseq-format';

const current = vi.hoisted(() => ({ service: undefined as any }));

vi.mock('./logseq/tool', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getLogseqService: async () => current.service,
}));

import './logseq/tool';
import LogseqService from './logseq/markdown/service';
import LogseqDBService from './logseq/db/service';
import { runOnPage } from './page-queue';
import { CannotConnectWithLogseq } from './logseq/error';
import { addVideoNote, noteVideoMoment, videoTimeline } from './video-notes';

type Kind = 'file' | 'db';

interface Block {
  uuid: string;
  text: string;
  children: Block[];
  extra?: object;
}
interface Page {
  uuid: string;
  name: string;
  journal: boolean;
  deleted?: boolean;
  properties?: object;
  blocks: Block[];
}

const URL_A = 'https://www.youtube.com/watch?v=videoAAAAAA';
const URL_B = 'https://www.youtube.com/watch?v=videoBBBBBB';
const DATE_FORMAT = 'yyyy-MM-dd';
const today = () => formatLogseqDate(new Date(), DATE_FORMAT);

const makeGraph = (kind: Kind) => {
  let count = 0;
  const uuid = () => `00000000-0000-4000-8000-${String(++count).padStart(12, '0')}`;
  const pages: Page[] = [];

  const addPage = (name: string, more: Partial<Page> = {}): Page => {
    const page: Page = { uuid: uuid(), name, journal: false, blocks: [], ...more };
    pages.push(page);
    return page;
  };
  const addBlock = (to: Block[], text: string, more: Partial<Block> = {}): Block => {
    const block: Block = { uuid: uuid(), text, children: [], ...more };
    to.push(block);
    return block;
  };
  const findPage = (ref: string) =>
    pages.find((p) => p.uuid === ref || p.name.toLowerCase() === ref.toLowerCase());
  const all = (blocks: Block[]): Block[] => blocks.flatMap((b) => [b, ...all(b.children)]);
  const findBlock = (id: string) => pages.flatMap((p) => all(p.blocks)).find((b) => b.uuid === id);

  // A DB graph stores `[[name]]` by uuid.
  const stored = (text: string) =>
    kind === 'file'
      ? text
      : text.replace(/\[\[([^\]]+)\]\]/g, (ref, name) => {
          const page = findPage(name);
          return page ? `[[${page.uuid}]]` : ref;
        });
  const apiBlock = (b: Block): any => ({
    uuid: b.uuid,
    ...(kind === 'file' ? { content: b.text } : { title: b.text, content: b.text, fullTitle: b.text }),
    children: b.children.map(apiBlock),
    ...b.extra,
  });
  const apiPage = (p: Page) => ({
    uuid: p.uuid,
    name: p.name.toLowerCase(),
    originalName: p.name,
    ...(p.journal && { journalDay: 20261225 }),
    ...(p.deleted && { ':logseq.property/deleted-at': 1 }),
  });
  // Every call takes a moment, so writes that do not wait overtake each other.
  const later = <A extends unknown[], T>(fn: (...args: A) => T) =>
    vi.fn(async (...args: A) => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      return fn(...args);
    });

  const client = {
    getUserConfig: later((): any => ({ preferredDateFormat: DATE_FORMAT })),
    getPage: later(({ name, uuid: id }: { name?: string; uuid?: string }) => {
      const page = findPage((id ?? name)!);
      return page ? apiPage(page) : null;
    }),
    createPage: later((name: string, properties?: object) =>
      apiPage(addPage(name, { properties })),
    ),
    restorePage: later((id: string) => {
      findPage(id)!.deleted = false;
      return true;
    }),
    appendBlock: later((ref: string, content: string): any => {
      const page = findPage(ref) ?? addPage(ref, { journal: ref === today() });
      return { uuid: addBlock(page.blocks, stored(content)).uuid };
    }),
    insertChildBlock: later((id: string, content: string) => ({
      uuid: addBlock(findBlock(id)!.children, stored(content)).uuid,
    })),
    getPageBlocksTree: later((ref: string): any => findPage(ref)?.blocks.map(apiBlock) ?? null),
    getBlockViaUuid: later((id: string) => {
      const block = findBlock(id);
      return block ? apiBlock(block) : null;
    }),
    datascriptQuery: later((query: string): any => {
      expect(query).toContain(kind === 'file' ? ':block/content' : ':block/title');
      const text = /includes\? \?text "([^"]*)"/.exec(query)![1];
      return pages
        .filter((p) => !p.deleted)
        .flatMap((p) =>
          all(p.blocks)
            .filter((b) => b.text.includes(text))
            .map((b) => [
              b.text,
              p.name,
              kind === 'file' ? p.name : p.uuid,
              p.journal ? 20261225 : 0,
            ]),
        );
    }),
    updateBlock: vi.fn(),
    removeBlock: vi.fn(),
  };

  const shape = (b: Block): unknown => (b.children.length ? [b.text, ...b.children.map(shape)] : b.text);
  return {
    client,
    pages,
    addPage,
    addBlock,
    findPage,
    /** The blocks of a page as text; undefined when there is no such page. */
    read: (name: string) => findPage(name)?.blocks.map(shape),
  };
};

const at = (seconds: number, url = URL_A) => {
  const two = (n: number) => String(n).padStart(2, '0');
  return `[${two(Math.floor(seconds / 60))}:${two(seconds % 60)}](${url}&t=${seconds})`;
};
const note = (seconds: number, more: { url?: string; title?: string } = {}) =>
  noteVideoMoment({ url: URL_A, title: 'A talk', seconds, ...more });

describe.each<Kind>(['file', 'db'])('video notes on a %s graph', (kind) => {
  let graph: ReturnType<typeof makeGraph>;
  /** How this graph stores a reference to the page. */
  const refTo = (name: string) =>
    kind === 'file' ? `[[${name}]]` : `[[${graph.findPage(name)!.uuid}]]`;

  beforeEach(() => {
    fakeBrowser.reset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    graph = makeGraph(kind);
    current.service = kind === 'file' ? new LogseqService() : new LogseqDBService();
    // Into the client the service was made with: its parts keep that one.
    Object.assign(current.service.client, graph.client);
  });

  afterEach(() => {
    // Whatever happened, no block was changed.
    expect(graph.client.updateBlock).not.toHaveBeenCalled();
    expect(graph.client.removeBlock).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  describe('on a page of the video', () => {
    test('makes the page, and links it from the journal once', async () => {
      const first = await note(195);
      const second = await note(200.7);

      expect(graph.read('A talk')).toEqual([`{{video ${URL_A}}}`, at(195), at(200)]);
      expect(graph.read(today())).toEqual([refTo('A talk')]);
      expect(first).toEqual({
        url: URL_A,
        seconds: 195,
        uuid: graph.findPage('A talk')!.blocks[1].uuid,
        page: 'A talk',
      });
      expect(second.seconds).toBe(200);
      // Only a file graph gets page properties.
      expect(graph.findPage('A talk')!.properties).toEqual(
        kind === 'file' ? { url: URL_A, tags: 'video' } : undefined,
      );
    });

    test('tells the sidebar about every moment', async () => {
      const noted = await note(195);
      expect(await lastNotedMomentItem.getValue()).toEqual({ ...noted, at: expect.any(Number) });
    });

    test("adds to the user's own page of that name, and leaves the rest of it", async () => {
      const mine = graph.addPage('A talk');
      graph.addBlock(mine.blocks, 'my own text');
      await note(195);
      expect(graph.client.createPage).not.toHaveBeenCalled();
      expect(graph.read('A talk')).toEqual(['my own text', `{{video ${URL_A}}}`, at(195)]);
    });

    test('two videos with one title share the page, each with its header', async () => {
      await note(1);
      await note(2, { url: URL_B });
      await note(3);
      expect(graph.read('A talk')).toEqual([
        `{{video ${URL_A}}}`,
        at(1),
        `{{video ${URL_B}}}`,
        at(2, URL_B),
        at(3),
      ]);
      expect((await videoTimeline(URL_A)).map((m) => m.seconds)).toEqual([1, 3]);
      expect((await videoTimeline(URL_B)).map((m) => m.seconds)).toEqual([2]);
    });

    test('keeps the page when the title of the video changes', async () => {
      await note(1);
      const noted = await note(2, { title: 'A better title' });
      expect(noted.page).toBe('A talk');
      expect(graph.findPage('A better title')).toBeUndefined();
      expect(graph.read('A talk')).toHaveLength(3);
    });

    test('a video embedded in a journal does not make that the page', async () => {
      const journal = graph.addPage('2020-01-01', { journal: true });
      graph.addBlock(journal.blocks, `{{video ${URL_A}}}`);
      expect((await note(1)).page).toBe('A talk');
      expect(journal.blocks).toHaveLength(1);
    });

    test('quick presses write one header, one link and one block per moment', async () => {
      const noted = await Promise.all([note(1), note(1), note(2)]);
      expect(noted[1].uuid).toBe(noted[0].uuid);
      expect(graph.read('A talk')).toEqual([`{{video ${URL_A}}}`, at(1), at(2)]);
      expect(graph.read(today())).toEqual([refTo('A talk')]);
    });

    test('waits for a clip to the journal', async () => {
      const clip = runOnPage(today(), async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        await graph.client.appendBlock(today(), 'a clip');
      });
      await Promise.all([clip, note(1)]);
      expect(graph.read(today())).toEqual(['a clip', refTo('A talk')]);
    });

    test('a journal that cannot be written does not fail the moment, the next one links it', async () => {
      graph.client.getUserConfig.mockResolvedValueOnce(CannotConnectWithLogseq);
      await expect(note(1)).resolves.toMatchObject({ seconds: 1, page: 'A talk' });
      expect(graph.read(today())).toBeUndefined();
      await note(2);
      expect(graph.read(today())).toEqual([refTo('A talk')]);
    });

    test('does not link the page again when the user moved the link', async () => {
      await note(1);
      const { blocks } = graph.findPage(today())!;
      const [link] = blocks.splice(0);
      link.text = `Watched ${link.text}`;
      graph.addBlock(blocks, 'Today', { children: [link] });
      await note(2);
      expect(graph.read(today())).toEqual([['Today', `Watched ${refTo('A talk')}`]]);
    });
  });

  describe('in the journal', () => {
    beforeEach(() => videoNoteLocationItem.setValue('journal'));

    test('groups the moments of a video, and names their own blocks', async () => {
      const first = await note(1, { title: 'A [b] talk' });
      const second = await note(2, { title: 'A [b] talk' });
      await note(3, { url: URL_B, title: 'Other' });

      expect(graph.read(today())).toEqual([
        [`[A \\[b\\] talk](${URL_A})`, at(1), at(2)],
        [`[Other](${URL_B})`, at(3, URL_B)],
      ]);
      const [group] = graph.findPage(today())!.blocks;
      expect([first.uuid, second.uuid]).toEqual(group.children.map((b) => b.uuid));
      expect(first.page).toBe(today());
      expect(graph.client.createPage).not.toHaveBeenCalled();
    });

    test('quick presses make one group', async () => {
      await Promise.all([note(1), note(2), note(2)]);
      expect(graph.read(today())).toEqual([[`[A talk](${URL_A})`, at(1), at(2)]]);
    });

    test('a moment that is on the page of the video is not written again', async () => {
      await videoNoteLocationItem.setValue('videoPage');
      const first = await note(1);
      await videoNoteLocationItem.setValue('journal');
      expect(await note(1)).toEqual(first);
      expect(graph.read(today())).toEqual([refTo('A talk')]);
    });
  });

  describe('the timeline', () => {
    test('is empty for a video without notes', async () => {
      expect(await videoTimeline(URL_A)).toEqual([]);
    });

    test('has the moments by time, with their notes', async () => {
      const second = await note(20);
      const first = await note(10);
      await addVideoNote(first.uuid, ' one ');
      await addVideoNote(first.uuid, 'two\nlines');
      expect(await videoTimeline('https://youtu.be/videoAAAAAA?t=5')).toEqual([
        { uuid: first.uuid, seconds: 10, notes: ['one', 'two lines'] },
        { uuid: second.uuid, seconds: 20, notes: [] },
      ]);
    });

    test('reads links written by hand, and nothing else', async () => {
      const page = graph.addPage('Mine');
      const add = (text: string, more?: Partial<Block>) => graph.addBlock(page.blocks, text, more);
      add('TODO [03:15](https://youtu.be/videoAAAAAA?t=3m15s) after **the** link\nid:: 1-2');
      add('[1:02:03](https://youtu.be/videoAAAAAA?t=1h2m3s)');
      add(`[0:07](${URL_A}&t=7.5)`);
      add(`[00:08](${URL_A}&t=8s) same page`, {
        children: [
          { uuid: 'nested', text: `[00:09](${URL_A}&t=9)`, children: [] },
          { uuid: 'props', text: 'collapsed:: true', children: [] },
        ],
      });
      // A clip of the page, another video, another time format, not a link.
      add(`[A talk](${URL_A})`);
      add(`[A talk](${URL_A}&t=30s)`);
      add(`#[[Clip]] [A talk](${URL_A}&t=30)`);
      add(`[00:01](${URL_A}A&t=1)`);
      add(`[00:01](${URL_A}&t=soon)`);
      add(`${URL_A}&t=2`);

      const timeline = await videoTimeline(URL_A);
      expect(timeline.map(({ seconds, notes }) => [seconds, notes])).toEqual([
        [7, []],
        [8, ['same page']],
        [9, []],
        [195, ['after the link']],
        [3723, []],
      ]);
    });

    test('keeps the order of the graph for one time', async () => {
      const page = graph.addPage('Mine');
      for (const text of ['first', 'second']) {
        graph.addBlock(page.blocks, `${at(5)} ${text}`);
      }
      expect((await videoTimeline(URL_A)).flatMap((m) => m.notes)).toEqual(['first', 'second']);
    });

    test('tells the parts of a Bilibili video apart', async () => {
      const url = 'https://www.bilibili.com/video/BV1xx411c7mD';
      await note(1, { url, title: 'Part 1' });
      await note(2, { url: `${url}?p=2`, title: 'Part 2' });
      expect((await videoTimeline(url)).map((m) => m.seconds)).toEqual([1]);
      expect((await videoTimeline(`${url}?p=2`)).map((m) => m.seconds)).toEqual([2]);
    });

    test('says what Logseq answered when it cannot be read', async () => {
      graph.client.datascriptQuery.mockResolvedValueOnce({ error: 'no graph open' });
      await expect(videoTimeline(URL_A)).rejects.toThrow('no graph open');
      graph.client.datascriptQuery.mockResolvedValueOnce(null);
      await expect(videoTimeline(URL_A)).rejects.toThrow(/Unexpected error/);
    });
  });

  describe('a note', () => {
    test('is a new last block, whatever is there', async () => {
      const { uuid } = await note(1);
      await Promise.all(['a', 'b', '- c'].map((text) => addVideoNote(uuid, text)));
      expect(graph.read('A talk')![1]).toEqual([at(1), 'a', 'b', '\\- c']);
    });

    test('that is blank writes nothing', async () => {
      await addVideoNote('any', ' \n ');
      expect(graph.client.getBlockViaUuid).not.toHaveBeenCalled();
    });

    test('of a moment that is gone is refused', async () => {
      await expect(addVideoNote('gone', 'text')).rejects.toThrow('This time is gone from Logseq');
      expect(graph.client.insertChildBlock).not.toHaveBeenCalled();
    });
  });

  test('refuses a page that is not a video', async () => {
    const url = 'https://example.com/"] [?e';
    await expect(note(1, { url })).rejects.toThrow('No video to note on this page.');
    await expect(videoTimeline(url)).rejects.toThrow('No video to note on this page.');
    expect(graph.client.datascriptQuery).not.toHaveBeenCalled();
  });

  test('fails with what Logseq answered when the moment is refused', async () => {
    graph.client.appendBlock.mockResolvedValue({ error: 'read-only graph' });
    await expect(note(1)).rejects.toThrow('read-only graph');
    expect(await lastNotedMomentItem.getValue()).toBeNull();
  });
});

describe('a DB graph', () => {
  let graph: ReturnType<typeof makeGraph>;
  beforeEach(() => {
    fakeBrowser.reset();
    graph = makeGraph('db');
    current.service = new LogseqDBService();
    Object.assign(current.service.client, graph.client);
  });

  test('the values of properties are no notes', async () => {
    const { uuid } = await note(1);
    const block = graph.findPage('A talk')!.blocks[1];
    graph.addBlock(block.children, 'a value', {
      extra: { ':logseq.property/created-from-property': { id: 7 } },
    });
    graph.addBlock(block.children, 'a note');
    expect(await videoTimeline(URL_A)).toEqual([{ uuid, seconds: 1, notes: ['a note'] }]);
  });

  test('notes show the names of the pages they link to', async () => {
    graph.addPage('Some page');
    const { uuid } = await note(1);
    await addVideoNote(uuid, 'see [[Some page]]');
    expect((await videoTimeline(URL_A))[0].notes).toEqual(['see Some page']);
  });

  test('restores the page of the video when it was deleted', async () => {
    await note(1);
    graph.findPage('A talk')!.deleted = true;
    expect(await videoTimeline(URL_A)).toEqual([]);
    await note(2);
    expect(graph.client.restorePage).toHaveBeenCalledTimes(1);
    expect(graph.read('A talk')).toEqual([`{{video ${URL_A}}}`, at(1), at(2)]);
  });
});
