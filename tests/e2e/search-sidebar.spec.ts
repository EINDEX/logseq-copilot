import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { googleUrl, type GoogleRightColumn } from './pages';

// `chrome` inside ext.evaluate() callbacks (the extension's background).
declare const chrome: typeof import('wxt/browser').browser;

test.describe('search engine sidebar', () => {
  test('shows seeded blocks for the Google query and highlights the keyword', async ({ page, ext }) => {
    await ext.connect();
    await page.goto(googleUrl('copilot'));

    const sidebar = page.locator('#rhs logseq-copilot-search-engine');
    await expect(sidebar.getByText('Copilot Test Page', { exact: true })).toBeVisible();
    // Two hits per page first, the rest behind "+N".
    const more = sidebar.getByRole('button', { name: /^Show \d+ more$/ });
    if (await more.count()) await more.first().click();
    await expect(sidebar.getByText('Hello from copilot integration test')).toBeVisible();
    await expect(sidebar.locator('mark', { hasText: /^copilot$/i }).first()).toBeVisible();
    // The E2E build uses open shadow roots, which is what lets the locators
    // above see inside.
    expect(
      await page.evaluate(() => document.querySelector('logseq-copilot-search-engine')?.shadowRoot !== null),
    ).toBe(true);
  });

  // Opened by the page, the browser asks whether www.google.com may open
  // Logseq; the background opens it in the page's tab instead
  // (src/utils/logseq-links.ts).
  test('opens Logseq links from the background, not from the page', async ({ page, ext }) => {
    await ext.connect();
    await page.goto(googleUrl('copilot'));

    const sidebar = page.locator('#rhs logseq-copilot-search-engine');
    const pageRow = sidebar.locator('a.lc-page-row', { hasText: 'Copilot Test Page' });
    await expect(pageRow).toBeVisible();
    const href = await pageRow.getAttribute('href');
    expect(href).toMatch(/^logseq:\/\/graph\/.+\?page=/);

    // Record what the background opens instead of launching Logseq.
    const tabId = await ext.evaluate(async (url) => {
      const opened: { tabId: number; url?: string }[] = [];
      (globalThis as any).openedLinks = opened;
      const apis = new Set([(globalThis as any).browser, chrome].filter(Boolean));
      for (const api of apis) {
        api.tabs.update = async (tabId: number, props: { url?: string }) => {
          opened.push({ tabId, url: props.url });
          return {};
        };
      }
      const tabs = await chrome.tabs.query({});
      return tabs.find((t) => t.url === url)?.id;
    }, page.url());
    expect(tabId).toEqual(expect.any(Number));
    // Whether the page's own handling of the clicks (the navigation) was
    // cancelled: listeners on window run after the shadow root's.
    await page.evaluate(() => {
      const seen: string[] = [];
      (window as any).seenClicks = seen;
      for (const type of ['click', 'auxclick']) {
        window.addEventListener(type, (e) => seen.push(`${type}:${e.defaultPrevented}`));
      }
    });
    const address = page.url();
    const pages = page.context().pages().length;

    await pageRow.click();
    await pageRow.click({ button: 'middle' });

    const opened = () => ext.evaluate(() => (globalThis as any).openedLinks);
    await expect.poll(opened).toEqual([
      { tabId, url: href },
      { tabId, url: href },
    ]);
    expect(await page.evaluate(() => (window as any).seenClicks)).toEqual([
      'click:true',
      'auxclick:true',
    ]);
    expect(page.url()).toBe(address);
    expect(page.context().pages()).toHaveLength(pages);
  });

  test('follows the page theme (theme-detection on google.com)', async ({ page, ext }) => {
    await ext.connect();
    await page.goto(googleUrl('copilot'));

    const sidebar = page.locator('#rhs logseq-copilot-search-engine');
    await expect(sidebar.getByText('Copilot Test Page', { exact: true })).toBeVisible();
    const container = sidebar.locator('[data-theme-container]').first();
    await expect(container).not.toHaveClass(/\bdark\b/);

    // Google is detected by the body background luminance; a style change on
    // <body> re-runs the detection (setupThemeChangeListeners).
    await page.evaluate(() => {
      document.body.style.background = 'rgb(32, 33, 36)';
      document.body.style.color = 'rgb(232, 234, 237)';
    });
    await expect(container).toHaveClass(/\bdark\b/);

    await page.evaluate(() => {
      document.body.style.background = 'rgb(255, 255, 255)';
      document.body.style.color = 'rgb(32, 33, 36)';
    });
    await expect(container).not.toHaveClass(/\bdark\b/);
  });

  test.describe('position on Google', () => {
    const HOST = 'logseq-copilot-search-engine';

    /** Opens the results for "copilot" in a window `width` wide, with the card in it. */
    const open = async (page: Page, width: number, rhs: GoogleRightColumn) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(googleUrl('copilot', rhs));
      await expect(page.locator(HOST).getByText('Copilot Test Page', { exact: true })).toBeVisible();
    };

    /** Where the card and the results column are. */
    const boxes = async (page: Page) => {
      const card = (await page.locator(HOST).boundingBox())!;
      const results = (await page.locator('#center_col').boundingBox())!;
      const { clientWidth, scrollWidth } = await page.evaluate(() => {
        const { clientWidth, scrollWidth } = document.documentElement;
        return { clientWidth, scrollWidth };
      });
      return { card, results, clientWidth, scrollWidth };
    };

    const expectInWindow = ({ card, clientWidth, scrollWidth }: Awaited<ReturnType<typeof boxes>>) => {
      expect(card.x).toBeGreaterThanOrEqual(0);
      expect(card.x + card.width).toBeLessThanOrEqual(clientWidth);
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    };

    /** Where Google's right column is: 76px right of the results, level with them. */
    const expectBesideResults = (measured: Awaited<ReturnType<typeof boxes>>) => {
      const { card, results } = measured;
      expect(Math.abs(card.x - (results.x + results.width) - 76)).toBeLessThanOrEqual(2);
      expect(Math.abs(card.y - results.y)).toBeLessThanOrEqual(2);
      expect(card.width).toBeGreaterThanOrEqual(290);
      expect(card.width).toBeLessThanOrEqual(372);
      expectInWindow(measured);
    };

    test('without a right column: next to the results', async ({ page, ext }) => {
      await ext.connect();
      for (const width of [1600, 1280, 1140]) {
        await test.step(`${width}px`, async () => {
          await open(page, width, 'none');
          const measured = await boxes(page);
          expectBesideResults(measured);
          expect(Math.abs(measured.results.width - 652)).toBeLessThanOrEqual(1);
        });
      }
    });

    test('without a right column: next to the wider results of shopping queries', async ({ page, ext }) => {
      await ext.connect();
      await open(page, 1600, 'wide');
      const measured = await boxes(page);
      expect(Math.abs(measured.results.width - 876)).toBeLessThanOrEqual(1);
      expectBesideResults(measured);
    });

    test('without a right column: stays in the window when it gets narrower', async ({ page, ext }) => {
      await ext.connect();
      await open(page, 1600, 'none');
      await page.setViewportSize({ width: 1024, height: 900 });
      const measured = await boxes(page);
      expect(measured.clientWidth).toBeLessThanOrEqual(1024);
      expect(measured.card.x).toBeGreaterThanOrEqual(measured.results.x + measured.results.width);
      expectInWindow(measured);
    });

    test('above the results when there is no room next to them', async ({ page, ext }) => {
      await ext.connect();
      // At 780px Google hides the right column.
      for (const [width, rhs] of [[1024, 'none'], [780, 'panel']] as const) {
        await test.step(`${width}px, ${rhs}`, async () => {
          await open(page, width, rhs);
          await expect(page.locator(`#center_col > :first-child > ${HOST}`)).toBeVisible();
          const measured = await boxes(page);
          expect(Math.abs(measured.card.y - measured.results.y)).toBeLessThanOrEqual(2);
          expectInWindow(measured);
        });
      }
    });

    test('in the right column, above the knowledge panel', async ({ page, ext }) => {
      await ext.connect();
      await open(page, 1440, 'panel');
      await expect(page.locator(`#rhs > :first-child > ${HOST}`)).toBeVisible();
      expectBesideResults(await boxes(page));
    });

    // Switching the engine off leaves the card's empty container on the page.
    test('back in the same place when Google is switched off and on', async ({ page, ext }) => {
      await ext.connect();
      await open(page, 1600, 'none');
      const before = await boxes(page);
      // No engine at all, then the built-in ones again.
      await ext.setStorage({ searchEngineConfig: [] });
      await expect(page.locator(HOST)).toHaveCount(0);
      await ext.evaluate(() => chrome.storage.local.remove('searchEngineConfig'));
      await expect(page.locator(HOST).getByText('Copilot Test Page', { exact: true })).toBeVisible();
      const after = await boxes(page);
      expect(after.card.x).toBe(before.card.x);
      expect(after.card.y).toBe(before.card.y);
    });
  });
});
