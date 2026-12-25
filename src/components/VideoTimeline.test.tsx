/**
 * The timeline with its real state (useVideoTimeline): the page and Logseq are
 * what is faked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { fakeBrowser } from 'wxt/testing';
import type { VideoState, VideoTimelineEntry } from '@/types/video-note';

const sendMessage = vi.hoisted(() => vi.fn());
vi.mock('@/types/messaging', () => ({ sendMessage }));

import { useVideoTimeline } from '@/hooks/use-video-timeline';
import log from '@/utils/logger';
import { lastNotedMomentItem } from '@/utils/storage';
import { NoteTimeButton, VideoTimeline } from './VideoTimeline';

const A = 'https://www.youtube.com/watch?v=aaa';
const B = 'https://www.youtube.com/watch?v=bbb';

let state: VideoState | null;
/** What Logseq has, by video. */
let graph: Record<string, VideoTimelineEntry[]>;
const addVideoNote = vi.fn();
const seek = vi.fn();
const noteMoment = vi.fn();

const host = {
  readState: async () => state,
  noteMoment,
  seek,
};

const Timeline = ({ url = A, visible = true }: { url?: string; visible?: boolean }) => {
  const video = useVideoTimeline(url, host);
  return (
    <>
      <input aria-label="elsewhere" />
      <NoteTimeButton video={video} />
      <VideoTimeline video={video} visible={visible} />
    </>
  );
};

const row = (uuid: string) => document.querySelector<HTMLElement>(`[data-moment="${uuid}"]`);
const box = (uuid: string) => row(uuid)?.querySelector('textarea') ?? null;
const type = (uuid: string, value: string) =>
  fireEvent.change(box(uuid)!, { target: { value } });
const enter = (uuid: string, init = {}) =>
  act(async () => void fireEvent.keyDown(box(uuid)!, { key: 'Enter', keyCode: 13, ...init }));

/** The background has written a moment. */
const noted = (uuid: string, seconds: number, url = A) =>
  act(async () => {
    if (!graph[url].some((entry) => entry.uuid === uuid)) {
      graph[url] = [...graph[url], { uuid, seconds, notes: [] }].sort(
        (a, b) => a.seconds - b.seconds,
      );
    }
    await lastNotedMomentItem.setValue({ url, seconds, uuid, page: 'p', at: Math.random() });
  });

const renderTimeline = async () => {
  const view = render(<Timeline />);
  await screen.findByText('first note');
  return view;
};

