import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Clock, LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { NoteEditor, VideoTimelineState } from '@/hooks/use-video-timeline';
import { useTranslation } from '@/i18n/react';
import type { VideoState, VideoTimelineEntry } from '@/types/video-note';
import { formatVideoTime } from '@/utils/video';

/** The id of the message about the last moment that was not noted. */
export const NOTE_TIME_ERROR_ID = 'note-time-error';

/** Notes the moment the video is at, with its time, which follows the video. */
export const NoteTimeButton = ({ video }: { video: VideoTimelineState }) => {
  const { t } = useTranslation();
  const seconds = useSyncExternalStore(video.clock.subscribe, video.clock.get)?.seconds ?? null;
  const Icon = video.noting ? LoaderCircle : Clock;
  return (
    <Button
      size="sm"
      disabled={seconds === null || video.noting}
      aria-describedby={video.noteError ? NOTE_TIME_ERROR_ID : undefined}
      // Like the clip buttons: a press leaves the page's selection alone.
      onMouseDown={(event) => event.preventDefault()}
      onClick={video.noteMoment}
      className="h-8 min-w-0 gap-1.5 px-2"
    >
      <Icon aria-hidden className={video.noting ? 'animate-spin' : undefined} />
      <span className="truncate tabular-nums">
        {seconds === null
          ? t('sidebar.video.adPlaying')
          : t('sidebar.video.noteTime', { time: formatVideoTime(seconds) })}
      </span>
    </Button>
  );
};

/**
 * Moments whose note is still being written though the list does not have them:
 * the video went on to the next one.
 */
const unlistedEditors = ({ url, entries, editors }: VideoTimelineState): NoteEditor[] =>
  url === null
    ? []
    : [...editors.values()].filter(
        (editor) =>
          editor.open &&
          (editor.draft.trim() !== '' || editor.saving) &&
          !entries.some(({ uuid }) => uuid === editor.uuid),
      );

/** Whether VideoTimeline shows any row. */
export const hasVideoRows = (video: VideoTimelineState) =>
  video.entries.length > 0 || unlistedEditors(video).length > 0;

/** The last moment the video has reached. */
const reachedMoment = (entries: VideoTimelineEntry[], state: VideoState | null) => {
  const seconds = state?.seconds ?? null;
  if (seconds === null) return undefined;
  return entries.filter((entry) => entry.seconds <= seconds).at(-1)?.uuid;
};

interface NoteInputProps {
  editor: NoteEditor;
  onDraft: (draft: string) => void;
  onSave: () => void;
  onClose: () => void;
}

