import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t } from '@/i18n/core';
import { sendMessage } from '@/types/messaging';
import type { NotedMoment, VideoState, VideoTimelineEntry } from '@/types/video-note';
import log from '@/utils/logger';
import { lastNotedMomentItem } from '@/utils/storage';
import { canonicalVideoUrl } from '@/utils/video';

/** How the sidebar reaches the video of the page. */
export interface VideoHost {
  /** Rejects when the page cannot be asked. */
  readState: () => Promise<VideoState | null>;
  /** Notes the moment the video is at. Rejects with the readable error. */
  noteMoment: () => Promise<unknown>;
  /** False when the page does not play the video `url` (now). */
  seek: (moment: { url: string; seconds: number }) => Promise<boolean>;
}

/**
 * Where the video is, read every second. Kept out of React state, so only what
 * shows the time is drawn again as it plays (useSyncExternalStore).
 */
export interface VideoClock {
  get: () => VideoState | null;
  subscribe: (listener: () => void) => () => void;
}

/** A note being written for a moment, open or put aside with a draft. */
export interface NoteEditor {
  /** The video of the moment, which may no longer be the one that plays. */
  url: string;
  uuid: string;
  seconds: number;
  draft: string;
  open: boolean;
  /** Opened by noting the moment just now. */
  noted: boolean;
  saving: boolean;
  /** Why the draft was not saved. */
  error: string | null;
}

export interface VideoTimelineState {
  /** The canonical URL of the page's video; null on other pages. */
  url: string | null;
  /** The page has a video to note. */
  hasVideo: boolean;
  clock: VideoClock;
  entries: VideoTimelineEntry[];
  /** Until the entries of the video were read for the first time. */
  loading: boolean;
  /** Why the entries could not be read. */
  error: string | null;
  retry: () => void;
  noting: boolean;
  /** Why the last moment was not noted. */
  noteError: string | null;
  noteMoment: () => void;
  /** Why the last jump went nowhere. */
  seekError: string | null;
  seek: (seconds: number) => void;
  editors: ReadonlyMap<string, NoteEditor>;
  /** The editor that should take the focus, a new object each time. */
  focus: { uuid: string } | null;
  openNote: (entry: VideoTimelineEntry) => void;
  setDraft: (uuid: string, draft: string) => void;
  /** Closes the editor; its draft is there when it opens again. */
  closeNote: (uuid: string) => void;
  saveNote: (uuid: string) => void;
}

const POLL_MS = 1000;

type Entries = Pick<VideoTimelineState, 'entries' | 'loading' | 'error'>;
const NO_ENTRIES: Entries = { entries: [], loading: false, error: null };

const isVisible = () => document.visibilityState === 'visible';

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

const createClock = () => {
  let state: VideoState | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    set: (next: VideoState | null) => {
      if (next?.url === state?.url && next?.seconds === state?.seconds) return;
      state = next;
      listeners.forEach((listener) => listener());
    },
  };
};

/** `entries` with a moment that was just noted, which may not be read back yet. */
const withMoment = (entries: VideoTimelineEntry[], { uuid, seconds }: NotedMoment) =>
  entries.some((entry) => entry.uuid === uuid)
    ? entries
    : [...entries, { uuid, seconds, notes: [] }].sort((a, b) => a.seconds - b.seconds);

/**
 * The video of the page at `url`, its moments in Logseq and the notes being
 * written for them. Used by both sidebars, which differ in how they reach the
 * page (`host`): no imports from the content script entrypoint. Does nothing
 * on pages without a video that can be noted.
 */
