import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing';

// logseq:urlSearch (what Logseq has about the page) and content:hasSelection
// (asked as the page or focus changes) have mocks of their own, so the counts
// of the other messages stay those of the user's actions.
const sendMessage = vi.fn();
const urlSearch = vi.fn();
const hasSelection = vi.fn();
vi.mock('@/types/messaging', () => ({
  sendMessage: (type: string, ...args: unknown[]) =>
    type === 'logseq:urlSearch'
      ? urlSearch(...args)
      : type === 'content:hasSelection'
      ? hasSelection(...args)
      : sendMessage(type, ...args),
}));

import App from './App';
import { DONE_MS } from '@/hooks/use-clip-actions';
import log from '@/utils/logger';
import type { HighlightData, TextHighlightData } from '@/types/highlight';
import type { LogseqBlockType, LogseqSearchResult } from '@/types/logseqBlock';
import { lastNotedMomentItem } from '@/utils/storage';

const WINDOW_ID = 10;

const GRAPH = 'my notes';

const logseqBlock = (
  uuid: string,
  html: string,
  overrides: Partial<LogseqBlockType> = {},
): LogseqBlockType => ({
  uuid,
  html,
  page: { id: 1, name: 'reading', originalName: 'Reading', uuid: 'p1' },
  content: html,
  format: 'markdown',
  marker: '',
  priority: '',
  ...overrides,
});

const answer = (blocks: LogseqBlockType[] = []) => ({
  status: 200,
  msg: '',
  response: { graph: GRAPH, pages: [], blocks } as LogseqSearchResult,
});

/** Logseq has `blocks` about every page. */
const logseqHas = (blocks: LogseqBlockType[]) =>
  urlSearch.mockResolvedValue(answer(blocks));

/**
 * A user's click (happy-dom events are not trusted) on a link itself: happy-dom
 * follows a link clicked through a child even when its default is prevented.
 * Returns whether the default was prevented.
 */
