/**
 * Runs the real background entrypoint against fakeBrowser and talks to it with
 * the real webext-core client, so message names and payloads are checked on both
 * ends. Only the Logseq service is faked.
 */
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { sendMessage } from '@/types/messaging';
import { bytesToBase64 } from '@/utils/image-bytes';
import { saveImagesToLogseqItem } from '@/utils/storage';
import {
  CannotConnectWithLogseq,
  LogseqError,
  LogseqVersionIsLower,
  TokenNotCurrect,
} from './logseq/error';

const service = vi.hoisted(() => ({
  // Like the file graph service: the clip goes to the client's appendBlock.
  clipBlocks: vi.fn(async (page: string, root: { content: string }) => ({
    rootUuid: (await service.client.appendBlock(page, root.content))?.uuid ?? 'root',
  })),
  getGraph: vi.fn(async () => 'test graph'),
  changeBlockMarker: vi.fn(),
  blocksWith: vi.fn(async (): Promise<unknown[]> => []),
  openPage: vi.fn(async (name: string) => ({ name, ref: name, journal: false })),
  readBlock: vi.fn(async (): Promise<unknown> => ({ texts: [], hasChildren: false })),
  insertChildBlock: vi.fn(async () => ({ uuid: 'note' })),
  recall: vi.fn(),
  search: vi.fn(),
  urlSearch: vi.fn(),
  imageAssetLimit: 1_000_000,
  saveImageAsset: vi.fn(async (image: { name: string; ext: string }) => ({
    kind: 'path' as const,
    path: `../assets/${image.name}.${image.ext}`,
  })),
  client: {
    getUserConfig: vi.fn(),
    appendBlock: vi.fn(),
    getBlockViaUuid: vi.fn(),
    getPageBlocksTree: vi.fn(async (): Promise<unknown> => null),
  },
}));

vi.mock('./logseq/tool', () => ({
  getLogseqService: async () => service,
}));

import background from './index';
import {
  clearClipErrorBadges,
  hasClipErrorBadge,
  showClipErrorBadge,
  showSidebarHint,
} from './clip-error-badge';