describe('VideoTimeline', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    state = { url: A, seconds: 600 };
    graph = {
      [A]: [
        { uuid: 'a1', seconds: 195, notes: ['first note', 'second note'] },
        { uuid: 'a2', seconds: 520, notes: [] },
        { uuid: 'a3', seconds: 3723, notes: [] },
      ],
      [B]: [{ uuid: 'b1', seconds: 5, notes: ['about b'] }],
    };
    addVideoNote.mockReset().mockImplementation(async ({ uuid, note }) => {
      for (const entries of Object.values(graph)) {
        entries.find((entry) => entry.uuid === uuid)?.notes.push(note);
      }
    });
    seek.mockReset().mockResolvedValue(true);
    noteMoment.mockReset().mockResolvedValue(undefined);
    sendMessage.mockReset().mockImplementation(async (name: string, data: { url: string }) => {
      if (name === 'logseq:addVideoNote') return addVideoNote(data);
      return structuredClone(graph[data.url]);
    });
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    vi.spyOn(log, 'error').mockImplementation(() => {});
    vi.spyOn(log, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('lists the moments with their notes, and how many there are', async () => {
    await renderTimeline();
    expect(screen.getByRole('heading').textContent).toBe('This video3');
    expect(screen.getAllByRole('button', { name: /^Jump to/ }).map((b) => b.textContent)).toEqual([
      '03:15',
      '08:40',
      '1:02:03',
    ]);
    expect(row('a1')!.textContent).toContain('second note');
    expect(row('a2')!.textContent).toBe('08:40Add a note');
  });

  it('is nothing without moments', async () => {
    graph[A] = [];
    const { container } = render(<Timeline />);
    await screen.findByRole('button', { name: 'Note 10:00' });
    expect(container.querySelector('section')).toBeNull();
  });

  it('marks the moment the video is at, and jumps to another', async () => {
    await renderTimeline();
    await waitFor(() => expect(row('a2')!.getAttribute('aria-current')).toBe('true'));

    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Jump to 03:15' })));
    expect(seek).toHaveBeenCalledWith({ url: A, seconds: 195 });
    expect(row('a1')!.getAttribute('aria-current')).toBe('true');
    expect(row('a2')!.hasAttribute('aria-current')).toBe(false);
  });

  it('opens a box for a note on any row, focused, with the keyboard too', async () => {
    await renderTimeline();
    for (const uuid of ['a1', 'a2']) {
      const button = row(uuid)!.querySelector<HTMLElement>('button:not([aria-label])')!;
      expect(button.tabIndex).toBe(0);
      fireEvent.click(button);
      expect(document.activeElement).toBe(box(uuid));
      expect(row(uuid)!.textContent).not.toContain('Noted');
    }
    // The notes that are there stay; the box that was left empty is gone.
    expect(row('a1')!.textContent).toContain('first note');
    expect(box('a1')).toBeNull();
  });

  describe('a moment that was just noted', () => {
    it('has a box with the focus, and is scrolled to', async () => {
      await renderTimeline();
      await noted('a9', 1082);
      expect(row('a9')!.textContent).toContain('Noted');
      expect(document.activeElement).toBe(box('a9'));
      expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toEqual([row('a9')]);
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    });

    it('takes the focus once, not with each render', async () => {
      const { rerender } = await renderTimeline();
      await noted('a9', 1082);
      screen.getByLabelText('elsewhere').focus();
      rerender(<Timeline />);
      type('a9', 'typed');
      expect(document.activeElement).toBe(screen.getByLabelText('elsewhere'));
    });

    it('takes the focus when the list is in sight again', async () => {
      const { rerender } = await renderTimeline();
      rerender(<Timeline visible={false} />);
      await noted('a9', 1082);
      expect(document.activeElement).not.toBe(box('a9'));
      rerender(<Timeline />);
      expect(document.activeElement).toBe(box('a9'));
    });

    it('keeps the draft of the one before, and closes an empty box', async () => {
      await renderTimeline();
      await noted('a8', 1000);
      await noted('a9', 1082);
      expect(box('a8')).toBeNull();
      type('a9', 'half a thought');
      await noted('a10', 1100);
      expect(box('a9')!.value).toBe('half a thought');
      expect(document.activeElement).toBe(box('a10'));
    });
  });

  describe('writing a note', () => {
    it('saves it on Enter below its moment, and gives the focus back', async () => {
      await renderTimeline();
      await noted('a9', 1082);
      type('a9', '  a new note ');
      await enter('a9');
      expect(addVideoNote).toHaveBeenCalledExactlyOnceWith({ uuid: 'a9', note: 'a new note' });
      await waitFor(() => expect(box('a9')).toBeNull());
      expect(row('a9')!.textContent).toBe('18:02a new note');
      expect(document.activeElement).toBe(document.body);
    });

    it('breaks the line on Shift+Enter', async () => {
      await renderTimeline();
      await noted('a9', 1082);
      type('a9', 'one');
      const event = createEvent.keyDown(box('a9')!, { key: 'Enter', shiftKey: true });
      fireEvent(box('a9')!, event);
      expect(event.defaultPrevented).toBe(false);
      expect(addVideoNote).not.toHaveBeenCalled();
    });

    it('leaves the Enter and Escape of an input method to it', async () => {
      await renderTimeline();
      await noted('a9', 1082);
      type('a9', '笔');
      for (const key of ['Enter', 'Escape']) {
        await act(async () => void fireEvent.keyDown(box('a9')!, { key, isComposing: true }));
        // Safari: after the composition ended.
        await act(async () => void fireEvent.keyDown(box('a9')!, { key, keyCode: 229 }));
      }
      expect(addVideoNote).not.toHaveBeenCalled();
      expect(box('a9')!.value).toBe('笔');
    });

    it('saves once, and keeps the draft with the reason when that fails', async () => {
      await renderTimeline();
      await noted('a9', 1082);
      type('a9', 'keep me');
      let fail!: (error: Error) => void;
      addVideoNote.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
      await enter('a9');
      await enter('a9');
      expect(addVideoNote).toHaveBeenCalledTimes(1);
      expect(box('a9')!.readOnly).toBe(true);

      await act(async () => fail(new Error('Cannot connect to Logseq')));
      expect(row('a9')!.querySelector('[role="alert"]')!.textContent).toBe(
        'Cannot connect to Logseq',
      );
      expect(box('a9')!.value).toBe('keep me');
      expect(box('a9')!.readOnly).toBe(false);
      expect(document.activeElement).toBe(box('a9'));

      await enter('a9');
      expect(row('a9')!.textContent).toContain('keep me');
      expect(box('a9')).toBeNull();
    });

    it('closes an empty box on Enter without writing', async () => {
      await renderTimeline();
      await noted('a9', 1082);
      type('a9', '  ');
      await enter('a9');
      expect(box('a9')).toBeNull();
      expect(addVideoNote).not.toHaveBeenCalled();
    });

    it('puts the draft aside on Escape', async () => {
      await renderTimeline();
      await noted('a9', 1082);
      type('a9', 'for later');
      fireEvent.keyDown(box('a9')!, { key: 'Escape' });
      expect(box('a9')).toBeNull();
      expect(row('a9')!.textContent).toBe('18:02Add a note');

      fireEvent.click(row('a9')!.querySelector('button:not([aria-label])')!);
      expect(box('a9')!.value).toBe('for later');
      expect(document.activeElement).toBe(box('a9'));
      expect(row('a9')!.textContent).not.toContain('Noted');
    });

    it('stays when the next video starts, in the same box, and goes to its own moment', async () => {
      const { rerender } = await renderTimeline();
      await noted('a9', 1082);
      type('a9', 'about video a');
      const typing = box('a9')!;

      state = { url: B, seconds: 0 };
      rerender(<Timeline url={B} />);
      await screen.findByText('about b');
      expect(box('a9')).toBe(typing);
      expect(document.activeElement).toBe(typing);
      // The count is that of the video that plays, and its times are its own.
      expect(screen.getByRole('heading').textContent).toBe('This video1');
      expect(screen.queryByRole('button', { name: 'Jump to 18:02' })).toBeNull();

      await enter('a9');
      expect(addVideoNote).toHaveBeenCalledExactlyOnceWith({ uuid: 'a9', note: 'about video a' });
      await waitFor(() => expect(row('a9')).toBeNull());
    });
  });

  describe('the button', () => {
    const button = () => screen.getByRole('button', { name: /^(Note \d|Ad playing)/ }) as HTMLButtonElement;

    it('notes the moment the video is at', async () => {
      await renderTimeline();
      await waitFor(() => expect(button().textContent).toBe('Note 10:00'));
      await act(async () => void fireEvent.click(button()));
      expect(noteMoment).toHaveBeenCalledTimes(1);
    });

    it('is off while an ad plays', async () => {
      state = { url: A, seconds: null };
      await renderTimeline();
      expect(button().textContent).toBe('Ad playing');
      expect(button().disabled).toBe(true);
    });
  });
});
