import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';

const sendMessage = vi.hoisted(() => vi.fn());
vi.mock('@/types/messaging', () => ({ sendMessage }));

import log from '@/utils/logger';
import { noteVideoMoment, onNoteVideoMoment, onSeekVideo, readVideo, seekVideo } from './video';

const VIDEO = 'https://www.youtube.com/watch?v=abc';
const setURL = (url: string) =>
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);

const play = vi.fn();
const pause = vi.fn();

/** Adds a <video> of `width` x `height` at `time` to `parent`. */
const addVideo = (parent: Element, width: number, height: number, time: number) => {
  const video = document.createElement('video');
  video.getBoundingClientRect = () => ({ width, height }) as DOMRect;
  let currentTime = time;
  Object.defineProperty(video, 'currentTime', {
    get: () => currentTime,
    set: (next: number) => (currentTime = next),
  });
  Object.assign(video, { play, pause });
  parent.append(video);
  return video;
};

const addPlayer = (html: string) => {
  document.body.insertAdjacentHTML('beforeend', html);
  return document.body.lastElementChild!;
};
const PLAYER = '<div id="movie_player" class="html5-video-player"></div>';

describe('the video of the page', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    sendMessage.mockReset().mockResolvedValue({ uuid: 'm1' });
    play.mockReset();
    pause.mockReset();
    document.body.innerHTML = '';
    document.title = '(3) A talk - YouTube';
    setURL(`${VIDEO}&list=PL1&t=5s`);
    vi.spyOn(log, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    // Nothing here may touch the playback.
    expect(play).not.toHaveBeenCalled();
    expect(pause).not.toHaveBeenCalled();
    setURL('http://localhost:3000/');
    vi.restoreAllMocks();
  });

  it('is read with its canonical URL, in whole seconds', () => {
    addVideo(addPlayer(PLAYER), 640, 360, 1082.9);
    expect(readVideo()).toEqual({ url: VIDEO, seconds: 1082 });
  });

  it('is none on a page without a video, or that is not a video page', () => {
    expect(readVideo()).toBeNull();
    addVideo(addPlayer(PLAYER), 640, 360, 10);
    setURL('https://www.youtube.com/');
    expect(readVideo()).toBeNull();
    setURL('https://one.example/watch?v=abc');
    expect(readVideo()).toBeNull();
  });

  it('is the one of the player, not a preview, even a larger one', () => {
    addVideo(addPlayer('<div id="inline-preview-player"></div>'), 800, 450, 3);
    addVideo(addPlayer(PLAYER), 640, 360, 60);
    expect(readVideo()?.seconds).toBe(60);
  });

  it('is the largest one that is drawn when there is no known player', () => {
    addVideo(document.body, 160, 90, 1);
    addVideo(document.body, 640, 360, 2);
    addVideo(document.body, 0, 0, 3);
    expect(readVideo()?.seconds).toBe(2);
  });

  it('skips the hidden player of the page before', () => {
    addVideo(addPlayer(PLAYER), 0, 0, 60);
    addVideo(addPlayer('<div id="shorts-player"></div>'), 360, 640, 7);
    expect(readVideo()?.seconds).toBe(7);
  });

  it('has no time while an ad plays', () => {
    const player = addPlayer(PLAYER);
    addVideo(player, 640, 360, 4);
    player.classList.add('ad-showing');
    expect(readVideo()).toEqual({ url: VIDEO, seconds: null });
  });

  describe('noting', () => {
    it('sends the time of the call, whatever the video does after', async () => {
      const video = addVideo(addPlayer(PLAYER), 640, 360, 1082);
      const noted = noteVideoMoment();
      video.currentTime = 1090;
      document.title = 'Another - YouTube';
      await expect(noted).resolves.toEqual({ uuid: 'm1' });
      expect(sendMessage).toHaveBeenCalledExactlyOnceWith('logseq:noteVideoMoment', {
        url: VIDEO,
        title: 'A talk',
        seconds: 1082,
      });
    });

    it('says why there is nothing to note', async () => {
      await expect(noteVideoMoment()).rejects.toThrow('No video to note on this page.');
      const player = addPlayer(PLAYER);
      addVideo(player, 640, 360, 4);
      player.classList.add('ad-showing');
      await expect(noteVideoMoment()).rejects.toThrow("Can't note a time while an ad is playing.");
      expect(sendMessage).not.toHaveBeenCalled();
    });

    it('is a command of this extension only', async () => {
      addVideo(addPlayer(PLAYER), 640, 360, 4);
      const id = fakeBrowser.runtime.id;
      await expect(onNoteVideoMoment({ sender: { id: 'other' } })).rejects.toThrow();
      expect(sendMessage).not.toHaveBeenCalled();
      await expect(onNoteVideoMoment({ sender: { id } })).resolves.toEqual({ uuid: 'm1' });
      // The sidebar page, open in a tab.
      await expect(onNoteVideoMoment({ sender: { id, tab: { id: 1 } } })).resolves.toEqual({ uuid: 'm1' });
    });
  });

  describe('jumping', () => {
    it('moves the video that plays, and no other', () => {
      const video = addVideo(addPlayer(PLAYER), 640, 360, 10);
      expect(seekVideo({ url: 'https://www.youtube.com/watch?v=other', seconds: 520 })).toBe(false);
      expect(video.currentTime).toBe(10);
      expect(seekVideo({ url: VIDEO, seconds: 520 })).toBe(true);
      expect(video.currentTime).toBe(520);
    });

    it('leaves an ad alone', () => {
      const player = addPlayer(PLAYER);
      const video = addVideo(player, 640, 360, 4);
      player.classList.add('ad-showing');
      expect(seekVideo({ url: VIDEO, seconds: 520 })).toBe(false);
      expect(video.currentTime).toBe(4);
    });

    it('is a command of this extension only, with a time', () => {
      const video = addVideo(addPlayer(PLAYER), 640, 360, 10);
      const id = fakeBrowser.runtime.id;
      const data = { url: VIDEO, seconds: 520 };
      expect(onSeekVideo({ data: { ...data, seconds: NaN }, sender: { id } })).toBe(false);
      expect(video.currentTime).toBe(10);
      expect(onSeekVideo({ data, sender: { id } })).toBe(true);
      expect(onSeekVideo({ data, sender: { id, tab: { id: 1 } } })).toBe(true);
      expect(video.currentTime).toBe(520);
    });
  });
});