beforeAll(() => {
  fakeBrowser.reset();
  // fakeBrowser does not implement these events; the handlers are not under test.
  vi.spyOn(fakeBrowser.contextMenus, 'create').mockImplementation(() => 0);
  vi.spyOn(fakeBrowser.contextMenus.onClicked, 'addListener').mockImplementation(
    () => {},
  );
  vi.spyOn(fakeBrowser.commands.onCommand, 'addListener').mockImplementation(
    () => {},
  );
  // webext-core allows one listener per message type per context, so register
  // the background exactly once.
  background.main();
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('logseq:changeBlockMarker', () => {
  test('round-trips a successful change and returns the new marker', async () => {
    service.changeBlockMarker.mockResolvedValue({
      type: 'change-block-marker-result',
      uuid: 'u1',
      status: 'success',
      marker: 'DONE',
    });

    const result = await sendMessage('logseq:changeBlockMarker', {
      uuid: 'u1',
      marker: 'DONE',
    });

    expect(service.changeBlockMarker).toHaveBeenCalledWith('u1', 'DONE');
    expect(result).toMatchObject({
      type: 'change-block-marker-result',
      uuid: 'u1',
      status: 'success',
      marker: 'DONE',
    });
  });

  test('reports a failure from the service instead of claiming success', async () => {
    service.changeBlockMarker.mockResolvedValue({
      type: 'change-block-marker-result',
      uuid: 'u2',
      status: 'failed',
      msg: 'Not support scheduled task.',
    });

    const result = await sendMessage('logseq:changeBlockMarker', {
      uuid: 'u2',
      marker: 'DONE',
    });

    expect(result.status).toBe('failed');
    expect(result.msg).toBe('Not support scheduled task.');
  });

  test('does not need an active tab (the browser sidebar has none)', async () => {
    service.changeBlockMarker.mockResolvedValue({
      type: 'change-block-marker-result',
      uuid: 'u3',
      status: 'success',
      marker: 'TODO',
    });

    const result = await sendMessage('logseq:changeBlockMarker', {
      uuid: 'u3',
      marker: 'TODO',
    });

    expect(result.status).toBe('success');
  });
});

describe('service errors reach the sender with a readable message', () => {
  test('LogseqVersionIsLower', async () => {
    service.search.mockRejectedValue(new LogseqError(LogseqVersionIsLower));

    const err = await sendMessage('logseq:search', 'q').catch((e) => e);

    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe(LogseqVersionIsLower.msg);
  });

  test('CannotConnectWithLogseq', async () => {
    service.urlSearch.mockRejectedValue(new LogseqError(CannotConnectWithLogseq));

    const err = await sendMessage('logseq:urlSearch', {
      url: 'https://example.com/',
    }).catch((e) => e);

    expect(err.message).toBe(CannotConnectWithLogseq.msg);
  });
});

describe('the notes of a video', () => {
  const url = 'https://www.youtube.com/watch?v=videoAAAAAA';
  const link = `[03:15](${url}&t=195)`;

  test('logseq:noteVideoMoment writes the moment and answers with its block', async () => {
    service.client.getUserConfig.mockResolvedValue({ preferredDateFormat: 'yyyy-MM-dd' });
    service.client.appendBlock.mockImplementation(async (_page, content) => ({ uuid: content }));

    const noted = await sendMessage('logseq:noteVideoMoment', {
      url: `${url}&list=PL1`,
      title: 'A talk',
      seconds: 195,
    });

    expect(noted).toEqual({ url, seconds: 195, uuid: link, page: 'A talk' });
  });

  test('logseq:videoTimeline reads the moments', async () => {
    service.blocksWith.mockResolvedValueOnce([
      { text: link, page: { name: 'A talk', ref: 'A talk', journal: false } },
    ]);
    service.client.getPageBlocksTree.mockResolvedValueOnce([
      { uuid: 'm1', content: link, children: [{ uuid: 'n1', content: 'a note' }] },
    ]);

    expect(await sendMessage('logseq:videoTimeline', { url })).toEqual([
      { uuid: 'm1', seconds: 195, notes: ['a note'] },
    ]);
  });

  test('logseq:videoTimeline rejects with a readable message', async () => {
    service.blocksWith.mockRejectedValueOnce(new LogseqError(CannotConnectWithLogseq));

    const err = await sendMessage('logseq:videoTimeline', { url }).catch((e) => e);

    expect(err.message).toBe(CannotConnectWithLogseq.msg);
  });

  test('logseq:addVideoNote adds a block below the moment', async () => {
    await sendMessage('logseq:addVideoNote', { uuid: 'm1', note: 'a note' });

    expect(service.insertChildBlock).toHaveBeenCalledWith('m1', 'a note');
  });

  test('logseq:addVideoNote rejects when the moment is gone', async () => {
    service.readBlock.mockResolvedValueOnce(null);

    const err = await sendMessage('logseq:addVideoNote', { uuid: 'm1', note: 'x' }).catch(
      (e) => e,
    );

    expect(err.message).toBe('This time is gone from Logseq, so the note was not saved.');
    expect(service.insertChildBlock).not.toHaveBeenCalled();
  });
});

describe('logseq:clipPage', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(fakeBrowser.tabs.query).mockRestore();
  });

  // Issue #77: a cljs-time `:journal/page-title-format` such as "MMMM D, YYYY"
  // made date-fns throw, so nothing was ever clipped.
  test.each([
    ['MMMM D, YYYY', 'October 23, 2026'],
    ['MMM do, yyyy', 'Oct 23rd, 2026'],
    ['yyyy-MM-dd', '2026-10-23'],
    ['EEE, dd.MM.yyyy', 'Fri, 23.10.2026'],
  ])('appends to the journal named by %s', async (preferredDateFormat, journal) => {
    // Faking setTimeout keeps the debounced badge search from firing after the test.
    vi.useFakeTimers({
      now: new Date(2026, 9, 23, 12, 0, 0),
      toFake: ['Date', 'setTimeout', 'clearTimeout'],
    });
    // fakeBrowser has no window to hold a tab, so serve the active tab directly.
    vi.spyOn(fakeBrowser.tabs, 'query').mockResolvedValue([
      { id: 1, url: 'https://example.com/', title: 'Example' } as any,
    ]);
    service.client.getUserConfig.mockResolvedValue({ preferredDateFormat });

    await sendMessage('logseq:clipPage', undefined);

    expect(service.client.appendBlock).toHaveBeenCalledTimes(1);
    expect(service.client.appendBlock.mock.calls[0][0]).toBe(journal);
  });

  describe('the tab it clips', () => {
    const activeTab = { id: 1, url: 'https://active.example/', title: 'Active Page' };
    const besideTab = { id: 7, url: 'https://beside.example/post', title: 'Beside Page' };

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      vi.spyOn(fakeBrowser.tabs, 'query').mockResolvedValue([activeTab as any]);
      vi.spyOn(fakeBrowser.tabs, 'get').mockImplementation(async (tabId: number) => {
        if (tabId !== besideTab.id) throw new Error(`No tab with id: ${tabId}`);
        return besideTab as any;
      });
      service.client.getUserConfig.mockResolvedValue({ preferredDateFormat: 'yyyy-MM-dd' });
      service.client.appendBlock.mockResolvedValue(undefined);
    });

    afterEach(() => {
      vi.mocked(fakeBrowser.tabs.get).mockRestore();
    });

    const clippedBlock = () => service.client.appendBlock.mock.calls[0][1] as string;

    test('with a templateId, clips with that template', async () => {
      await sendMessage('logseq:clipPage', { templateId: 'task' });

      expect(clippedBlock()).toBe('TODO [Active Page](https://active.example/)');
    });

    test('with a tabId (the browser sidebar), the page in that tab', async () => {
      await sendMessage('logseq:clipPage', { tabId: besideTab.id });

      expect(fakeBrowser.tabs.get).toHaveBeenCalledWith(besideTab.id);
      expect(service.client.appendBlock).toHaveBeenCalledTimes(1);
      expect(clippedBlock()).toContain(`[${besideTab.title}](${besideTab.url})`);
      expect(clippedBlock()).not.toContain(activeTab.url);
    });

    test('without one (the page clip of the content script), the active tab of the current window', async () => {
      await sendMessage('logseq:clipPage', undefined);

      expect(fakeBrowser.tabs.get).not.toHaveBeenCalled();
      expect(service.client.appendBlock).toHaveBeenCalledTimes(1);
      expect(clippedBlock()).toContain(`[${activeTab.title}](${activeTab.url})`);
    });

    test('rejects, clipping nothing, when the tab is gone', async () => {
      const err = await sendMessage('logseq:clipPage', { tabId: 99 }).catch((e) => e);

      expect(err).toBeInstanceOf(Error);
      expect(service.client.appendBlock).not.toHaveBeenCalled();
    });
  });

  // Issue #48: the sender (sidebar, content script) shows why nothing was clipped.
  describe('rejects with a readable message when nothing was clipped', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      vi.spyOn(fakeBrowser.tabs, 'query').mockResolvedValue([
        { id: 1, url: 'https://example.com/', title: 'Example' } as any,
      ]);
    });

    test('Logseq cannot be reached (the client returns an error object)', async () => {
      service.client.getUserConfig.mockResolvedValue(CannotConnectWithLogseq);

      const err = await sendMessage('logseq:clipPage', undefined).catch((e) => e);

      expect(err.message).toBe(CannotConnectWithLogseq.msg);
      expect(service.client.appendBlock).not.toHaveBeenCalled();
    });

    test('appending the block fails', async () => {
      service.client.getUserConfig.mockResolvedValue({ preferredDateFormat: 'yyyy-MM-dd' });
      service.client.appendBlock.mockRejectedValue(new LogseqError(TokenNotCurrect));

      const err = await sendMessage('logseq:clipWithSelection', 'text').catch((e) => e);

      expect(err.message).toBe(TokenNotCurrect.msg);
    });
  });
});