const userClick = (target: Element) => {
  const event = new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  Object.defineProperty(event, 'isTrusted', { value: true });
  act(() => {
    target.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

const makeTab = (overrides: Partial<Browser.tabs.Tab> = {}): Browser.tabs.Tab =>
  ({
    id: 1,
    windowId: WINDOW_ID,
    active: true,
    index: 0,
    title: 'Page one',
    url: 'https://one.example/page',
    ...overrides,
  } as Browser.tabs.Tab);

const highlight = (
  id: string,
  overrides: Partial<TextHighlightData> = {},
): TextHighlightData => ({
  id,
  url: 'https://one.example/page',
  title: 'Page one',
  hostname: 'one.example',
  range: {
    startContainerXPath: '/html/body[1]/p[1]',
    endContainerXPath: '/html/body[1]/p[1]',
    startOffset: 0,
    endOffset: 5,
    textContent: `text of ${id}`,
  },
  createdAt: Date.now(),
  lastAccessedAt: Date.now(),
  ...overrides,
});

const seed = (items: HighlightData[]) =>
  fakeBrowser.storage.local.set({ highlights: items });

const stored = async (): Promise<HighlightData[]> =>
  ((await fakeBrowser.storage.local.get('highlights')).highlights ??
    []) as HighlightData[];

const changeStorage = (items: HighlightData[]) =>
  act(async () => {
    await seed(items);
  });

const switchTo = (tabId: number) =>
  act(async () => {
    await fakeBrowser.tabs.onActivated.trigger({ tabId, windowId: WINDOW_ID });
  });

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

const text = (value: string) => screen.queryByText(value);
const notice = () => screen.queryByRole('status')?.textContent ?? null;

describe('sidepanel App', () => {
  let tabs: Record<number, Browser.tabs.Tab>;
  let query: MockInstance<typeof browser.tabs.query>;

  beforeEach(() => {
    cleanup();
    fakeBrowser.reset();
    sendMessage.mockReset();
    sendMessage.mockResolvedValue(true);
    urlSearch.mockReset();
    urlSearch.mockResolvedValue(answer());
    hasSelection.mockReset();
    hasSelection.mockResolvedValue(false);
    vi.spyOn(log, 'warn').mockImplementation(() => {});
    vi.spyOn(log, 'error').mockImplementation(() => {});

    tabs = {
      1: makeTab(),
      2: makeTab({
        id: 2,
        title: 'Page two',
        url: 'https://two.example/article',
      }),
    };
    vi.spyOn(browser.windows, 'getCurrent').mockImplementation(
      async () =>
        ({
          id: WINDOW_ID,
        } as Browser.windows.Window),
    );
    query = vi
      .spyOn(browser.tabs, 'query')
      .mockImplementation(async () => [tabs[1]]);
    vi.spyOn(browser.tabs, 'get').mockImplementation(
      async (tabId: number) => tabs[tabId],
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe('the list', () => {
    it('lists the highlights of the page in the active tab, and only those', async () => {
      await seed([
        highlight('a'),
        highlight('b'),
        highlight('elsewhere', {
          url: 'https://two.example/article',
          hostname: 'two.example',
        }),
        // The same page by another address is another page.
        highlight('other-hash', { url: 'https://one.example/page#intro' }),
        highlight('other-scheme', { url: 'http://one.example/page' }),
      ]);

      render(<App />);

      expect(await screen.findByText('text of a')).not.toBeNull();
      expect(text('text of b')).not.toBeNull();
      expect(text('text of elsewhere')).toBeNull();
      expect(text('text of other-hash')).toBeNull();
      expect(text('text of other-scheme')).toBeNull();
    });

    it('shows nothing while the tab and its highlights are being read', async () => {
      const reading = deferred<Browser.tabs.Tab[]>();
      query.mockImplementation(() => reading.promise);
      await seed([highlight('a')]);

      render(<App />);
      expect(screen.getByRole('main').textContent).toBe('');

      reading.resolve([tabs[1]]);
      expect(await screen.findByText('text of a')).not.toBeNull();
    });

    it('says so when neither the page nor Logseq has anything', async () => {
      await seed([
        highlight('elsewhere', { url: 'https://two.example/article' }),
      ]);

      render(<App />);

      expect(
        await screen.findByText('Nothing for this page yet'),
      ).not.toBeNull();
    });

    it('says so on a page that cannot have highlights, and does not search it', async () => {
      tabs[1] = makeTab({ url: 'chrome://extensions', title: 'Extensions' });
      query.mockImplementation(async () => [tabs[1]]);
      await seed([highlight('a', { url: 'chrome://extensions' })]);

      render(<App />);

      expect(
        await screen.findByText('Not available on this page'),
      ).not.toBeNull();
      expect(text('text of a')).toBeNull();
      expect(urlSearch).not.toHaveBeenCalled();
    });

    it('says so when there is no tab', async () => {
      query.mockImplementation(async () => []);

      render(<App />);

      expect(
        await screen.findByText('Not available on this page'),
      ).not.toBeNull();
    });
  });

  describe('following changes', () => {
    it('shows highlights added and deleted elsewhere while it is open', async () => {
      await seed([highlight('a')]);
      render(<App />);
      await screen.findByText('text of a');

      await changeStorage([highlight('a'), highlight('b')]);
      expect(await screen.findByText('text of b')).not.toBeNull();

      await changeStorage([highlight('b')]);
      await waitFor(() => expect(text('text of a')).toBeNull());
      expect(text('text of b')).not.toBeNull();
    });

    it('shows a note changed elsewhere', async () => {
      await seed([highlight('a')]);
      render(<App />);
      await screen.findByText('text of a');

      await changeStorage([highlight('a', { note: 'written elsewhere' })]);

      expect(await screen.findByText('written elsewhere')).not.toBeNull();
    });

    it('is not moved by highlights of other pages', async () => {
      await seed([highlight('a')]);
      render(<App />);
      await screen.findByText('text of a');

      await changeStorage([
        highlight('a'),
        highlight('elsewhere', { url: 'https://two.example/article' }),
      ]);

      expect(text('text of elsewhere')).toBeNull();
      expect(text('text of a')).not.toBeNull();
    });

    it('keeps the latest read when an older one finishes last', async () => {
      await seed([highlight('a')]);
      render(<App />);
      await screen.findByText('text of a');

      const slow = deferred<Record<string, unknown>>();
      vi.spyOn(fakeBrowser.storage.local, 'get').mockImplementationOnce(
        () => slow.promise as never,
      );
      await changeStorage([highlight('a'), highlight('b')]);
      await changeStorage([highlight('a'), highlight('b'), highlight('c')]);
      await screen.findByText('text of c');

      // What the slow read saw is out of date by now.
      await act(async () => slow.resolve({ highlights: [highlight('a')] }));

      expect(text('text of c')).not.toBeNull();
      expect(text('text of b')).not.toBeNull();
    });

    it('ignores a slow read for the tab it was switched away from', async () => {
      await seed([
        highlight('a'),
        highlight('b', { url: 'https://two.example/article' }),
      ]);
      render(<App />);
      await screen.findByText('text of a');

      const slow = deferred<Record<string, unknown>>();
      vi.spyOn(fakeBrowser.storage.local, 'get').mockImplementationOnce(
        () => slow.promise as never,
      );
      await changeStorage([
        highlight('a'),
        highlight('a2'),
        highlight('b', { url: 'https://two.example/article' }),
      ]);
      await switchTo(2);
      await screen.findByText('text of b');

      await act(async () =>
        slow.resolve({ highlights: [highlight('a'), highlight('a2')] }),
      );

      expect(text('text of b')).not.toBeNull();
      expect(text('text of a')).toBeNull();
      expect(text('text of a2')).toBeNull();
    });

    it('lists the highlights of the tab the user switches to', async () => {
      await seed([
        highlight('a'),
        highlight('b', { url: 'https://two.example/article' }),
      ]);
      render(<App />);
      await screen.findByText('text of a');

      await switchTo(2);

      expect(await screen.findByText('text of b')).not.toBeNull();
      expect(text('text of a')).toBeNull();
    });

    it('follows the tab to a page that cannot have highlights and back', async () => {
      tabs[2] = makeTab({ id: 2, url: 'about:blank', title: 'Blank' });
      await seed([highlight('a')]);
      render(<App />);
      await screen.findByText('text of a');

      await switchTo(2);
      expect(
        await screen.findByText('Not available on this page'),
      ).not.toBeNull();
      expect(text('text of a')).toBeNull();

      await switchTo(1);
      expect(await screen.findByText('text of a')).not.toBeNull();
    });

    it('lists the highlights of the page the tab navigates to', async () => {
      await seed([
        highlight('a'),
        highlight('next', { url: 'https://one.example/next' }),
      ]);
      render(<App />);
      await screen.findByText('text of a');

      await act(async () => {
        await fakeBrowser.tabs.onUpdated.trigger(
          1,
          { url: 'https://one.example/next' },
          makeTab({ url: 'https://one.example/next' }),
        );
      });

      expect(await screen.findByText('text of next')).not.toBeNull();
      expect(text('text of a')).toBeNull();
    });
  });

  describe('deleting', () => {
    it('deletes a highlight from storage, and from the list', async () => {
      await seed([highlight('a'), highlight('b')]);
      render(<App />);
      await screen.findByText('text of a');

      fireEvent.click(
        screen.getAllByRole('button', { name: 'Delete highlight' })[0],
      );

      await waitFor(() => expect(text('text of a')).toBeNull());
      expect(text('text of b')).not.toBeNull();
      expect((await stored()).map((h) => h.id)).toEqual(['b']);
      // Deleting is not selecting.
      expect(sendMessage).not.toHaveBeenCalled();
    });

    it('does not touch the highlights of other pages', async () => {
      await seed([
        highlight('a'),
        highlight('elsewhere', { url: 'https://two.example/article' }),
      ]);
      render(<App />);
      await screen.findByText('text of a');

      fireEvent.click(screen.getByRole('button', { name: 'Delete highlight' }));

      await waitFor(async () =>
        expect((await stored()).map((h) => h.id)).toEqual(['elsewhere']),
      );
    });

    it('tells the user when the highlight could not be deleted', async () => {
      await seed([highlight('a')]);
      render(<App />);
      await screen.findByText('text of a');
      vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValue(
        new Error('storage is full'),
      );

      fireEvent.click(screen.getByRole('button', { name: 'Delete highlight' }));

      await waitFor(() =>
        expect(notice()).toBe("Couldn't delete the highlight"),
      );
      expect(text('text of a')).not.toBeNull();
    });
  });

  describe('editing a note', () => {
    it('saves a note to storage and shows it', async () => {
      await seed([highlight('a'), highlight('b', { note: 'keep me' })]);
      render(<App />);
      await screen.findByText('text of a');

      fireEvent.click(screen.getAllByRole('button', { name: 'Edit note' })[0]);
      fireEvent.change(screen.getByLabelText('Note'), {
        target: { value: 'my thoughts' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      await waitFor(() => expect(screen.queryByLabelText('Note')).toBeNull());
      expect(screen.getByText('my thoughts')).not.toBeNull();
      const saved = await stored();
      expect(saved.find((h) => h.id === 'a')!.note).toBe('my thoughts');
      expect(saved.find((h) => h.id === 'b')!.note).toBe('keep me');
      expect(notice()).toBeNull();
      // Editing is not selecting.
      expect(sendMessage).not.toHaveBeenCalled();
    });

    it('keeps the editor open and tells the user when the note could not be saved', async () => {
      await seed([highlight('a')]);
      render(<App />);
      await screen.findByText('text of a');
      vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValue(
        new Error('storage is full'),
      );

      fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));
      fireEvent.change(screen.getByLabelText('Note'), {
        target: { value: 'my thoughts' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      await waitFor(() => expect(notice()).toBe("Couldn't save the note"));
      expect((screen.getByLabelText('Note') as HTMLTextAreaElement).value).toBe(
        'my thoughts',
      );
      expect((await stored())[0].note).toBeUndefined();
    });
  });

  describe('jumping to a highlight', () => {
    it('asks the page of the active tab to scroll to it', async () => {
      await seed([highlight('a'), highlight('b')]);
      render(<App />);
      await screen.findByText('text of a');

      fireEvent.click(screen.getByText('text of b'));

      await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
      expect(sendMessage).toHaveBeenCalledWith(
        'content:scrollToHighlight',
        { id: 'b' },
        1,
      );
      expect(notice()).toBeNull();
    });

    it('asks the page of the tab it was switched to', async () => {
      await seed([highlight('b', { url: 'https://two.example/article' })]);
      render(<App />);
      await screen.findByText('Nothing for this page yet');
      await switchTo(2);
      fireEvent.click(await screen.findByText('text of b'));

      await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
      expect(sendMessage).toHaveBeenCalledWith(
        'content:scrollToHighlight',
        { id: 'b' },
        2,
      );
    });

    it('tells the user to reload the page when it cannot be reached', async () => {
      sendMessage.mockRejectedValue(
        new Error(
          'Could not establish connection. Receiving end does not exist.',
        ),
      );
      await seed([highlight('a')]);
      render(<App />);
      fireEvent.click(await screen.findByText('text of a'));

      await waitFor(() =>
        expect(notice()).toBe('Reload the page to jump to highlights'),
      );
      // Nothing else is lost.
      expect(text('text of a')).not.toBeNull();
    });

    it('tells the user when the page does not have the highlight', async () => {
      sendMessage.mockResolvedValue(false);
      await seed([highlight('a')]);
      render(<App />);
      fireEvent.click(await screen.findByText('text of a'));

      await waitFor(() =>
        expect(notice()).toBe("Couldn't find this highlight on the page"),
      );
    });

    it('takes the notice away at the next try, and when the tab changes', async () => {
      sendMessage.mockRejectedValueOnce(new Error('no receiver'));
      await seed([
        highlight('a'),
        highlight('b', { url: 'https://two.example/article' }),
      ]);
      render(<App />);
      fireEvent.click(await screen.findByText('text of a'));
      await waitFor(() => expect(notice()).not.toBeNull());

      fireEvent.click(screen.getByText('text of a'));
      await waitFor(() => expect(notice()).toBeNull());

      sendMessage.mockResolvedValueOnce(false);
      fireEvent.click(screen.getByText('text of a'));
      await waitFor(() => expect(notice()).not.toBeNull());

      await switchTo(2);
      await screen.findByText('text of b');
      expect(notice()).toBeNull();
    });
  });
  describe('clipping', () => {
    const button = (name: string) =>
      screen.getByRole('button', { name }) as HTMLButtonElement;
    const clipCalls = () =>
      sendMessage.mock.calls.filter(([type]) =>
        ['logseq:clipPage', 'content:quickCaptureWithSelection'].includes(type),
      );

    it('clips the page of the tab beside it, naming the tab', async () => {
      sendMessage.mockResolvedValue(undefined);
      render(<App />);
      await screen.findByText('Nothing for this page yet');

      fireEvent.click(button('Clip page'));
      await waitFor(() => expect(clipCalls()).toHaveLength(1));
      await switchTo(2);
      await waitFor(() =>
        expect(urlSearch).toHaveBeenCalledWith({ url: 'https://two.example/article' }),
      );
      fireEvent.click(button('Clip page'));
      await waitFor(() => expect(clipCalls()).toHaveLength(2));

      expect(clipCalls()).toEqual([
        ['logseq:clipPage', { tabId: 1 }],
        ['logseq:clipPage', { tabId: 2 }],
      ]);
    });

    it('asks the page whether it has a selection: at first, for another tab, on focus and when the pointer comes over the buttons', async () => {
      render(<App />);
      await screen.findByText('Nothing for this page yet');

      await waitFor(() => expect(hasSelection).toHaveBeenCalledWith(undefined, 1));
      expect(button('Clip selection').disabled).toBe(true);

      // Selected on the page, then back to the sidebar.
      hasSelection.mockResolvedValue(true);
      act(() => {
        window.dispatchEvent(new Event('focus'));
      });
      await waitFor(() => expect(button('Clip selection').disabled).toBe(false));

      // Cleared on the page; the pointer comes over the buttons first.
      hasSelection.mockResolvedValue(false);
      fireEvent.pointerEnter(button('Clip selection').parentElement!);
      await waitFor(() => expect(button('Clip selection').disabled).toBe(true));

      await switchTo(2);
      await waitFor(() => expect(hasSelection).toHaveBeenLastCalledWith(undefined, 2));
    });

    it('drops an answer about the selection that is no longer the latest', async () => {
      const first = deferred<boolean>();
      hasSelection.mockReturnValueOnce(first.promise).mockResolvedValueOnce(false);
      render(<App />);
      await screen.findByText('Nothing for this page yet');

      act(() => {
        window.dispatchEvent(new Event('focus'));
      });
      await waitFor(() => expect(hasSelection).toHaveBeenCalledTimes(2));
      await act(async () => first.resolve(true));

      expect(button('Clip selection').disabled).toBe(true);
    });

    it('has no selection where the page has no content script', async () => {
      hasSelection.mockRejectedValue(new Error('Receiving end does not exist'));
      hasSelection.mockResolvedValueOnce(true);
      tabs[1] = makeTab({ url: 'chrome://settings/' });
      render(<App />);
      await screen.findByText('Not available on this page');

      act(() => {
        window.dispatchEvent(new Event('focus'));
      });

      expect(hasSelection).not.toHaveBeenCalled();
      expect(button('Clip selection').disabled).toBe(true);
    });

    it("clips the selection through the page's content script, and asks again after", async () => {
      hasSelection.mockResolvedValue(true);
      sendMessage.mockResolvedValue(undefined);
      render(<App />);
      await waitFor(() => expect(button('Clip selection').disabled).toBe(false));
      const asked = hasSelection.mock.calls.length;

      hasSelection.mockResolvedValue(false);
      fireEvent.click(button('Clip selection'));

      await waitFor(() => expect(clipCalls()).toHaveLength(1));
      // Shown here, not in the page.
      expect(clipCalls()[0]).toEqual([
        'content:quickCaptureWithSelection',
        { feedback: 'sender' },
        1,
      ]);
      await waitFor(() => expect(hasSelection.mock.calls.length).toBe(asked + 1));
      // Done for a moment, then off: the selection is gone.
      expect(button('Clip selection').dataset.done).toBe('true');
      await waitFor(() => expect(button('Clip selection').disabled).toBe(true), {
        timeout: DONE_MS + 1000,
      });
    });

    it('shows why a clip failed, under the buttons', async () => {
      sendMessage.mockRejectedValue(new Error('The authorization token is wrong'));
      render(<App />);
      await screen.findByText('Nothing for this page yet');

      fireEvent.click(button('Clip page'));

      expect((await screen.findByRole('alert')).textContent).toBe(
        'The authorization token is wrong',
      );
      expect(button('Clip page').getAttribute('aria-invalid')).toBe('true');
      expect(button('Clip page').disabled).toBe(false);
    });

    it('searches the page again after a clip, keeping what it shows until then', async () => {
      sendMessage.mockResolvedValue(undefined);
      logseqHas([logseqBlock('b1', '<p>an older note</p>')]);
      render(<App />);
      await screen.findByText('an older note');

      const again = deferred<ReturnType<typeof answer>>();
      urlSearch.mockReturnValueOnce(again.promise);
      fireEvent.click(button('Clip page'));

      await waitFor(() => expect(urlSearch).toHaveBeenCalledTimes(2));
      expect(text('an older note')).not.toBeNull();
      await act(async () =>
        again.resolve(
          answer([
            logseqBlock('b1', '<p>an older note</p>'),
            logseqBlock('b2', '<p>the clip</p>'),
          ]),
        ),
      );
      expect(text('the clip')).not.toBeNull();
      expect(urlSearch.mock.calls.map(([data]) => data.url)).toEqual([
        'https://one.example/page',
        'https://one.example/page',
      ]);
    });
  });

  describe('a video', () => {
    const VIDEO = 'https://www.youtube.com/watch?v=abc';
    let entries: { uuid: string; seconds: number; notes: string[] }[];

    beforeEach(() => {
      entries = [{ uuid: 'm1', seconds: 195, notes: ['first note'] }];
      tabs[1] = makeTab({ url: `${VIDEO}&list=PL1` });
      sendMessage.mockImplementation(async (type: string) => {
        if (type === 'content:videoState') return { url: VIDEO, seconds: 1082 };
        if (type === 'logseq:videoTimeline') return entries;
        return true;
      });
    });

    it('is read, noted and moved in the page of the active tab', async () => {
      render(<App />);
      fireEvent.click(await screen.findByRole('button', { name: 'Note 18:02' }));
      expect(sendMessage).toHaveBeenCalledWith('content:noteVideoMoment', undefined, 1);

      fireEvent.click(await screen.findByRole('button', { name: 'Jump to 03:15' }));
      expect(sendMessage).toHaveBeenCalledWith(
        'content:seekVideo',
        { url: VIDEO, seconds: 195 },
        1,
      );
      expect(sendMessage).toHaveBeenCalledWith('logseq:videoTimeline', { url: VIDEO });
    });

    it('goes from the shortcut to a note with the keyboard alone', async () => {
      const focusWindow = vi.spyOn(window, 'focus').mockImplementation(() => {});
      render(<App />);
      await screen.findByText('first note');
      entries = [...entries, { uuid: 'm2', seconds: 1082, notes: [] }];
      await act(async () => {
        await lastNotedMomentItem.setValue({
          url: VIDEO,
          seconds: 1082,
          uuid: 'm2',
          page: 'A talk',
          at: 1,
        });
      });

      const box = screen.getByRole('textbox', { name: 'Note' });
      expect(document.activeElement).toBe(box);
      // The keyboard was with the page.
      expect(focusWindow).toHaveBeenCalledTimes(1);
      fireEvent.change(box, { target: { value: 'typed' } });
      await act(async () => void fireEvent.keyDown(box, { key: 'Enter' }));
      expect(sendMessage).toHaveBeenCalledWith('logseq:addVideoNote', {
        uuid: 'm2',
        note: 'typed',
      });
      await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Note' })).toBeNull());
    });

    it('is not looked for on other pages', async () => {
      tabs[1] = makeTab();
      render(<App />);
      await screen.findByText('Nothing for this page yet');
      expect(sendMessage).not.toHaveBeenCalled();
    });
  });

  describe('searching the graph', () => {
    const box = () =>
      screen.getByRole('searchbox', { name: 'Search Logseq' }) as HTMLInputElement;

    beforeEach(() => {
      sendMessage.mockImplementation(async (type: string, query: unknown) =>
        type === 'logseq:search'
          ? answer([logseqBlock('s1', `<p>found ${query}</p>`)])
          : true,
      );
    });

    it('searches on Enter, and keeps the result while the tab changes, until cleared', async () => {
      logseqHas([logseqBlock('b1', '<p>about the page</p>')]);
      render(<App />);
      await screen.findByText('about the page');

      fireEvent.change(box(), { target: { value: 'books' } });
      fireEvent.submit(box().form!);

      expect(await screen.findByText('found books')).not.toBeNull();
      expect(sendMessage).toHaveBeenCalledWith('logseq:search', 'books');
      expect(screen.queryByRole('region', { name: 'In Logseq' })).toBeNull();

      await switchTo(2);
      await waitFor(() =>
        expect(urlSearch).toHaveBeenCalledWith({ url: 'https://two.example/article' }),
      );
      expect(screen.getByText('found books')).not.toBeNull();
      expect(box().value).toBe('books');
      expect(sendMessage.mock.calls.filter(([type]) => type === 'logseq:search')).toHaveLength(1);

      fireEvent.keyDown(box(), { key: 'Escape' });

      expect(screen.queryByText('found books')).toBeNull();
      expect(screen.getByRole('region', { name: 'In Logseq' })).not.toBeNull();
    });
  });

  describe('what Logseq has about the page', () => {
    const recallPart = () => screen.queryByRole('region', { name: 'In Logseq' });

    it('searches the page of the active tab and shows it under the highlights', async () => {
      logseqHas([logseqBlock('b1', '<p>a note on page one</p>')]);
      await seed([highlight('a')]);

      render(<App />);

      expect(await screen.findByText('a note on page one')).not.toBeNull();
      expect(text('text of a')).not.toBeNull();
      expect(screen.getByRole('separator')).not.toBeNull();
      expect(urlSearch).toHaveBeenCalledWith({ url: 'https://one.example/page' });
      // The graph is named in the header.
      expect(screen.getByRole('link', { name: GRAPH }).getAttribute('href')).toBe(
        'logseq://graph/my%20notes',
      );
    });

    it('searches the tab the user switches to', async () => {
      urlSearch.mockImplementation(async ({ url }: { url: string }) =>
        answer([logseqBlock(url, `<p>about ${new URL(url).hostname}</p>`)]),
      );
      render(<App />);
      await screen.findByText('about one.example');

      await switchTo(2);

      expect(await screen.findByText('about two.example')).not.toBeNull();
      expect(text('about one.example')).toBeNull();
      expect(urlSearch.mock.calls.map(([data]) => data.url)).toEqual([
        'https://one.example/page',
        'https://two.example/article',
      ]);
    });

    it('says why Logseq could not be searched, and searches again on retry', async () => {
      urlSearch.mockResolvedValueOnce({
        status: 500,
        msg: 'Cannot connect to Logseq',
        response: undefined,
      });
      await seed([highlight('a')]);
      render(<App />);

      expect((await screen.findByRole('alert')).textContent).toContain(
        'Cannot connect to Logseq',
      );
      expect(text('text of a')).not.toBeNull();

      logseqHas([logseqBlock('b1', '<p>found it</p>')]);
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

      expect(await screen.findByText('found it')).not.toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(urlSearch).toHaveBeenCalledTimes(2);
    });

    it('has the background open logseq: links, leaving this page where it is', async () => {
      logseqHas([
        logseqBlock('b1', '<p>see <a href="logseq://graph/my%20notes?page=books">books</a></p>'),
      ]);
      render(<App />);
      await screen.findByText('books');

      expect(userClick(screen.getByText('books'))).toBe(true);
      expect(userClick(screen.getByRole('link', { name: 'Reading' }))).toBe(true);
      expect(userClick(screen.getByRole('link', { name: GRAPH }))).toBe(true);

      expect(sendMessage.mock.calls).toEqual([
        ['app:openPage', { url: 'logseq://graph/my%20notes?page=books' }],
        ['app:openPage', { url: 'logseq://graph/my%20notes?page=reading' }],
        ['app:openPage', { url: 'logseq://graph/my%20notes' }],
      ]);
    });

    it('opens web links in a new tab', async () => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      logseqHas([
        logseqBlock('b1', '<p><a href="https://github.com/logseq">repo</a></p>'),
      ]);
      render(<App />);
      await screen.findByText('repo');

      expect(userClick(screen.getByText('repo'))).toBe(true);

      expect(open).toHaveBeenCalledWith(
        'https://github.com/logseq',
        '_blank',
        'noopener,noreferrer',
      );
      expect(sendMessage).not.toHaveBeenCalled();
    });

    it('checks a task off in Logseq', async () => {
      sendMessage.mockResolvedValue({
        type: 'change-block-marker-result',
        uuid: 'task-1',
        status: 'success',
        marker: 'DONE',
      });
      logseqHas([logseqBlock('task-1', '<p>read it</p>', { marker: 'TODO' })]);
      render(<App />);
      await screen.findByText('read it');

      fireEvent.click(screen.getByRole('checkbox', { name: 'Mark as DONE' }));

      await waitFor(() =>
        expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('true'),
      );
      expect(sendMessage).toHaveBeenCalledWith('logseq:changeBlockMarker', {
        uuid: 'task-1',
        marker: 'DONE',
      });
    });

    it('opens the settings', async () => {
      render(<App />);
      await screen.findByText('Nothing for this page yet');

      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

      expect(sendMessage).toHaveBeenCalledWith('app:openOptions');
      expect(recallPart()).toBeNull();
    });
  });
});
