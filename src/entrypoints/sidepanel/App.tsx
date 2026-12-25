import { useCallback, useEffect, useRef, useState } from 'react';
import { SidebarPanel } from '@/components/SidebarPanel';
import { useActiveTab } from '@/hooks/use-active-tab';
import { useClipActions } from '@/hooks/use-clip-actions';
import { ruledTemplateId, useClipTemplates } from '@/hooks/use-clip-templates';
import { useCommandShortcuts } from '@/hooks/use-command-shortcuts';
import { useLogseqSearch } from '@/hooks/use-logseq-search';
import { usePageHighlights } from '@/hooks/use-page-highlights';
import { usePageRecall } from '@/hooks/use-page-recall';
import { useVideoTimeline } from '@/hooks/use-video-timeline';
import { sendMessage } from '@/types/messaging';
import log from '@/utils/logger';
import { openLogseqLinksFromBackground } from '@/utils/logseq-links';
import { useTranslation } from '@/i18n/react';

/**
 * This page has no tab of its own, so `logseq:openLink` (which opens the link
 * in its sender's tab) would be ignored. `app:openPage` has the background
 * open it in the active tab, the page beside this sidebar; a `logseq:` URL
 * launches Logseq and leaves that page where it is.
 */
const openInActiveTab = (url: string) => sendMessage('app:openPage', { url });

const openSettings = () => {
  sendMessage('app:openOptions').catch((error) =>
    log.error('Failed to open the options page:', error),
  );
};

/**
 * The highlights of the page in the active tab and what Logseq has about it,
 * in the browser sidebar (Chrome and Edge side panel, Firefox sidebar). It
 * only holds what it can read again on mount, from the active tab and from
 * storage: Edge reloads the side panel when the tab changes.
 */
export default function App() {
  const { t } = useTranslation();
  const { tab, loading: tabLoading } = useActiveTab();
  const url = tab?.url ?? null;
  const { highlights, removedFromLogseq, notice, setNotice, deleteHighlight, updateNote } =
    usePageHighlights(url);
  const {
    retry: retryRecall,
    refresh: refreshRecall,
    ...recall
  } = usePageRecall(url);
  // Not tied to the page: it stays while the tab changes, until cleared.
  const search = useLogseqSearch();

  const tabId = tab?.id;

  // Whether the page has a selection to clip. This page is not told when it
  // changes, so it asks the page's content script whenever it may have:
  // for another page, when this sidebar gets focus (a click in it, coming
  // back from the page), and when the pointer comes over the clip buttons.
  // The last two come before any click on them. Without a content script
  // (browser pages, the PDF viewer, ...) there is none.
  const [canClipSelection, setCanClipSelection] = useState(false);
  const latestCheck = useRef(0);
  const checkSelection = useCallback(() => {
    const thisCheck = ++latestCheck.current;
    if (tabId === undefined || !url) {
      setCanClipSelection(false);
      return;
    }
    const settle = (has: boolean) => {
      if (thisCheck === latestCheck.current) setCanClipSelection(has);
    };
    sendMessage('content:hasSelection', undefined, tabId).then(
      (has) => settle(has === true),
      () => settle(false),
    );
  }, [tabId, url]);
  useEffect(() => {
    checkSelection();
    window.addEventListener('focus', checkSelection);
    return () => window.removeEventListener('focus', checkSelection);
  }, [checkSelection]);

  // This page has no tab: the clips name the one beside it.
  const clipTemplates = useClipTemplates(url);
  // The main buttons name the rule winner of the page, if there is one.
  const mainTemplateId = ruledTemplateId(clipTemplates);
  const shortcuts = useCommandShortcuts();
  const clip = useClipActions(
    {
      clipPage: (picked) => {
        const templateId = picked ?? mainTemplateId;
        return sendMessage('logseq:clipPage', {
          tabId,
          ...(templateId !== undefined && { templateId }),
        });
      },
      clipSelection: async (picked) => {
        const templateId = picked ?? mainTemplateId;
        if (tabId === undefined) throw new Error(t('sidebar.errors.noTab'));
        // The same command as the "Clip selection" context menu item; a
        // failure is shown here, not in the page.
        await sendMessage(
          'content:quickCaptureWithSelection',
          { feedback: 'sender', ...(templateId !== undefined && { templateId }) },
          tabId,
        );
      },
      // The clip mentions the page: Logseq has one more block about it.
      onClipped: refreshRecall,
      // A clipped selection is gone from the page.
      onSettled: checkSelection,
    },
    url,
  );

  // The video is in the page: its content script reads, notes and moves it.
  const video = useVideoTimeline(url, {
    readState: async () => sendMessage('content:videoState', undefined, tabId),
    noteMoment: async () => sendMessage('content:noteVideoMoment', undefined, tabId),
    seek: async (moment) => sendMessage('content:seekVideo', moment, tabId),
  });

  // `logseq:` links are opened by the background, like in the sidebar drawn
  // on pages: followed here, they would load in this page.
  const root = useRef<HTMLDivElement>(null);
  useEffect(
    () => openLogseqLinksFromBackground(root.current!, openInActiveTab),
    [],
  );

  const handleSelect = async (id: string) => {
    if (!tab) return;
    setNotice(null);
    try {
      const found = await sendMessage(
        'content:scrollToHighlight',
        { id },
        tab.id,
      );
      if (!found) setNotice(t('sidebar.errors.highlightNotFound'));
    } catch (error) {
      // There is no content script in the tab: a restricted page, or a tab
      // that was already open when the extension was installed or updated.
      log.warn('Failed to scroll to the highlight:', error);
      setNotice(t('sidebar.errors.reloadPage'));
    }
  };

  const status =
    tabLoading || (url && highlights === null)
      ? 'loading'
      : !url || !highlights
      ? 'unavailable'
      : 'ready';

  return (
    <div ref={root} className="h-screen">
      <SidebarPanel
        status={status}
        highlights={highlights ?? []}
        removedFromLogseq={removedFromLogseq}
        notice={notice}
        onSelect={handleSelect}
        onDelete={deleteHighlight}
        onUpdateNote={updateNote}
        recall={recall}
        onRetryRecall={retryRecall}
        search={search}
        video={video}
        clip={clip}
        templates={clipTemplates}
        shortcuts={shortcuts}
        canClipSelection={canClipSelection}
        onClipActionsPointerEnter={checkSelection}
        onOpenSettings={openSettings}
      />
    </div>
  );
}