describe('logseq:clipWithSelection', () => {
  const otherTab = {
    id: 9,
    url: 'https://other.example/',
    title: 'Other Page',
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // The active tab of the current window is not the clipped page (focus has
    // moved to another window).
    vi.spyOn(fakeBrowser.tabs, 'query').mockResolvedValue([otherTab as any]);
    service.client.getUserConfig.mockResolvedValue({ preferredDateFormat: 'yyyy-MM-dd' });
    service.client.appendBlock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(fakeBrowser.tabs.query).mockRestore();
  });

  const clippedBlock = () => service.client.appendBlock.mock.calls[0][1] as string;

  test("a content script's message clips its own tab, not the active tab", async () => {
    // fakeBrowser sends with an empty sender; a content script's carries its tab.
    const pageTab = { id: 3, url: 'https://clipped.example/post', title: 'Clipped Page' };
    const send = vi
      .spyOn(fakeBrowser.runtime, 'sendMessage')
      .mockImplementationOnce(async (message: any) => {
        const res = await fakeBrowser.runtime.onMessage.trigger(message, {
          tab: pageTab,
        } as any);
        return res.find((r: unknown) => !!r);
      });

    await sendMessage('logseq:clipWithSelection', 'the selection').finally(() =>
      send.mockRestore(),
    );

    expect(service.client.appendBlock).toHaveBeenCalledTimes(1);
    expect(clippedBlock()).toContain('the selection');
    expect(clippedBlock()).toContain('[Clipped Page](https://clipped.example/post)');
    expect(clippedBlock()).not.toContain(otherTab.url);
  });

  test('with a templateId, clips the selection with that template', async () => {
    await sendMessage('logseq:clipWithSelection', {
      text: 'the selection',
      templateId: 'task',
    });

    // The Task template nests the selection under the task.
    expect(service.clipBlocks).toHaveBeenCalledTimes(1);
    expect(service.clipBlocks.mock.calls[0][1]).toEqual({
      content: 'TODO [Other Page](https://other.example/)',
      children: [{ content: 'the selection', children: [] }],
    });
  });

  test('without a sender tab, clips the active tab of the current window', async () => {
    await sendMessage('logseq:clipWithSelection', 'the selection');

    expect(service.client.appendBlock).toHaveBeenCalledTimes(1);
    expect(clippedBlock()).toContain(`[${otherTab.title}](${otherTab.url})`);
  });
});

