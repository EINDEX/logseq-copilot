// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

// Task checkboxes in the results, and the search, talk to the background.
const sendMessage = vi.hoisted(() => vi.fn());
vi.mock('@/types/messaging', () => ({ sendMessage }));

import { SidebarPanel, type SidebarPanelProps } from './SidebarPanel';
import { i18n } from '@/i18n/react';
import { useLogseqSearch, type LogseqSearch } from '@/hooks/use-logseq-search';
import type { ClipActions } from '@/hooks/use-clip-actions';
import type { PageRecallState } from '@/hooks/use-page-recall';
import type { VideoTimelineState } from '@/hooks/use-video-timeline';
import type { HighlightData } from '@/types/highlight';
import type { LogseqBlockType, LogseqSearchResult } from '@/types/logseqBlock';

const highlight = (id: string): HighlightData => ({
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
});

const page = { id: 1, name: 'reading', originalName: 'Reading', uuid: 'p1' };

const block = (uuid: string, html: string): LogseqBlockType => ({
  uuid,
  html,
  page,
  content: html,
  format: 'markdown',
  marker: '',
  priority: '',
});

const found = (blocks: LogseqBlockType[] = [block('b1', '<p>a note on it</p>')]): LogseqSearchResult => ({
  graph: 'my notes',
  pages: [],
  blocks,
});

const recallOf = (over: Partial<PageRecallState> = {}): PageRecallState => ({
  loading: false,
  error: null,
  result: found(),
  ...over,
});

const noop = () => {};

/** No search shown. */
const idleSearch = (over: Partial<LogseqSearch> = {}): LogseqSearch => ({
  query: '',
  submitted: null,
  loading: false,
  error: null,
  result: null,
  setQuery: noop,
  submit: noop,
  clear: noop,
  retry: noop,
  ...over,
});

/** No clip under way, none done. */
const idleClip = (over: Partial<ClipActions> = {}): ClipActions => ({
  clipping: null,
  done: null,
  error: null,
  clipPage: noop,
  clipSelection: noop,
  ...over,
});

const VIDEO = 'https://www.youtube.com/watch?v=abc';

/** A video at 18:02, with a moment in Logseq. */
const videoOf = (over: Partial<VideoTimelineState> = {}): VideoTimelineState => {
  const state = { url: VIDEO, seconds: 1082 };
  return {
    url: VIDEO,
    hasVideo: true,
    clock: { get: () => state, subscribe: () => noop },
    entries: [{ uuid: 'm1', seconds: 195, notes: ['on the video'] }],
    loading: false,
    error: null,
    retry: noop,
    noting: false,
    noteError: null,
    noteMoment: noop,
    seekError: null,
    seek: noop,
    editors: new Map(),
    focus: null,
    openNote: noop,
    setDraft: noop,
    closeNote: noop,
    saveNote: noop,
    ...over,
  };
};

const renderPanel = (props: Partial<SidebarPanelProps> = {}) =>
  render(
    <SidebarPanel
      status="ready"
      highlights={[highlight('a'), highlight('b')]}
      notice={null}
      onSelect={noop}
      onDelete={noop}
      onUpdateNote={async () => {}}
      recall={recallOf()}
      onRetryRecall={noop}
      search={idleSearch()}
      clip={idleClip()}
      canClipSelection={false}
      onOpenSettings={noop}
      {...props}
    />,
  );

const highlightsPart = () => screen.queryByRole('region', { name: 'Highlights' });
const recallPart = () => screen.queryByRole('region', { name: 'In Logseq' });
const separator = () => screen.queryByRole('separator');
const closeButton = () => screen.queryByRole('button', { name: 'Close' });
const emptyState = () =>
  screen.queryByText('Nothing for this page yet') ??
  screen.queryByText('Not available on this page');

