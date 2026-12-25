import { defineConfig } from 'wxt';
import { version } from './package.json';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';
import istanbul from 'vite-plugin-istanbul';
import { remToPx, stripRegisteredProperties } from './src/utils/content-css';
import { dropUnsupportedSafariKeys } from './src/utils/safari-manifest';

// CI preview builds only (preview.yml, pr-preview.yml; see RELEASING.md), so
// they stand apart from the store version in the browser's extension list.
// Unset for release, dev and e2e builds, which keep the manifest as is.
// - WXT_PREVIEW_LABEL: put after the name, e.g. `Preview #104`.
// - WXT_PREVIEW_VERSION_NAME: Chromium's version_name, e.g.
//   `2.0.0-104-preview`. WXT leaves it out of Firefox builds.
const previewLabel = process.env.WXT_PREVIEW_LABEL || undefined;
const previewVersionName = process.env.WXT_PREVIEW_VERSION_NAME || undefined;
const name = previewLabel ? `Logseq Copilot ${previewLabel}` : 'Logseq Copilot';

// E2E coverage (integration.yml, tests/e2e/coverage.ts): only an E2E build
// (its own output folder, see outDirTemplate) can be instrumented, so the
// packaged and store builds never are.
const e2eCoverage =
  process.env.WXT_E2E === 'true' && process.env.E2E_COVERAGE === 'true';

export default defineConfig({
  srcDir: 'src',
  // E2E builds (WXT_E2E=true, open shadow roots) get their own output folder
  // so they can never be zipped or published by mistake.
  ...(process.env.WXT_E2E === 'true' && {
    outDirTemplate: '{{browser}}-mv{{manifestVersion}}{{modeSuffix}}-e2e',
  }),
  // Firefox defaults to MV2 in WXT; the store listing has always been MV3.
  manifestVersion: 3,
  manifest: ({ browser }) => ({
    version: version,
    ...(previewVersionName && { version_name: previewVersionName }),
    name,
    // public/_locales: the browser picks the language of its own UI, not the
    // UI language setting of the extension (src/locales/README.md).
    default_locale: 'en',
    description: '__MSG_extDescription__',
    // Firefox requires a string here; Chromium browsers take { email }.
    author:
      browser === 'firefox'
        ? 'eindex.lee@gmail.com'
        : { email: 'eindex.lee@gmail.com' },
    permissions: [
      'storage',
      'activeTab',
      'contextMenus',
      // The E2E tests read the content scripts' coverage counters with
      // scripting.executeScript (tests/e2e/coverage.ts).
      ...(e2eCoverage ? ['scripting'] : []),
    ],
    host_permissions: ['<all_urls>'],
    commands: {
      clip: {
        suggested_key: {
          default: 'Ctrl+Shift+U',
        },
        description: '__MSG_commandClip__',
      },
      // No default shortcut: any combination can clash with the browser's own
      // or another extension's. Users bind their own in the browser's shortcut
      // settings.
      'open-sidebar': {
        description: '__MSG_commandOpenSidebar__',
      },
      // No default shortcut, for the same reason. Saves the page, or the
      // selection, as a task (the Task template).
      'clip-task': {
        description: '__MSG_commandClipTask__',
      },
    },
    // The toolbar button opens the sidebar (src/entrypoints/background). WXT
    // only writes the action for a popup entrypoint, and there is none.
    action: {
      default_title: name,
      default_icon: {
        16: 'icon-16.png',
        32: 'icon-32.png',
        48: 'icon-48.png',
        128: 'icon-128.png',
        192: 'icon-192.png',
      },
    },
    // Pins the Chrome Web Store extension id. Chrome only: Firefox does not
    // know this field, and Edge Add-ons rejects a package that has it.
    ...(browser === 'chrome'
      ? {
          key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAnkAYeXnTWrNIu2h8D4xi9NHWLe0eTR3CX8DDw1c0qyCucaCKxkk/+gZcl89Ifyq5joXc/CeQrM3QVjrL1RAXrKZVqTNvBCUh1H1oJJ47nqkKKI6bNZVT8utjFTjDD1ZYXPYzQhsGuP/cY1wIrlhhIuawFW1h+UUwYlYQtS5FcjJ/RPrao+8KwJaS9p3Cei9rWXhE/PV19ZVOqOUx9ZSzj5/OYCB1u1VWFD5BlUbTXSbzyM/VvXZseAVruVy7oRHJ565AH/uPz2ZVL55Gz0LzcHw4HNRc2f+mSVAbHAuK7JDWtRlrZ3Fbav9qBrcVIAxTpnf5B2I2YMBMcu852Vkc3QIDAQAB',
        }
      : {}),
    browser_specific_settings: {
      gecko: {
        id: '{dbe73d0a-f6b8-474a-ad39-0d46a07e4525}',
        // MV3 host_permissions are only granted at install time from 127 on.
        strict_min_version: '127.0',
        // Data only goes to the user's own Logseq API server.
        data_collection_permissions: { required: ['none'] },
      },
    },
  }),
  hooks: {
    'build:manifestGenerated': (wxt, manifest) => {
      // Safari warns about keys it does not support.
      if (wxt.config.browser === 'safari') dropUnsupportedSafariKeys(manifest);
      // WXT takes the Firefox sidebar title from the <title> of the sidepanel
      // page, after the manifest option above is applied.
      if (previewLabel && manifest.sidebar_action?.default_title) {
        manifest.sidebar_action.default_title = name;
      }
    },
  },
  modules: ['@wxt-dev/module-react'],
  alias: {
    '@/*': path.resolve(__dirname, './src/*'),
  },
  vite: () => ({
    plugins: [
      tailwindcss(),
      e2eCoverage &&
        istanbul({
          include: ['src/**'],
          exclude: ['src/**/*.test.{ts,tsx}', 'src/components/ui/**'],
          extension: ['.ts', '.tsx'],
          cwd: __dirname,
          forceBuildInstrument: true,
        }),
      {
        // WXT lifts every @property rule of the content stylesheet into the
        // <head> of the page the extension runs on. Keep Tailwind's from
        // reaching the page, and the page's root font size from reaching the
        // in-page UI; extension pages (assets/*.css) keep theirs.
        name: 'logseq-copilot:content-css',
        // After Vite's own CSS plugin, which emits the stylesheet in this hook.
        enforce: 'post',
        generateBundle(_, bundle) {
          for (const [fileName, file] of Object.entries(bundle)) {
            if (
              file.type === 'asset' &&
              fileName.startsWith('content-scripts/') &&
              fileName.endsWith('.css')
            ) {
              file.source = remToPx(
                stripRegisteredProperties(file.source.toString()),
              );
            }
          }
        },
      },
    ],
    optimizeDeps: {
      // rollupOptions: true
    },
  }),
});
