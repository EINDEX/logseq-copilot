import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { fakeBrowser } from 'wxt/testing';
import type { VideoState, VideoTimelineEntry } from '@/types/video-note';

const sendMessage = vi.hoisted(() => vi.fn());
vi.mock('@/types/messaging', () => ({ sendMessage }));

import log from '@/utils/logger';
import { lastNotedMomentItem } from '@/utils/storage';
import { useVideoTimeline } from './use-video-timeline';

const A = 'https://www.youtube.com/watch?v=aaa';
const B = 'https://www.youtube.com/watch?v=bbb';

const entry = (uuid: string, seconds: number, notes: string[] = []): VideoTimelineEntry => ({
  uuid,
  seconds,
  notes,
});

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const host = {
  readState: vi.fn<() => Promise<VideoState | null>>(),
  noteMoment: vi.fn<() => Promise<unknown>>(),
  seek: vi.fn<(moment: { url: string; seconds: number }) => Promise<boolean>>(),
};

const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const seconds = (n: number) => act(async () => void (await vi.advanceTimersByTimeAsync(n * 1000)));

let visibility: DocumentVisibilityState = 'visible';
const setVisibility = (next: DocumentVisibilityState) =>
  act(async () => {
    visibility = next;
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
  });

const noted = (uuid: string, at: number, url = A) =>
  act(async () => {
    await lastNotedMomentItem.setValue({ url, seconds: at, uuid, page: 'A talk', at: Date.now() });
    await vi.advanceTimersByTimeAsync(0);
  });

const renderTimeline = async (url: string | null = A) => {
  const hook = renderHook((props: { url: string | null }) => useVideoTimeline(props.url, host), {
    initialProps: { url },
  });
  await flush();
  return hook;
};
const reads = () => sendMessage.mock.calls.filter(([type]) => type === 'logseq:videoTimeline');

