import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { contentEvents } from '@/utils/content-events';
import { templates } from '@/utils/storage';
import { formatVideoTime } from '@/utils/video';
import { zIndex } from '@/utils/z-index';
import log from '@/utils/logger';

/** How long the confirmation of a clip stays, in ms. */
export const CLIP_TOAST_MS = 4_000;

interface Saved {
  page: string;
  /** The time of a video moment. */
  time?: string;
}

/**
 * Where a clip made from the page was saved (shortcut, context menu, float
 * button). Only with two or more templates: with one, a clip is saved as it
 * always was, with no word about it. A moment of a video always gets one, with
 * its time. Inline px, like the clip error: it must not depend on the host
 * page's stylesheet or rem size.
 */
export const ClipToast = () => {
  const [saved, setSaved] = useState<Saved | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current = true;
    const show = (next: Saved) => {
      setSaved(next);
      clearTimeout(timer);
      timer = setTimeout(() => setSaved(null), CLIP_TOAST_MS);
    };
    const offClipped = contentEvents.on('clipped', ({ result, feedback }) => {
      if (feedback !== 'page') return;
      void (async () => {
        try {
          if ((await templates.getValue()).length < 2 || !current) return;
        } catch (error) {
          // The clip is done: the confirmation is a convenience.
          log.debug('[ClipToast] Not shown', error);
          return;
        }
        show({ page: result.page });
      })();
    });
    const offVideoNoted = contentEvents.on('videoNoted', ({ page, seconds }) =>
      show({ page, time: formatVideoTime(seconds) }),
    );
    return () => {
      current = false;
      offClipped();
      offVideoNoted();
      clearTimeout(timer);
    };
  }, []);

  if (!saved) return null;

  return (
    <div
      role="status"
      data-clip-toast
      onClick={() => setSaved(null)}
      style={{
        position: 'fixed',
        right: '16px',
        bottom: '16px',
        zIndex,
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        maxWidth: 'min(360px, calc(100vw - 32px))',
        padding: '8px 12px',
        background: 'var(--background)',
        color: 'var(--foreground)',
        border: '1px solid var(--border)',
        borderRadius: '8px',
        boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06)',
        font: '13px/18px system-ui, -apple-system, "Segoe UI", sans-serif',
        cursor: 'pointer',
      }}
    >
      <Check
        aria-hidden
        size={14}
        strokeWidth={2.5}
        style={{ flex: 'none', color: 'var(--primary)' }}
      />
      {saved.time && (
        <span
          data-clip-toast-time
          style={{
            flex: 'none',
            padding: '2px 6px',
            borderRadius: '5px',
            background: 'color-mix(in oklab, var(--highlight) 32%, transparent)',
            font: '600 12px/16px ui-monospace, SFMono-Regular, Menlo, monospace',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {saved.time}
        </span>
      )}
      <span
        data-clip-toast-page
        style={{
          fontWeight: 600,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {saved.page}
      </span>
    </div>
  );
};
