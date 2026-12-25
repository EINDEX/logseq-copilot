/**
 * Notes on a video: the clip shortcut notes the time, the sidebar lists it and
 * takes a note for it, and a click on the time goes back there. Runs on both
 * graph types (LOGSEQ_VARIANT) with the real extension and Logseq.
 */
import type { Page } from '@playwright/test';
import { expect, nonce, test } from './fixtures';

/**
 * Puts a playing video in the player of the page. Without a source it stays at
 * the time it is set to, which the content script reads too: a property defined
 * here would not reach its world.
 */
const addPlayingVideo = (page: Page, title: string, seconds: number) =>
  page.evaluate(
    ({ title, seconds }) => {
      document.title = title;
      const player = document.createElement('div');
      player.id = 'movie_player';
      const video = document.createElement('video');
      video.muted = true;
      video.style.cssText = 'display: block; width: 640px; height: 360px';
      const events: string[] = [];
      for (const type of ['play', 'pause']) video.addEventListener(type, () => events.push(type));
      Object.assign(window, { videoEvents: events });
      player.append(video);
      document.body.prepend(player);
      void video.play().catch(() => {});
      video.currentTime = seconds;
    },
    { title, seconds },
  );

const videoState = (page: Page) =>
  page.evaluate(() => {
    const { currentTime, paused } = document.querySelector('video')!;
    return { currentTime, paused, events: (window as any).videoEvents as string[] };
  });

test.describe('video notes', () => {
  test('notes a time with the shortcut, takes a note for it and jumps back to it', async ({
    page,
    ext,
    logseq,
  }) => {
    const id = nonce('vnote');
    const title = `Talk ${id}`;
    const url = `https://www.youtube.com/watch?v=${id}`;
    const note = `Written while it plays ${id}`;

    await ext.connect();
    await page.goto(`${url}&list=PL1`);
    await page.waitForLoadState('load');
    await expect(page.locator('logseq-copilot-popup')).toBeAttached();
    await addPlayingVideo(page, `${title} - YouTube`, 1082);

    await ext.sendToTab(page, 'content:quickCapture');
    await expect(page.locator('logseq-copilot-popup [data-clip-toast-time]')).toHaveText('18:02');
    await expect(page.locator('logseq-copilot-popup [data-clip-toast-page]')).toHaveText(title);

    /** The noted times on the page of the video, with what is below them. */
    const text = (block: any): string => String(block.content ?? block.title ?? '').trim();
    const moments = async () => {
      const tree = await logseq.callApi('logseq.Editor.getPageBlocksTree', [title]);
      return (Array.isArray(tree) ? tree : [])
        .filter((block) => text(block).includes('&t='))
        .map((block) => [text(block), ...(block.children ?? []).map(text)]);
    };
    const moment = `[18:02](${url}&t=1082)`;
    await expect.poll(moments, { timeout: 30_000 }).toEqual([[moment]]);
    // A file graph re-reads a page file it has just created, which can give its
    // blocks new uuids: the sidebar reads the timeline after that.
    if (!logseq.isDB) await page.waitForTimeout(6_000);

    const sidebar = await ext.openSidePanel(page);
    await sidebar.expectButton('Jump to 18:02');
    await sidebar.clickButton('Add a note');
    await sidebar.fill('[data-moment] textarea', note);
    await sidebar.press('[data-moment] textarea', 'Enter');
    await sidebar.expectButton(note);
    await expect.poll(moments, { timeout: 30_000 }).toEqual([[moment, note]]);

    // Further on, and back with a click on the time. The video plays on: it was
    // started once, above, and never paused.
    await page.evaluate(() => {
      document.querySelector('video')!.currentTime = 1200;
    });
    await sidebar.clickButton('Jump to 18:02');
    await expect
      .poll(() => videoState(page))
      .toEqual({ currentTime: 1082, paused: false, events: ['play'] });
  });
});