describe('useVideoTimeline', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    fakeBrowser.reset();
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    sendMessage.mockReset().mockResolvedValue([]);
    host.readState.mockReset().mockResolvedValue({ url: A, seconds: 10 });
    host.noteMoment.mockReset().mockResolvedValue(undefined);
    host.seek.mockReset().mockResolvedValue(true);
    vi.spyOn(log, 'warn').mockImplementation(() => {});
    vi.spyOn(log, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('reading the video', () => {
    it('does nothing on a page without a video', async () => {
      const { result } = await renderTimeline('https://one.example/page');
      await seconds(3);
      expect(host.readState).not.toHaveBeenCalled();
      expect(sendMessage).not.toHaveBeenCalled();
      expect(result.current).toMatchObject({ url: null, hasVideo: false, loading: false });
    });

    it('follows the time every second, without rendering for it', async () => {
      let renders = 0;
      const { result } = renderHook(() => {
        renders++;
        return useVideoTimeline(`${A}&t=3`, host);
      });
      await flush();
      expect(result.current.hasVideo).toBe(true);
      expect(result.current.clock.get()?.seconds).toBe(10);

      // React may render once more for a state that stays the same.
      await seconds(1);
      const before = renders;
      host.readState.mockResolvedValue({ url: A, seconds: 11 });
      await seconds(3);
      expect(result.current.clock.get()?.seconds).toBe(11);
      expect(renders).toBe(before);
    });

    it('stops while it is not visible, and reads at once when it is again', async () => {
      const { unmount } = await renderTimeline();
      await setVisibility('hidden');
      host.readState.mockClear();
      await seconds(5);
      expect(host.readState).not.toHaveBeenCalled();

      await setVisibility('visible');
      expect(host.readState).toHaveBeenCalledTimes(1);
      await seconds(2);
      expect(host.readState).toHaveBeenCalledTimes(3);

      unmount();
      await seconds(3);
      expect(host.readState).toHaveBeenCalledTimes(3);
    });

    it('has no video while the page cannot be asked, or is at another one', async () => {
      host.readState.mockRejectedValue(new Error('Receiving end does not exist'));
      const { result } = await renderTimeline();
      expect(result.current.hasVideo).toBe(false);

      host.readState.mockResolvedValue({ url: B, seconds: 1 });
      await seconds(1);
      expect(result.current.hasVideo).toBe(false);

      host.readState.mockResolvedValue({ url: A, seconds: 1 });
      await seconds(1);
      expect(result.current.hasVideo).toBe(true);
    });

    it('drops an answer that comes after a newer one', async () => {
      const slow = deferred<VideoState | null>();
      host.readState.mockReturnValueOnce(slow.promise);
      const { result } = await renderTimeline();
      host.readState.mockResolvedValue({ url: A, seconds: 20 });
      await seconds(1);
      await act(async () => slow.resolve({ url: A, seconds: 5 }));
      expect(result.current.clock.get()?.seconds).toBe(20);
    });
  });

  describe('the entries', () => {
    it('are those of the video, read again for another one', async () => {
      sendMessage.mockImplementation(async (_type, { url }) => [entry(url === A ? 'a' : 'b', 1)]);
      const { result, rerender } = await renderTimeline();
      expect(result.current.entries.map(({ uuid }) => uuid)).toEqual(['a']);

      rerender({ url: B });
      expect(result.current).toMatchObject({ entries: [], loading: true });
      await flush();
      expect(result.current.entries.map(({ uuid }) => uuid)).toEqual(['b']);
      expect(reads().map(([, data]) => data.url)).toEqual([A, B]);
    });

    it('drop an answer for the video before', async () => {
      const slow = deferred<VideoTimelineEntry[]>();
      sendMessage.mockReturnValueOnce(slow.promise).mockResolvedValue([entry('b', 1)]);
      const { result, rerender } = await renderTimeline();
      rerender({ url: B });
      await flush();
      await act(async () => slow.resolve([entry('a', 1)]));
      expect(result.current.entries.map(({ uuid }) => uuid)).toEqual(['b']);
    });

    it('are read again on focus and when visible again, keeping the list until then', async () => {
      sendMessage.mockResolvedValue([entry('a', 1)]);
      const { result } = await renderTimeline();
      const again = deferred<VideoTimelineEntry[]>();
      sendMessage.mockReturnValueOnce(again.promise);

      act(() => void window.dispatchEvent(new Event('focus')));
      // The same return to the window.
      await setVisibility('visible');
      expect(reads()).toHaveLength(2);
      expect(result.current.entries).toHaveLength(1);

      await act(async () => again.resolve([entry('a', 1), entry('b', 2)]));
      expect(result.current.entries).toHaveLength(2);
      await setVisibility('visible');
      expect(reads()).toHaveLength(3);
    });

    it('stay when reading them again fails, with the reason', async () => {
      sendMessage.mockResolvedValue([entry('a', 1)]);
      const { result } = await renderTimeline();
      sendMessage.mockRejectedValueOnce(new Error('Cannot connect to Logseq'));
      act(() => void result.current.retry());
      await flush();
      expect(result.current.entries).toHaveLength(1);
      expect(result.current.error).toBe('Cannot connect to Logseq');

      act(() => void result.current.retry());
      await flush();
      expect(result.current.error).toBeNull();
    });
  });

  describe('a moment that is noted', () => {
    it('is shown at once, in its place, with its editor open, before Logseq answers', async () => {
      sendMessage.mockResolvedValue([entry('a', 1), entry('c', 100)]);
      const { result } = await renderTimeline();
      const answer = deferred<VideoTimelineEntry[]>();
      sendMessage.mockReturnValueOnce(answer.promise);

      await noted('b', 50);
      expect(result.current.entries.map(({ uuid }) => uuid)).toEqual(['a', 'b', 'c']);
      expect(result.current.focus).toEqual({ uuid: 'b' });
      expect(result.current.editors.get('b')).toMatchObject({ open: true, noted: true, draft: '' });
      expect(reads()).toHaveLength(2);
    });

    it('asks for the focus again when the same one is noted again', async () => {
      const { result } = await renderTimeline();
      await noted('a', 5);
      const first = result.current.focus;
      await act(async () => void (await new Promise((r) => setImmediate(r))));
      await act(async () => {
        await lastNotedMomentItem.setValue({ url: A, seconds: 5, uuid: 'a', page: 'p', at: 1 });
      });
      expect(result.current.focus).toEqual({ uuid: 'a' });
      expect(result.current.focus).not.toBe(first);
    });

    it('is not the last one of before, nor one of another video', async () => {
      await noted('old', 5);
      const { result } = await renderTimeline();
      expect(result.current.focus).toBeNull();
      await noted('other', 5, B);
      expect(result.current.focus).toBeNull();
      expect(result.current.entries).toEqual([]);
    });

    it('does not take the focus out of sight', async () => {
      const { result } = await renderTimeline();
      await setVisibility('hidden');
      sendMessage.mockResolvedValue([entry('a', 5)]);
      await noted('a', 5);
      expect(result.current.entries).toHaveLength(1);
      expect(result.current.focus).toBeNull();
    });

    it('is asked for once at a time, and says why it failed', async () => {
      const answer = deferred<unknown>();
      host.noteMoment.mockReturnValueOnce(answer.promise);
      const { result } = await renderTimeline();
      act(() => {
        result.current.noteMoment();
        result.current.noteMoment();
      });
      expect(host.noteMoment).toHaveBeenCalledTimes(1);
      expect(result.current.noting).toBe(true);

      await act(async () => answer.reject(new Error('Cannot connect to Logseq')));
      expect(result.current).toMatchObject({
        noting: false,
        noteError: 'Cannot connect to Logseq',
      });

      host.noteMoment.mockRejectedValueOnce(undefined);
      act(() => void result.current.noteMoment());
      expect(result.current.noteError).toBeNull();
      await flush();
      expect(result.current.noteError).toBe("Couldn't note the time");
    });
  });

  it('jumps, and says when it cannot', async () => {
    const { result } = await renderTimeline();
    act(() => void result.current.seek(520));
    await flush();
    expect(host.seek).toHaveBeenCalledWith({ url: A, seconds: 520 });
    expect(result.current.clock.get()?.seconds).toBe(520);
    expect(result.current.seekError).toBeNull();

    host.seek.mockResolvedValueOnce(false);
    act(() => void result.current.seek(1));
    await flush();
    expect(result.current.seekError).toBe("Couldn't jump to this time");

    host.seek.mockRejectedValueOnce(new Error('Receiving end does not exist'));
    act(() => void result.current.seek(1));
    await flush();
    expect(result.current.seekError).toBe("Couldn't jump to this time");
  });
});
