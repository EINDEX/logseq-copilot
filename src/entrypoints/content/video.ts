import { t } from '@/i18n/core';
import { sendMessage } from '@/types/messaging';
import type { NotedMoment, VideoState } from '@/types/video-note';
import log from '@/utils/logger';
import { fromThisExtension, type MessageSenderLike } from '@/utils/message-sender';
import { canonicalVideoUrl, videoTitle } from '@/utils/video';

/*
 * The video of this page. Reading, noting and seeking leave it playing or
 * paused as it is.
 */

/** The players of the page itself, not the previews that play on hover. */
const MAIN_PLAYERS = '#movie_player, #shorts-player, .bpx-player-container';

const area = (video: HTMLVideoElement) => {
  const { width, height } = video.getBoundingClientRect();
  return width * height;
};

/**
 * The video the page is about: one that is drawn, in the site's main player if
 * there is one, the largest of them. Its whole box counts, not the part in the
 * viewport: with the page scrolled down to the comments a preview would win.
 */
const mainVideo = (): HTMLVideoElement | undefined => {
  const drawn = Array.from(document.querySelectorAll('video')).filter((video) => area(video) > 0);
  const main = drawn.filter((video) => video.closest(MAIN_PLAYERS));
  return (main.length > 0 ? main : drawn).sort((a, b) => area(b) - area(a))[0];
};

const findVideo = (): { video: HTMLVideoElement; state: VideoState } | null => {
  const url = canonicalVideoUrl(location.href);
  if (!url) return null;
  const video = mainVideo();
  if (!video) return null;
  // YouTube plays ads in the same element: the time is the ad's.
  const ad = !!video.closest('.html5-video-player.ad-showing');
  return { video, state: { url, seconds: ad ? null : Math.floor(video.currentTime) } };
};

export const readVideo = (): VideoState | null => findVideo()?.state ?? null;

/**
 * Notes the moment the video is at when this is called: the time is read before
 * anything is awaited. Rejects with a readable message.
 */
export const noteVideoMoment = async (): Promise<NotedMoment> => {
  const state = readVideo();
  if (!state) throw new Error(t('content.video.noVideo'));
  const { url, seconds } = state;
  if (seconds === null) throw new Error(t('content.video.adPlaying'));
  return sendMessage('logseq:noteVideoMoment', {
    url,
    title: videoTitle(document.title, url),
    seconds,
  });
};

/** False when the page does not play the video `url` (now): nothing is moved. */
export const seekVideo = ({ url, seconds }: { url: string; seconds: number }): boolean => {
  const found = findVideo();
  // In an ad the time to move would be the ad's.
  if (!found || found.state.url !== url || found.state.seconds === null) return false;
  found.video.currentTime = seconds;
  return true;
};

/**
 * `content:noteVideoMoment`, from the browser sidebar. Another content script
 * cannot send to this one, and the sidebar page may be open in a tab: the
 * sender only has to be this extension.
 */
export const onNoteVideoMoment = async ({
  sender,
}: {
  sender: MessageSenderLike;
}): Promise<NotedMoment> => {
  if (!fromThisExtension(sender)) {
    log.warn('[video] content:noteVideoMoment not from the extension, ignored');
    throw new Error(t('sidebar.errors.noteTime'));
  }
  return noteVideoMoment();
};

/** `content:seekVideo`, from the browser sidebar (see above). */
export const onSeekVideo = ({
  data,
  sender,
}: {
  data: { url: string; seconds: number };
  sender: MessageSenderLike;
}): boolean => {
  if (!fromThisExtension(sender) || !Number.isFinite(data?.seconds)) {
    log.warn('[video] content:seekVideo not from the extension, ignored');
    return false;
  }
  return seekVideo(data);
};