/** Enter saves, Shift+Enter breaks the line, Escape puts the draft aside. */
const NoteInput = ({ editor, onDraft, onSave, onClose }: NoteInputProps) => {
  const { t } = useTranslation();
  const input = useRef<HTMLTextAreaElement>(null);
  const errorId = `note-error-${editor.uuid}`;

  // As tall as its text (Firefox has no field-sizing), borders included.
  useLayoutEffect(() => {
    const element = input.current!;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [editor.draft]);

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // The Enter and Escape of an input method pick or drop its candidate.
    // Safari ends the composition before that Enter: only its code tells.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      onSave();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };

  return (
    <>
      <textarea
        ref={input}
        rows={1}
        aria-label={t('common.note')}
        aria-invalid={!!editor.error || undefined}
        aria-describedby={editor.error ? errorId : undefined}
        aria-busy={editor.saving || undefined}
        placeholder={t('sidebar.video.notePlaceholder')}
        value={editor.draft}
        // Not disabled: that would drop the focus, and a failure needs it back.
        readOnly={editor.saving}
        onChange={(event) => onDraft(event.target.value)}
        onKeyDown={handleKeyDown}
        className="mt-1.5 block max-h-40 min-h-[30px] w-full resize-none rounded-md border border-input bg-background px-2 py-1 text-[13px] leading-[18px] text-foreground outline-none placeholder:text-muted-foreground read-only:opacity-60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 aria-invalid:border-destructive"
      />
      {editor.error && (
        <p id={errorId} role="alert" className="mt-1 break-words text-xs text-destructive">
          {editor.error}
        </p>
      )}
    </>
  );
};

const TIME_CLASS =
  'inline-flex h-5 shrink-0 items-center rounded-[5px] bg-highlight/32 px-1.5 font-mono text-xs font-semibold tabular-nums';

interface MomentRowProps {
  uuid: string;
  seconds: number;
  notes: string[];
  editor: NoteEditor | undefined;
  /** The video is here. */
  reached: boolean;
  /** Without it the moment is not in the video that plays. */
  onSeek?: () => void;
  /** The text of the row when no note is being written. */
  children?: ReactNode;
  video: VideoTimelineState;
}

/** One moment: its time, which jumps there, and what is noted about it. */
const MomentRow = ({
  uuid,
  seconds,
  notes,
  editor,
  reached,
  onSeek,
  children,
  video,
}: MomentRowProps) => {
  const { t } = useTranslation();
  const time = formatVideoTime(seconds);
  const open = !!editor?.open;
  return (
    <div
      data-moment={uuid}
      aria-current={reached || undefined}
      className={`flex items-start gap-2.5 rounded-lg px-1.5 py-[7px] ${
        open && editor.noted ? 'bg-highlight/16' : reached ? 'bg-accent' : ''
      }`}
    >
      {onSeek ? (
        <button
          type="button"
          aria-label={t('sidebar.video.jumpTo', { time })}
          onClick={onSeek}
          className={`${TIME_CLASS} cursor-pointer hover:bg-highlight/50 focus-visible:outline-2 focus-visible:outline-ring`}
        >
          {time}
        </button>
      ) : (
        <span className={TIME_CLASS}>{time}</span>
      )}
      <div className="min-w-0 flex-1 pt-px">
        {open ? (
          <>
            <NoteLines notes={notes} />
            {editor.noted && <div>{t('sidebar.video.noted')}</div>}
            <NoteInput
              editor={editor}
              onDraft={(draft) => video.setDraft(uuid, draft)}
              onSave={() => video.saveNote(uuid)}
              onClose={() => video.closeNote(uuid)}
            />
          </>
        ) : (
          children
        )}
      </div>
    </div>
  );
};

const NoteLines = ({ notes }: { notes: string[] }) => (
  <>
    {notes.map((note, index) => (
      <span key={index} className="block whitespace-pre-wrap break-words">
        {note}
      </span>
    ))}
  </>
);

/** Another element of the page is in full screen, over an in-page sidebar. */
const isBehindFullscreen = (element: Element) => {
  const root = element.getRootNode();
  const inPage = root instanceof ShadowRoot ? root.host : element;
  return !!document.fullscreenElement && !document.fullscreenElement.contains(inPage);
};

/**
 * The moments of the video in Logseq, by time, and the notes being written for
 * them. Nothing without any. It only renders its props, for both sidebars.
 */
export const VideoTimeline = ({
  video,
  visible,
}: {
  video: VideoTimelineState;
  /** False while the panel shows something else in its place. */
  visible: boolean;
}) => {
  const { t } = useTranslation();
  const { url, entries, editors, clock, focus } = video;
  const root = useRef<HTMLElement>(null);
  // Drawn again when the video reaches another moment, not every second.
  const reached = useSyncExternalStore(clock.subscribe, () => reachedMoment(entries, clock.get()));

  // Once for each request: the list is drawn again often, and must not take
  // the focus back from the page.
  const handled = useRef<VideoTimelineState['focus']>(null);
  useEffect(() => {
    if (!visible || !focus || handled.current === focus) return;
    handled.current = focus;
    const row = Array.from(
      root.current?.querySelectorAll<HTMLElement>('[data-moment]') ?? [],
    ).find((element) => element.dataset.moment === focus.uuid);
    const input = row?.querySelector('textarea');
    if (!row || !input || isBehindFullscreen(row)) return;
    // The browser sidebar. After the shortcut the keyboard is with the page
    // beside it, and Chrome leaves it there: the box is ready, one click away.
    // Only with the focus already in the panel (its button) can one type now.
    if (row.getRootNode() === document) window.focus();
    input.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'nearest' });
  }, [focus, visible]);

  if (!hasVideoRows(video)) return null;

  // One list with keys: a box that is typed in stays the same element, with its
  // focus, when the video goes on to the next one and its row leaves the list.
  const rows = [
    ...unlistedEditors(video).map((editor) => (
      <MomentRow
        key={editor.uuid}
        uuid={editor.uuid}
        seconds={editor.seconds}
        notes={[]}
        editor={editor}
        reached={false}
        onSeek={editor.url === url ? () => video.seek(editor.seconds) : undefined}
        video={video}
      />
    )),
    entries.length > 0 && (
      <h2
        key="heading"
        className="flex items-center gap-2 px-1.5 pb-1.5 text-xs font-medium text-muted-foreground"
      >
        {t('sidebar.video.heading')}
        <span className="ml-auto tabular-nums">{entries.length}</span>
      </h2>
    ),
    ...entries.map((entry) => (
      <MomentRow
        key={entry.uuid}
        uuid={entry.uuid}
        seconds={entry.seconds}
        notes={entry.notes}
        editor={editors.get(entry.uuid)}
        reached={entry.uuid === reached}
        onSeek={() => video.seek(entry.seconds)}
        video={video}
      >
        <button
          type="button"
          title={entry.notes.length > 0 ? t('sidebar.video.addNote') : undefined}
          onClick={() => video.openNote(entry)}
          className="block w-full cursor-text rounded-sm text-left focus-visible:outline-2 focus-visible:outline-ring"
        >
          {entry.notes.length > 0 ? (
            <NoteLines notes={entry.notes} />
          ) : (
            <span className="text-muted-foreground">{t('sidebar.video.addNote')}</span>
          )}
        </button>
      </MomentRow>
    )),
  ];

  return (
    <section
      ref={root}
      aria-label={t('sidebar.video.heading')}
      className="-mx-1.5 text-[13px] leading-[18px]"
    >
      {rows}
    </section>
  );
};