export function useVideoTimeline(url: string | null, host: VideoHost): VideoTimelineState {
  const videoUrl = useMemo(() => (url && canonicalVideoUrl(url)) || null, [url]);
  const [clock] = useState(createClock);
  const [hasVideo, setHasVideo] = useState(false);
  const [timeline, setTimeline] = useState<Entries>(NO_ENTRIES);
  const [noting, setNoting] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [seekError, setSeekError] = useState<string | null>(null);
  const [editors, setEditors] = useState<ReadonlyMap<string, NoteEditor>>(new Map());
  const [focus, setFocus] = useState<{ uuid: string } | null>(null);

  const latest = useRef({ host, videoUrl, editors });
  latest.current = { host, videoUrl, editors };

  useEffect(() => {
    setNoteError(null);
    setSeekError(null);
    if (!videoUrl) {
      clock.set(null);
      setHasVideo(false);
      return;
    }
    let sent = 0;
    let shown = 0;
    let timer: ReturnType<typeof setInterval> | undefined;
    const read = () => {
      const thisRead = ++sent;
      const settle = (state: VideoState | null) => {
        // Answers may come in any order; Infinity once this is over.
        if (thisRead <= shown) return;
        shown = thisRead;
        // The page may already be at the next video.
        const current = state?.url === videoUrl ? state : null;
        clock.set(current);
        setHasVideo(current !== null);
      };
      // Not reachable: a page that was open before the extension was installed.
      latest.current.host.readState().then(settle, () => settle(null));
    };
    const follow = () => {
      clearInterval(timer);
      if (!isVisible()) return;
      read();
      timer = setInterval(read, POLL_MS);
    };
    follow();
    document.addEventListener('visibilitychange', follow);
    return () => {
      shown = Infinity;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', follow);
    };
  }, [videoUrl, clock]);

  const latestLoad = useRef(0);
  const reading = useRef(false);
  const load = useCallback(() => {
    const thisLoad = ++latestLoad.current;
    const video = latest.current.videoUrl;
    reading.current = video !== null;
    if (!video) return;
    const settle = (next: (shown: Entries) => Entries) => {
      if (thisLoad !== latestLoad.current) return;
      reading.current = false;
      setTimeline(next);
    };
    sendMessage('logseq:videoTimeline', { url: video }).then(
      (entries) => settle(() => ({ entries, loading: false, error: null })),
      (error) => {
        log.warn('[useVideoTimeline] Failed to read the timeline:', error);
        settle((shown) => ({
          ...shown,
          loading: false,
          error: messageOf(error, t('sidebar.errors.videoTimeline')),
        }));
      },
    );
  }, []);

  useEffect(() => {
    setTimeline(videoUrl ? { ...NO_ENTRIES, loading: true } : NO_ENTRIES);
    // What is still written about another video stays; an empty box does not.
    setEditors((all) => {
      const kept = [...all].filter(([, editor]) => editor.draft.trim() || editor.saving);
      return kept.length === all.size ? all : new Map(kept);
    });
    load();
    if (!videoUrl) return;
    // It may have been edited in Logseq meanwhile. Coming back to the window
    // sends both events: one read is enough.
    const reload = () => {
      if (isVisible() && !reading.current) load();
    };
    window.addEventListener('focus', reload);
    document.addEventListener('visibilitychange', reload);
    return () => {
      latestLoad.current++;
      window.removeEventListener('focus', reload);
      document.removeEventListener('visibilitychange', reload);
    };
  }, [videoUrl, load]);

  const updateEditor = useCallback(
    (uuid: string, update: Partial<NoteEditor>) =>
      setEditors((all) => {
        const editor = all.get(uuid);
        return editor ? new Map(all).set(uuid, { ...editor, ...update }) : all;
      }),
    [],
  );

  /** Opens the editor of a moment with its draft, and closes the empty ones. */
  const openEditor = useCallback(
    (moment: Pick<NoteEditor, 'url' | 'uuid' | 'seconds'>, noted: boolean) => {
      setEditors((all) => {
        const next = new Map<string, NoteEditor>();
        for (const [uuid, editor] of all) {
          if (editor.draft.trim() || editor.saving) next.set(uuid, { ...editor, noted: false });
        }
        const { url, uuid, seconds } = moment;
        const before = next.get(uuid);
        return next.set(uuid, {
          url,
          uuid,
          seconds,
          draft: '',
          saving: false,
          error: null,
          ...before,
          open: true,
          noted,
        });
      });
      setFocus({ uuid: moment.uuid });
    },
    [],
  );

  // Moments noted by the shortcut, the button here, or another tab. Only what
  // is noted from now on: not the last one of before.
  useEffect(() => {
    if (!videoUrl) return;
    return lastNotedMomentItem.watch((moment) => {
      if (moment?.url !== videoUrl) return;
      setTimeline((shown) => ({ ...shown, entries: withMoment(shown.entries, moment) }));
      // Out of sight it must not take the focus.
      if (isVisible()) openEditor(moment, true);
      load();
    });
  }, [videoUrl, load, openEditor]);

  const busyNoting = useRef(false);
  const noteMoment = useCallback(async () => {
    if (busyNoting.current) return;
    busyNoting.current = true;
    const video = latest.current.videoUrl;
    setNoting(true);
    setNoteError(null);
    try {
      // What was noted comes back through lastNotedMomentItem.
      await latest.current.host.noteMoment();
    } catch (error) {
      log.error('[useVideoTimeline] Failed to note the time:', error);
      if (video === latest.current.videoUrl) {
        setNoteError(messageOf(error, t('sidebar.errors.noteTime')));
      }
    } finally {
      busyNoting.current = false;
      setNoting(false);
    }
  }, []);

  const seek = useCallback(async (seconds: number) => {
    const video = latest.current.videoUrl;
    if (!video) return;
    setSeekError(null);
    const found = await latest.current.host.seek({ url: video, seconds }).catch((error) => {
      log.warn('[useVideoTimeline] Failed to jump:', error);
      return false;
    });
    if (video !== latest.current.videoUrl) return;
    if (!found) {
      setSeekError(t('sidebar.errors.jumpVideo'));
      return;
    }
    // At once, not with the next read.
    clock.set({ url: video, seconds });
  }, [clock]);

  const openNote = useCallback(
    ({ uuid, seconds }: VideoTimelineEntry) => {
      const video = latest.current.videoUrl;
      if (video) openEditor({ url: video, uuid, seconds }, false);
    },
    [openEditor],
  );

  const setDraft = useCallback(
    (uuid: string, draft: string) => updateEditor(uuid, { draft, error: null }),
    [updateEditor],
  );

  const saving = useRef(new Set<string>());
  const closeNote = useCallback(
    (uuid: string) => {
      if (saving.current.has(uuid)) return;
      updateEditor(uuid, { open: false, noted: false, error: null });
    },
    [updateEditor],
  );

  const saveNote = useCallback(
    async (uuid: string) => {
      const editor = latest.current.editors.get(uuid);
      if (!editor || saving.current.has(uuid)) return;
      const note = editor.draft.trim();
      if (!note) {
        closeNote(uuid);
        return;
      }
      saving.current.add(uuid);
      updateEditor(uuid, { saving: true, error: null });
      try {
        await sendMessage('logseq:addVideoNote', { uuid, note });
        setEditors((all) => {
          const next = new Map(all);
          next.delete(uuid);
          return next;
        });
        if (editor.url === latest.current.videoUrl) {
          setTimeline((shown) => ({
            ...shown,
            entries: shown.entries.map((entry) =>
              entry.uuid === uuid ? { ...entry, notes: [...entry.notes, note] } : entry,
            ),
          }));
          load();
        }
      } catch (error) {
        log.error('[useVideoTimeline] Failed to save the note:', error);
        updateEditor(uuid, {
          saving: false,
          error: messageOf(error, t('sidebar.errors.saveNote')),
        });
      } finally {
        saving.current.delete(uuid);
      }
    },
    [closeNote, load, updateEditor],
  );

  return {
    url: videoUrl,
    hasVideo,
    clock,
    ...timeline,
    retry: load,
    noting,
    noteError,
    noteMoment,
    seekError,
    seek,
    editors,
    focus,
    openNote,
    setDraft,
    closeNote,
    saveNote,
  };
}