describe('SidebarPanel', () => {
  afterEach(() => {
    cleanup();
  });

  describe('its parts', () => {
    it('shows the highlights, a line, then what Logseq has about the page', () => {
      renderPanel();

      const parts = [highlightsPart(), separator(), recallPart()];
      expect(parts.every(Boolean)).toBe(true);
      // In this order.
      const [first, line, second] = parts as HTMLElement[];
      expect(first.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(line.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.getByText('text of a')).not.toBeNull();
      expect(screen.getByText('a note on it')).not.toBeNull();
      expect(emptyState()).toBeNull();
    });

    it('has no titles or counts of its own', () => {
      renderPanel();

      expect(screen.queryByText('Highlights')).toBeNull();
      expect(screen.queryByRole('heading')).toBeNull();
      expect(screen.queryByText('2')).toBeNull();
    });

    it('leaves out the highlights, and the line, when the page has none', () => {
      renderPanel({ highlights: [] });

      expect(highlightsPart()).toBeNull();
      expect(separator()).toBeNull();
      expect(recallPart()).not.toBeNull();
      expect(emptyState()).toBeNull();
    });

    it('leaves out the Logseq part, and the line, when Logseq has nothing', () => {
      renderPanel({ recall: recallOf({ result: found([]) }) });

      expect(highlightsPart()).not.toBeNull();
      expect(separator()).toBeNull();
      expect(recallPart()).toBeNull();
      expect(emptyState()).toBeNull();
    });

    it('counts blocks without text, or no blocks, as nothing', () => {
      renderPanel({
        highlights: [],
        recall: recallOf({ result: found([block('b2', '')]) }),
      });

      expect(recallPart()).toBeNull();
      expect(screen.getByText('Nothing for this page yet')).not.toBeNull();
    });

    it('shows a page found by its title only', () => {
      renderPanel({
        highlights: [],
        recall: recallOf({ result: { ...found([]), pages: [page] } }),
      });

      expect(recallPart()).not.toBeNull();
      expect(screen.getByText('Reading')).not.toBeNull();
    });

    it('shows one empty state when both are empty', () => {
      renderPanel({ highlights: [], recall: recallOf({ result: found([]) }) });

      expect(screen.getByText('Nothing for this page yet')).not.toBeNull();
      expect(highlightsPart()).toBeNull();
      expect(recallPart()).toBeNull();
      expect(separator()).toBeNull();
    });

    it('says when there is nothing to show on a page that cannot have any', () => {
      renderPanel({
        status: 'unavailable',
        highlights: [],
        recall: recallOf({ result: null }),
      });

      expect(screen.getByText('Not available on this page')).not.toBeNull();
    });
  });

  describe('while loading', () => {
    it('shows no empty state before both are known', () => {
      const { rerender } = renderPanel({
        highlights: [],
        recall: recallOf({ loading: true, result: null }),
      });
      expect(emptyState()).toBeNull();

      rerender(
        <SidebarPanel
          status="loading"
          highlights={[]}
          notice={null}
          onSelect={noop}
          onDelete={noop}
          onUpdateNote={async () => {}}
          recall={recallOf({ result: found([]) })}
          onRetryRecall={noop}
          search={idleSearch()}
          clip={idleClip()}
          canClipSelection={false}
          onOpenSettings={noop}
        />,
      );
      expect(emptyState()).toBeNull();
    });

    it('shows the highlights while Logseq is being searched, with nothing under them', () => {
      renderPanel({ recall: recallOf({ loading: true, result: null }) });

      expect(highlightsPart()).not.toBeNull();
      expect(separator()).toBeNull();
      expect(recallPart()).toBeNull();
    });
  });

  describe('when Logseq cannot be searched', () => {
    const failed = recallOf({ error: 'Cannot connect to Logseq', result: null });

    it('says why, with a retry, and still shows the highlights', () => {
      const onRetryRecall = vi.fn();
      renderPanel({ recall: failed, onRetryRecall });

      expect(highlightsPart()).not.toBeNull();
      expect(screen.getByText('text of a')).not.toBeNull();
      expect(separator()).not.toBeNull();
      expect(screen.getByRole('alert').textContent).toContain('Cannot connect to Logseq');

      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(onRetryRecall).toHaveBeenCalledTimes(1);
    });

    it('shows the error instead of the empty state without highlights', () => {
      renderPanel({ recall: failed, highlights: [] });

      expect(screen.getByRole('alert')).not.toBeNull();
      expect(emptyState()).toBeNull();
    });
  });

  describe('the header', () => {
    it('names the graph, as a link that opens it in Logseq', () => {
      renderPanel();

      const graph = screen.getByRole('link', { name: 'my notes' });
      expect(graph.getAttribute('href')).toBe('logseq://graph/my%20notes');
    });

    it('leaves the graph out until it is known', () => {
      renderPanel({ recall: recallOf({ loading: true, result: null }) });

      expect(screen.queryByRole('link')).toBeNull();
    });

    it('names the graph a search found when the page has no recall', () => {
      renderPanel({
        recall: recallOf({ result: null }),
        search: idleSearch({ query: 'q', submitted: 'q', result: found() }),
      });

      expect(screen.getByRole('link', { name: 'my notes' })).not.toBeNull();
    });

    it('opens the settings', () => {
      const onOpenSettings = vi.fn();
      renderPanel({ onOpenSettings });

      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

      expect(onOpenSettings).toHaveBeenCalledTimes(1);
    });

    it('has no close button without onClose', () => {
      renderPanel();

      expect(closeButton()).toBeNull();
    });

    it('has no pin button without pin (the browser sidebar)', () => {
      renderPanel();

      expect(screen.queryByRole('button', { name: 'Pin' })).toBeNull();
    });

    it('has a pin button with pin, pressed while pinned', () => {
      const onPinnedChange = vi.fn();
      const { unmount } = renderPanel({ pin: { pinned: false, onPinnedChange } });
      const pin = screen.getByRole('button', { name: 'Pin' });
      expect(pin.getAttribute('aria-pressed')).toBe('false');

      fireEvent.click(pin);
      expect(onPinnedChange).toHaveBeenCalledWith(true);

      unmount();
      renderPanel({ pin: { pinned: true, onPinnedChange } });
      expect(screen.getByRole('button', { name: 'Pin' }).getAttribute('aria-pressed')).toBe('true');
      fireEvent.click(screen.getByRole('button', { name: 'Pin' }));
      expect(onPinnedChange).toHaveBeenLastCalledWith(false);
    });

    it.each([
      ['zh-CN', '固定'],
      ['zh-TW', '釘選'],
    ])('names the pin in %s', async (language, pinName) => {
      await act(() => i18n.changeLanguage(language));
      try {
        renderPanel({
          pin: { pinned: true, onPinnedChange: vi.fn() },
        });

        expect(screen.getByRole('button', { name: pinName }).getAttribute('title')).toBe(pinName);
      } finally {
        await act(() => i18n.changeLanguage('en'));
      }
    });

    it('has a close button with onClose, and calls it on click', () => {
      const onClose = vi.fn();
      renderPanel({ onClose });

      fireEvent.click(closeButton()!);

      expect(onClose).toHaveBeenCalledTimes(1);
      // Only the button: no words next to it.
      expect(closeButton()!.textContent).toBe('');
    });
  });

  describe('searching the graph', () => {
    /** The panel with a real search (useLogseqSearch). */
    const SearchingPanel = (props: Partial<SidebarPanelProps>) => {
      const search = useLogseqSearch();
      return (
        <SidebarPanel
          status="ready"
          highlights={[highlight('a')]}
          notice={null}
          onSelect={noop}
          onDelete={noop}
          onUpdateNote={async () => {}}
          recall={recallOf()}
          onRetryRecall={noop}
          search={search}
          clip={idleClip()}
          canClipSelection={false}
          onOpenSettings={noop}
          {...props}
        />
      );
    };

    const box = () => screen.getByRole('searchbox', { name: 'Search Logseq' }) as HTMLInputElement;
    const searchPart = () => screen.queryByRole('region', { name: 'Search results' });
    const pageShown = () => !!highlightsPart() && !!recallPart();
    const searched = () =>
      sendMessage.mock.calls.filter(([type]) => type === 'logseq:search').map(([, q]) => q);

    const searchFor = async (query: string) => {
      fireEvent.change(box(), { target: { value: query } });
      await act(async () => {
        fireEvent.submit(box().form!);
      });
    };

    const answer = (blocks: LogseqBlockType[]) => ({
      status: 200,
      msg: '',
      response: { graph: 'my notes', pages: [], blocks },
    });

    beforeEach(() => {
      sendMessage.mockReset();
      sendMessage.mockResolvedValue(answer([block('s1', '<p>a found block</p>')]));
    });

    it('has a search box in the header, and nothing searched yet', () => {
      render(<SearchingPanel />);

      expect(screen.getByRole('banner').contains(box())).toBe(true);
      expect(box().placeholder).toBe('Search Logseq');
      expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
      expect(pageShown()).toBe(true);
    });

    it('searches on Enter, not while typing, and shows only what it found', async () => {
      render(<SearchingPanel />);

      fireEvent.change(box(), { target: { value: 'reading' } });
      expect(searched()).toEqual([]);
      expect(pageShown()).toBe(true);

      await act(async () => {
        fireEvent.submit(box().form!);
      });

      expect(searched()).toEqual(['reading']);
      expect(searchPart()).not.toBeNull();
      expect(screen.getByText('a found block')).not.toBeNull();
      // The page's highlights and recall are not shown (hidden, kept for later).
      expect(highlightsPart()).toBeNull();
      expect(recallPart()).toBeNull();
      expect(screen.getByText('text of a').closest('main')!.hidden).toBe(true);
      // No title or count over the results.
      expect(searchPart()!.textContent).not.toMatch(/result/i);
      expect(screen.queryByText('1')).toBeNull();
    });

    it('goes back to the page on Escape', async () => {
      render(<SearchingPanel />);
      await searchFor('reading');

      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      act(() => {
        box().dispatchEvent(escape);
      });

      // Handled here: an in-page sidebar's page does not get it either.
      expect(escape.defaultPrevented).toBe(true);
      expect(box().value).toBe('');
      expect(searchPart()).toBeNull();
      expect(pageShown()).toBe(true);
      expect(screen.getByText('text of a').closest('main')!.hidden).toBe(false);
    });

    it('leaves Escape alone with an empty box', () => {
      render(<SearchingPanel />);

      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      box().dispatchEvent(escape);

      expect(escape.defaultPrevented).toBe(false);
    });

    it('goes back to the page with the clear button', async () => {
      render(<SearchingPanel />);
      await searchFor('reading');

      fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));

      expect(box().value).toBe('');
      expect(searchPart()).toBeNull();
      expect(pageShown()).toBe(true);
    });

    it('goes back to the page when the box is emptied', async () => {
      render(<SearchingPanel />);
      await searchFor('reading');

      fireEvent.change(box(), { target: { value: '' } });

      expect(searchPart()).toBeNull();
      expect(pageShown()).toBe(true);
    });

    it('shows the spinner in the box, and nothing else, while searching', async () => {
      let finish!: (value: unknown) => void;
      sendMessage.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
      render(<SearchingPanel />);

      await searchFor('reading');

      expect(screen.getByRole('progressbar', { name: 'Searching' })).not.toBeNull();
      expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
      expect(pageShown()).toBe(false);
      expect(searchPart()).toBeNull();
      expect(screen.queryByText('Nothing found')).toBeNull();

      await act(async () => finish(answer([block('s2', '<p>found later</p>')])));

      expect(screen.queryByRole('progressbar')).toBeNull();
      expect(screen.getByText('found later')).not.toBeNull();
    });

    it('says why the search failed, and searches again on Retry', async () => {
      sendMessage.mockResolvedValueOnce({ status: 500, msg: 'Cannot connect to Logseq' });
      render(<SearchingPanel />);
      await searchFor('reading');

      expect(screen.getByRole('alert').textContent).toContain('Cannot connect to Logseq');
      expect(pageShown()).toBe(false);

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      });

      expect(searched()).toEqual(['reading', 'reading']);
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByText('a found block')).not.toBeNull();
    });

    it('says when nothing was found', async () => {
      sendMessage.mockResolvedValueOnce(answer([]));
      render(<SearchingPanel />);
      await searchFor('nothing like it');

      expect(screen.getByText('Nothing found')).not.toBeNull();
      expect(pageShown()).toBe(false);
      expect(screen.queryByText('Nothing for this page yet')).toBeNull();
    });

    it('keeps the search when the page changes', async () => {
      const { rerender } = render(<SearchingPanel />);
      await searchFor('reading');

      rerender(<SearchingPanel highlights={[highlight('other')]} recall={recallOf({ loading: true, result: null })} />);

      expect(screen.getByText('a found block')).not.toBeNull();
      expect(box().value).toBe('reading');
    });
  });

  describe('clipping', () => {
    const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
    const clipError = () => screen.queryByRole('alert');

    it('has Clip page and Clip selection in the header, side by side', () => {
      renderPanel();

      const page = button('Clip page');
      const selection = button('Clip selection');
      expect(screen.getByRole('banner').contains(page)).toBe(true);
      // Each in a cell of the group: a split button when there are templates.
      const group = page.closest('[role="group"]')!;
      expect(selection.closest('[role="group"]')).toBe(group);
      expect(page.parentElement).not.toBe(selection.parentElement);
      expect(group.className).toContain('grid-cols-2');
    });

    it('offers Clip selection only with a selection on the page', () => {
      const { rerender } = render(
        <SidebarPanel
          status="ready"
          highlights={[]}
          notice={null}
          onSelect={noop}
          onDelete={noop}
          onUpdateNote={async () => {}}
          recall={recallOf()}
          onRetryRecall={noop}
          search={idleSearch()}
          clip={idleClip()}
          canClipSelection={false}
          onOpenSettings={noop}
        />,
      );
      expect(button('Clip selection').disabled).toBe(true);
      expect(button('Clip page').disabled).toBe(false);

      rerender(
        <SidebarPanel
          status="ready"
          highlights={[]}
          notice={null}
          onSelect={noop}
          onDelete={noop}
          onUpdateNote={async () => {}}
          recall={recallOf()}
          onRetryRecall={noop}
          search={idleSearch()}
          clip={idleClip()}
          canClipSelection
          onOpenSettings={noop}
        />,
      );
      expect(button('Clip selection').disabled).toBe(false);
    });

    it('runs the clips', () => {
      const clipPage = vi.fn();
      const clipSelection = vi.fn();
      renderPanel({ clip: idleClip({ clipPage, clipSelection }), canClipSelection: true });

      fireEvent.click(button('Clip page'));
      fireEvent.click(button('Clip selection'));

      expect(clipPage).toHaveBeenCalledTimes(1);
      expect(clipSelection).toHaveBeenCalledTimes(1);
    });

    describe('with several templates', () => {
      const TEMPLATES = [
        { id: 'clip', name: 'Clip' },
        { id: 'task', name: 'Task' },
        { id: 'reading', name: 'Reading note' },
      ];
      const SHORTCUTS = { clip: '⇧⌘U', 'clip-task': '⌥T', 'open-sidebar': '⌘B' };

      /** Radix opens a menu on the pointer, then on the key. */
      const openMenu = (name: string) => {
        const trigger = button(`${name} with a template`);
        fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
        return screen.getByRole('menu');
      };
      const items = () => screen.getAllByRole('menuitem');

      it('has no chevron with a single template, nor without any', () => {
        const { unmount } = renderPanel({ templates: [TEMPLATES[0]] });
        expect(screen.queryByRole('button', { name: /with a template/ })).toBeNull();
        unmount();
        renderPanel();
        expect(screen.queryByRole('button', { name: /with a template/ })).toBeNull();
      });

      it('joins a chevron to each clip button', () => {
        renderPanel({ templates: TEMPLATES, canClipSelection: true });

        for (const name of ['Clip page', 'Clip selection']) {
          const chevron = button(`${name} with a template`);
          expect(chevron.parentElement).toBe(button(name).parentElement);
          expect(chevron.getAttribute('aria-haspopup')).toBe('menu');
        }
      });

      it('lists the templates, the default first, with the shortcuts that are set', () => {
        renderPanel({ templates: TEMPLATES, shortcuts: SHORTCUTS, canClipSelection: true });
        openMenu('Clip page');

        expect(items().map((item) => item.textContent)).toEqual([
          'Clip⇧⌘U',
          'Task⌥T',
          'Reading note',
        ]);
      });

      it('shows no shortcut that is not set', () => {
        renderPanel({ templates: TEMPLATES, shortcuts: {}, canClipSelection: true });
        openMenu('Clip page');
        expect(items().map((item) => item.textContent)).toEqual(['Clip', 'Task', 'Reading note']);
      });

      it('clips the page with the template that is picked', () => {
        const clipPage = vi.fn();
        const clipSelection = vi.fn();
        renderPanel({
          templates: TEMPLATES,
          clip: idleClip({ clipPage, clipSelection }),
          canClipSelection: true,
        });
        openMenu('Clip page');
        fireEvent.click(items()[1]);

        expect(clipPage).toHaveBeenCalledTimes(1);
        expect(clipPage).toHaveBeenCalledWith('task');
        expect(clipSelection).not.toHaveBeenCalled();
      });

      it('clips the selection with the template that is picked', () => {
        const clipPage = vi.fn();
        const clipSelection = vi.fn();
        renderPanel({
          templates: TEMPLATES,
          clip: idleClip({ clipPage, clipSelection }),
          canClipSelection: true,
        });
        openMenu('Clip selection');
        fireEvent.click(items()[2]);

        expect(clipSelection).toHaveBeenCalledWith('reading');
        expect(clipPage).not.toHaveBeenCalled();
      });

      it('leaves the main part as it was: the default template, no argument', () => {
        const clipPage = vi.fn();
        const clipSelection = vi.fn();
        renderPanel({
          templates: TEMPLATES,
          clip: idleClip({ clipPage, clipSelection }),
          canClipSelection: true,
        });
        fireEvent.click(button('Clip page'));
        fireEvent.click(button('Clip selection'));

        expect(clipPage).toHaveBeenCalledWith();
        expect(clipSelection).toHaveBeenCalledWith();
      });

      it('turns the chevrons off as the buttons are', () => {
        renderPanel({ templates: TEMPLATES, canClipSelection: false });
        expect(button('Clip page with a template').disabled).toBe(false);
        expect(button('Clip selection with a template').disabled).toBe(true);

        cleanup();
        renderPanel({
          templates: TEMPLATES,
          clip: idleClip({ clipping: 'page' }),
          canClipSelection: true,
        });
        expect(button('Clip page with a template').disabled).toBe(true);
        expect(button('Clip selection with a template').disabled).toBe(true);
      });

      it('opens the menu inside the panel, so a shadow root styles it', () => {
        const { container } = renderPanel({ templates: TEMPLATES, canClipSelection: true });
        openMenu('Clip page');
        expect(container.contains(screen.getByRole('menu'))).toBe(true);
      });

      it('keeps the selection of the page when a chevron is pressed', () => {
        renderPanel({ templates: TEMPLATES, canClipSelection: true });
        const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
        button('Clip selection with a template').dispatchEvent(press);
        expect(press.defaultPrevented).toBe(true);
      });
    });

    it('keeps the selection of the page when a clip button is pressed', () => {
      renderPanel({ canClipSelection: true });

      for (const name of ['Clip page', 'Clip selection']) {
        const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
        button(name).dispatchEvent(press);
        expect(press.defaultPrevented).toBe(true);
      }
    });

    it('asks the host about the selection when the pointer comes over the buttons', () => {
      const onClipActionsPointerEnter = vi.fn();
      renderPanel({ onClipActionsPointerEnter });

      fireEvent.pointerEnter(button('Clip page').parentElement!);

      expect(onClipActionsPointerEnter).toHaveBeenCalledTimes(1);
    });

    it('turns both off while one clips', () => {
      renderPanel({ clip: idleClip({ clipping: 'page' }), canClipSelection: true });

      expect(button('Clip page').disabled).toBe(true);
      expect(button('Clip selection').disabled).toBe(true);
    });

    it('shows that it has clipped on the button, without words', () => {
      renderPanel({ clip: idleClip({ done: 'page' }) });

      expect(button('Clip page').dataset.done).toBe('true');
      expect(button('Clip page').textContent).toBe('Clip page');
      expect(button('Clip selection').dataset.done).toBeUndefined();
      expect(screen.queryByRole('status')).toBeNull();
      expect(clipError()).toBeNull();
    });

    it('keeps Clip selection as it is while it shows it has clipped, but clips nothing more', () => {
      const clipSelection = vi.fn();
      renderPanel({ clip: idleClip({ done: 'selection', clipSelection }), canClipSelection: false });

      expect(button('Clip selection').disabled).toBe(false);
      fireEvent.click(button('Clip selection'));
      expect(clipSelection).not.toHaveBeenCalled();
    });

    it('shows why a clip failed under the buttons, on the action that failed', () => {
      renderPanel({
        clip: idleClip({
          error: { action: 'selection', message: 'The authorization token is wrong' },
        }),
        canClipSelection: true,
      });

      const alert = clipError()!;
      expect(alert.textContent).toBe('The authorization token is wrong');
      expect(alert.id).toBe('clip-error');
      expect(screen.getByRole('banner').contains(alert)).toBe(true);
      expect(button('Clip selection').getAttribute('aria-invalid')).toBe('true');
      expect(button('Clip selection').getAttribute('aria-describedby')).toBe('clip-error');
      expect(button('Clip page').hasAttribute('aria-invalid')).toBe(false);
      // It can be tried again.
      expect(button('Clip selection').disabled).toBe(false);
    });
  });

  describe('with a video', () => {
    const videoPart = () => screen.queryByRole('region', { name: 'This video' });
    const clipGroup = () => screen.getByRole('group', { name: 'Clip' });
    const buttons = () =>
      Array.from(clipGroup().querySelectorAll('button')).map((button) => button.textContent);

    it('puts its button first, and Clip selection below only with a selection', () => {
      const { unmount } = renderPanel({ video: videoOf() });
      expect(buttons()).toEqual(['Note 18:02', 'Clip page']);
      unmount();

      renderPanel({ video: videoOf(), canClipSelection: true });
      expect(buttons()).toEqual(['Note 18:02', 'Clip page', 'Clip selection']);
      expect(
        screen.getByRole('button', { name: 'Clip selection' }).parentElement!.className,
      ).toContain('col-span-2');
    });

    it('keeps Clip selection while it says how its clip went', () => {
      const { unmount } = renderPanel({ video: videoOf(), clip: idleClip({ done: 'selection' }) });
      expect(buttons()).toContain('Clip selection');
      unmount();
      renderPanel({
        video: videoOf(),
        clip: idleClip({ error: { action: 'selection', message: 'No' } }),
      });
      expect(buttons()).toContain('Clip selection');
    });

    it('has the buttons of any page without one', () => {
      renderPanel({ video: videoOf({ hasVideo: false, url: null, entries: [] }) });
      expect(buttons()).toEqual(['Clip page', 'Clip selection']);
      expect(videoPart()).toBeNull();
    });

    it('says why a time was not noted under the buttons', () => {
      renderPanel({ video: videoOf({ noteError: 'Cannot connect to Logseq' }) });
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toBe('Cannot connect to Logseq');
      expect(screen.getByRole('banner').contains(alert)).toBe(true);
      expect(
        screen.getByRole('button', { name: 'Note 18:02' }).getAttribute('aria-describedby'),
      ).toBe(alert.id);
    });

    it('says why a jump went nowhere', () => {
      renderPanel({ video: videoOf({ seekError: "Couldn't jump to this time" }) });
      expect(screen.getByRole('status').textContent).toBe("Couldn't jump to this time");
    });

    it('shows its moments above the highlights, with a line between the parts', () => {
      renderPanel({ video: videoOf() });
      expect(
        videoPart()!.compareDocumentPosition(highlightsPart()!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.getAllByRole('separator')).toHaveLength(2);

      cleanup();
      renderPanel({ video: videoOf(), highlights: [], recall: recallOf({ result: found([]) }) });
      expect(separator()).toBeNull();
      expect(emptyState()).toBeNull();
    });

    it('is empty like any page without moments, once they were read', () => {
      const nothing = { highlights: [], recall: recallOf({ result: found([]) }) };
      const { unmount } = renderPanel({
        ...nothing,
        video: videoOf({ entries: [], loading: true }),
      });
      expect(emptyState()).toBeNull();
      unmount();
      renderPanel({ ...nothing, video: videoOf({ entries: [] }) });
      expect(videoPart()).toBeNull();
      expect(emptyState()).not.toBeNull();
    });

    it('does not repeat its moments in what Logseq has about the page', () => {
      const other = { id: 2, name: 'talks', originalName: 'Talks', uuid: 'p2' };
      const moment = block('m1', '<p>03:15</p>');
      const nested = {
        ...block('clip', '<p>the clip</p>'),
        page: other,
        children: [block('m2', '<p>08:40</p>'), block('n1', '<p>a comment</p>')],
      };
      const video = videoOf({
        entries: [
          { uuid: 'm1', seconds: 195, notes: [] },
          { uuid: 'm2', seconds: 520, notes: [] },
        ],
      });
      renderPanel({
        video,
        highlights: [],
        recall: recallOf({ result: { ...found([moment, nested]), pages: [page, other] } }),
      });
      const recalled = recallPart()!.textContent!;
      expect(recalled).toContain('the clip');
      expect(recalled).toContain('a comment');
      expect(recalled).not.toContain('08:40');
      // Its page had nothing else.
      expect(recalled).not.toContain('Reading');
      cleanup();

      renderPanel({ video, highlights: [], recall: recallOf({ result: found([moment]) }) });
      expect(recallPart()).toBeNull();
      expect(separator()).toBeNull();
    });

    it('says once that Logseq cannot be reached, and tries both again', () => {
      const retry = vi.fn();
      const onRetryRecall = vi.fn();
      const video = videoOf({ entries: [], error: 'Cannot connect to Logseq', retry });
      renderPanel({
        video,
        recall: recallOf({ error: 'Cannot connect to Logseq', result: null }),
        onRetryRecall,
      });
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(onRetryRecall).toHaveBeenCalledTimes(1);
      expect(retry).toHaveBeenCalledTimes(1);
      cleanup();

      // Only the moments could not be read.
      renderPanel({ video });
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(retry).toHaveBeenCalledTimes(2);
    });

    it('goes back from a search to a moment that was just noted', () => {
      const clear = vi.fn();
      const search = idleSearch({ query: 'q', submitted: 'q', result: found(), clear });
      const { rerender } = renderPanel({ video: videoOf(), search });
      expect(clear).not.toHaveBeenCalled();
      rerender(
        <SidebarPanel
          status="ready"
          highlights={[]}
          notice={null}
          onSelect={noop}
          onDelete={noop}
          onUpdateNote={async () => {}}
          recall={recallOf()}
          onRetryRecall={noop}
          search={search}
          video={videoOf({ focus: { uuid: 'm1' } })}
          clip={idleClip()}
          canClipSelection={false}
          onOpenSettings={noop}
        />,
      );
      expect(clear).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    ['zh-CN', '搜索 Logseq', '剪藏页面', '剪藏选区', '用模板剪藏页面'],
    ['zh-TW', '搜尋 Logseq', '剪存頁面', '剪存選取範圍', '用範本剪存頁面'],
  ])('names its search and clip buttons in %s', async (language, search, page, selection, menu) => {
    await act(() => i18n.changeLanguage(language));
    try {
      renderPanel({ templates: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] });

      expect(screen.getByRole('searchbox', { name: search })).toBe(
        screen.getByPlaceholderText(search),
      );
      for (const name of [page, selection, menu]) {
        expect(screen.getByRole('button', { name })).not.toBeNull();
      }
    } finally {
      await act(() => i18n.changeLanguage('en'));
    }
  });

  it('shows the notice', () => {
    renderPanel({ notice: "Couldn't delete the highlight" });

    expect(screen.getByRole('status').textContent).toBe(
      "Couldn't delete the highlight",
    );
  });

  it('passes a click on a highlight to onSelect', () => {
    const onSelect = vi.fn();
    renderPanel({ onSelect });

    fireEvent.click(screen.getByText('text of b'));

    expect(onSelect).toHaveBeenCalledWith('b');
  });

  it('opens web links in Logseq blocks in a new tab, and leaves logseq: links to the host', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderPanel({
      recall: recallOf({
        result: found([
          block('b3', '<p><a href="https://github.com/logseq">repo</a> <a href="logseq://graph/my%20notes?page=x">x</a></p>'),
        ]),
      }),
    });

    const web = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    screen.getByText('repo').dispatchEvent(web);
    const logseq = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    screen.getByText('x').dispatchEvent(logseq);

    expect(web.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith('https://github.com/logseq', '_blank', 'noopener,noreferrer');
    expect(open).toHaveBeenCalledTimes(1);
    expect(logseq.defaultPrevented).toBe(false);
    open.mockRestore();
  });
});