describe('clip results and notes', () => {
  const tab = { id: 1, url: 'https://example.com/post', title: 'Post' };

  beforeEach(() => {
    vi.spyOn(fakeBrowser.tabs, 'query').mockResolvedValue([tab as any]);
    service.client.getUserConfig.mockResolvedValue({ preferredDateFormat: 'yyyy-MM-dd' });
    service.client.appendBlock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.mocked(fakeBrowser.tabs.query).mockRestore();
  });

  test.each([
    ['logseq:clipPage', undefined],
    ['logseq:clipWithSelection', 'a quote'],
  ] as const)('%s resolves with the clip', async (type, data) => {
    const result = await sendMessage(type as any, data as any);

    expect(result).toEqual({
      templateId: expect.any(String),
      page: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      graph: 'test graph',
      rootUuid: 'root',
    });
  });

  test('the note of the picker panel reaches the template', async () => {
    await templates.setValue([
      { id: 'n', name: 'N', content: '[{{title}}]({{url}})\n{{note}}\n{{content}}' },
    ]);
    await sendMessage('logseq:clipWithSelection', {
      text: 'a quote',
      templateId: 'n',
      note: 'my [[note]]',
    });
    expect(service.client.appendBlock.mock.calls.at(-1)![1]).toBe(
      '[Post](https://example.com/post)\nmy [[note]]\na quote',
    );

    await sendMessage('logseq:clipPage', { templateId: 'n', note: 'page note' });
    expect(service.client.appendBlock.mock.calls.at(-1)![1]).toBe(
      '[Post](https://example.com/post)\npage note',
    );
  });

  test('reports the block that holds the note', async () => {
    await templates.setValue([
      { id: 'default', name: 'Clip', content: '#[[Clip]] [{{title}}]({{url}})\n{{content}}' },
    ]);
    service.clipBlocks.mockResolvedValueOnce({ rootUuid: 'r', noteUuid: 'n-1' } as any);
    const result: any = await sendMessage('logseq:clipPage', { note: 'hello' });
    expect(result.noteBlockUuid).toBe('n-1');
    // The fallback child is a block of its own, built-in Clip has no `{{note}}`.
    expect((service.clipBlocks.mock.calls.at(-1)![1] as any).children).toEqual([
      { content: 'hello', children: [], note: true },
    ]);
  });
});

describe('"Save images to Logseq" asks the tab the clip came from', () => {
  const pageTab = { id: 3, url: 'https://media.lan.example/titles/347', title: 'Title 347' };
  const imageUrl = 'https://media.lan.example/api/titles/347/backdrop';
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

  beforeEach(async () => {
    await saveImagesToLogseqItem.setValue(true);
    await templates.setValue([{ id: 'flat', name: 'Flat', content: '{{content}}' }]);
    service.client.getUserConfig.mockResolvedValue({ preferredDateFormat: 'yyyy-MM-dd' });
    service.client.appendBlock.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await saveImagesToLogseqItem.setValue(false);
  });

  test('a clip from a content script stores the image its page gives', async () => {
    const toTab = vi.spyOn(fakeBrowser.tabs, 'sendMessage').mockResolvedValue({
      res: { base64: bytesToBase64(PNG), contentType: 'image/png' },
    } as any);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const send = vi
      .spyOn(fakeBrowser.runtime, 'sendMessage')
      .mockImplementationOnce(async (message: any) => {
        const res = await fakeBrowser.runtime.onMessage.trigger(message, { tab: pageTab } as any);
        return res.find((r: unknown) => !!r);
      });

    await sendMessage('logseq:clipWithSelection', `![Backdrop](${imageUrl})`).finally(() =>
      send.mockRestore(),
    );
    const asked = [...toTab.mock.calls];
    const downloads = fetchSpy.mock.calls.length;
    toTab.mockRestore();
    fetchSpy.mockRestore();

    expect(asked).toEqual([
      [
        3,
        expect.objectContaining({ type: 'content:fetchImage', data: { url: imageUrl, pageUrl: pageTab.url } }),
        { frameId: 0 },
      ],
    ]);
    expect(downloads).toBe(0);
    expect(service.saveImageAsset).toHaveBeenCalledWith(
      { bytes: PNG, ext: 'png', name: 'backdrop' },
      'Backdrop',
    );
    expect(service.client.appendBlock.mock.calls.at(-1)![1]).toBe(
      '![Backdrop](../assets/backdrop.png)',
    );
  });

  test('an image of a frame inside the page is never asked of the tab', async () => {
    const toTab = vi.spyOn(fakeBrowser.tabs, 'sendMessage');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(PNG, { headers: { 'Content-Type': 'image/png' } }));
    const frameImage = 'https://frame.example/pic.png';
    const send = vi
      .spyOn(fakeBrowser.runtime, 'sendMessage')
      .mockImplementationOnce(async (message: any) => {
        const res = await fakeBrowser.runtime.onMessage.trigger(message, { tab: pageTab } as any);
        return res.find((r: unknown) => !!r);
      });

    await sendMessage('logseq:clipWithSelection', {
      text: `![](${frameImage})`,
      subframe: true,
    }).finally(() => send.mockRestore());
    const asked = toTab.mock.calls.length;
    const downloads = fetchSpy.mock.calls.map(([url, init]) => [url, (init as RequestInit)?.credentials]);
    toTab.mockRestore();
    fetchSpy.mockRestore();

    expect(asked).toBe(0);
    // The background's own download: no cookies.
    expect(downloads).toEqual([[frameImage, 'omit']]);
    expect(service.client.appendBlock.mock.calls.at(-1)![1]).toBe('![](../assets/pic.png)');
  });
});

describe('a tab that navigates', () => {
  const action = {
    setBadgeText: vi.fn(),
    setBadgeBackgroundColor: vi.fn(),
    setTitle: vi.fn(),
  };

  beforeEach(() => {
    for (const fn of Object.values(action)) fn.mockResolvedValue(undefined);
    (fakeBrowser as any).action = action;
    vi.spyOn(fakeBrowser.runtime, 'getManifest').mockReturnValue({
      name: 'Logseq Copilot',
      action: { default_title: 'Logseq Copilot' },
    } as any);
  });

  afterEach(async () => {
    await clearClipErrorBadges();
  });

  const navigate = async (tabId: number) => {
    await fakeBrowser.tabs.onUpdated.trigger(
      tabId,
      { url: 'https://example.com/next' },
      { id: tabId, active: false } as Browser.tabs.Tab,
    );
  };

  test('loses the "sidebar cannot open here" hint', async () => {
    await showSidebarHint(41, "Logseq Copilot can't open on this page");

    await navigate(41);

    await vi.waitFor(() => expect(hasClipErrorBadge(41)).toBe(false));
  });

  test('keeps a clip error badge until the next successful clip', async () => {
    await showClipErrorBadge(42, 'Cannot connect to Logseq');

    await navigate(42);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(hasClipErrorBadge(42)).toBe(true);
  });
});

describe('the in-page sidebar when the browser starts', () => {
  const isOpen = async () =>
    (await fakeBrowser.storage.local.get('inPageSidebarOpen')).inPageSidebarOpen;

  test('closes, as it always has, when not pinned', async () => {
    await fakeBrowser.storage.local.set({ inPageSidebarOpen: true, inPageSidebarPinned: false });

    await fakeBrowser.runtime.onStartup.trigger();

    await vi.waitFor(async () => expect(await isOpen()).toBe(false));
  });

  test('stays open when pinned', async () => {
    await fakeBrowser.storage.local.set({ inPageSidebarOpen: true, inPageSidebarPinned: true });

    await fakeBrowser.runtime.onStartup.trigger();
    // The event does not wait for what the listener starts.
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(await isOpen()).toBe(true);
  });
});
