import { BUILT_IN_TEMPLATES } from './default-templates';
import { storage } from '#imports';
import { HighlightData } from '@/types/highlight';
import type { NotedMoment, VideoNoteLocation } from '@/types/video-note';
import log from './logger';

export type LogseqCopliotConfig = {
  version: string;
  logseqHostName: string;
  logseqPort: number;
  logseqAuthToken: string;
  enableClipNoteFloatButton: boolean;
  highlightClippedText: boolean;
  /** Experimental: store the images of a clip in the graph's assets. */
  saveImagesToLogseq: boolean;
  /** Where the moments of a video go. */
  videoNoteLocation: VideoNoteLocation;
  clipNoteLocation: string;
  clipNoteCustomPage: string;
  clipNoteTemplate: string;
};

export interface LogseqCopliotSettingsV1 {
  logseqPortcol: string;
  logseqHost: string;
  logseqPort: number;
  logseqAuthToken: string;
}

/**
 * A tag of the graph the template editor offers: its name, and on a DB graph
 * the uuid of its class.
 */
export interface GraphTag {
  name: string;
  uuid?: string;
}

/**
 * A property of the graph the template editor offers. `type` is the type of
 * a DB graph's property (`default`, `url`, `date`, `number`, ...); a file
 * graph has no types.
 */
export interface GraphProperty {
  title: string;
  type?: string;
}

/** The kind of graph Logseq has open; null when Logseq cannot be reached. */
export type GraphKind = 'file' | 'db' | null;

export interface TemplateItemV1 {
  id: string;
  name: string;
  content: string;
  clipNoteLocation?: string;
  clipNoteCustomPage?: string;
  /**
   * 常用: offered in the picker panel of the clip shortcut and the float
   * button. The default template always counts as pinned; no template is
   * pinned until the user pins it (src/utils/template-choice.ts).
   */
  pinned?: boolean;
  /**
   * URL patterns of the pages this template is chosen for (see
   * src/utils/template-rules.ts). None until the user adds one.
   */
  rules?: string[];
}

export interface SearchEngineConfig {
  id: string;
  name: string;
  enabled: boolean;
  icon?: string;
  description?: string;
  isCustom?: boolean;
  // Custom search engine template fields
  urlPattern?: string; // Regex pattern or hostname to match
  querySelector?: string; // CSS selector or URL parameter to get search query
  elementSelector?: string; // CSS selector to find where to insert the Logseq Copilot
  insertPosition?: 'before' | 'after' | 'first' | 'last'; // Where to insert relative to the element
}

export interface AIProviderConfig {
  id: string;
  name: string;
  type: 'openai' | 'anthropic' | 'google' | 'ollama' | 'litellm' | 'custom';
  baseUrl?: string;
  apiKey: string;
  model: string;
  enabled: boolean;
  temperature?: number;
  maxTokens?: number;
  systemPrompt?: string;
}

export interface AIConfig {
  enabled: boolean;
  providers: AIProviderConfig[];
  defaultProvider?: string;
  autoRun: boolean;
  defaultContext: string;
}

export interface RecallRuleConfig {
  id: string;
  name: string;
  enabled: boolean;
  description?: string;
  // Shipped with the extension (src/utils/recall-builtin-rules.ts). A stored
  // rule with the same id is the user's override of it.
  builtin?: boolean;
  // URL matching patterns
  urlPattern: string; // Regex pattern to match URLs
  // Query processing rules
  queryProcessing: {
    // Remove hash fragments from URLs when searching
    ignoreHashFragments: boolean;
    // Remove query parameters from URLs when searching
    ignoreQueryParams: boolean;
    // Custom keywords to exclude from search
    excludeKeywords: string[];
    // Custom keywords to include/prioritize in search
    includeKeywords: string[];
    // URL path segments to ignore (for hash routers)
    ignorePathSegments: string[];
    // URL path segments the recall keeps (src/utils/recall-scope.ts):
    // undefined/0 = this page only, 2 on GitHub = the repository.
    scopeDepth?: number;
    // Query parameters that identify the content (`v` on YouTube); a page's
    // other parameters are ignored. Unset or empty: only tracking parameters
    // are ignored. ignoreQueryParams wins (src/utils/recall-url-match.ts).
    keepQueryParams?: string[];
    // Equivalent shapes of one page's URL, templates without a scheme such as
    // `youtube.com/watch?v={id}`; the first one is canonical.
    urlForms?: string[];
  };
  // Search scope restrictions
  searchScope: {
    // Only search in specific Logseq pages/namespaces
    restrictToPages?: string[];
    // Exclude specific pages/namespaces
    excludePages?: string[];
    // Only search in journal entries within date range
    journalDateRange?: {
      enabled: boolean;
      days: number; // Number of days to search back
    };
  };
  // Search result filtering
  resultFiltering: {
    // Minimum relevance score threshold
    minRelevanceScore?: number;
    // Maximum number of results to show
    maxResults?: number;
    // Prefer recent results
    prioritizeRecent: boolean;
  };
}

export const settings = storage.defineItem<LogseqCopliotSettingsV1>(
  'local:settings',
  {
    version: 1,
    fallback: {
      logseqPortcol: 'http',
      logseqHost: 'localhost',
      logseqPort: 12315,
      logseqAuthToken: '',
    },
  },
);

export const templates = storage.defineItem<TemplateItemV1[]>(
  'local:templates',
  {
    version: 1,
    fallback: BUILT_IN_TEMPLATES.map((template) => ({ ...template })),
  },
);

/**
 * The id of the default template: what the clip shortcut, the float button,
 * the first button of the sidebar and a clip without a template choice use.
 * `null` (never chosen), or the id of a template that is gone: the first
 * template (`resolveDefaultTemplate`, src/utils/template-choice.ts).
 */
export const defaultTemplateIdItem = storage.defineItem<string | null>(
  'local:defaultTemplateId',
  { fallback: null },
);

/**
 * The built-in search engines: the default config, and what upgrades add to
 * a saved config that lacks one of them or holds an older definition of one
 * (src/utils/migration.ts).
 */
export const BUILT_IN_SEARCH_ENGINES: SearchEngineConfig[] = [
  {
    id: 'google',
    name: 'Google',
    enabled: true,
    icon: '🔍',
    description: "The world's most popular search engine",
    isCustom: false,
    urlPattern: '\\.google(\\.com?)?(\\.[a-z]{2})?(\\.[a-z]{3})?$',
    querySelector: '?q',
    elementSelector: '#rhs',
    insertPosition: 'first',
  },
  {
    id: 'bing',
    name: 'Bing',
    enabled: true,
    icon: '🔷',
    description: "Microsoft's search engine with AI integration",
    isCustom: false,
    urlPattern: 'bing(\\.com?)?(\\.[a-z]{2})?$',
    querySelector: '?q',
    elementSelector: '#b_context',
    insertPosition: 'first',
  },
  {
    id: 'duckduckgo',
    name: 'DuckDuckGo',
    enabled: true,
    icon: '🦆',
    description: 'Privacy-focused search engine',
    isCustom: false,
    urlPattern: 'duckduckgo\\.com$',
    querySelector: '?q',
    elementSelector: '.js-react-sidebar',
    insertPosition: 'first',
  },
  {
    id: 'ecosia',
    name: 'Ecosia',
    enabled: true,
    icon: '🌱',
    description: 'Search engine that plants trees',
    isCustom: false,
    urlPattern: 'ecosia\\.org$',
    querySelector: '?q',
    elementSelector: '.layout__content .web .sidebar',
    insertPosition: 'first',
  },
  {
    id: 'yandex',
    name: 'Yandex',
    enabled: true,
    icon: '🔴',
    description: 'Russian search engine and web services',
    isCustom: false,
    urlPattern: 'yandex\\.(com|ru)$',
    querySelector: '?text',
    elementSelector: '#search-result-aside',
    insertPosition: 'first',
  },
  {
    id: 'searx',
    name: 'SearX',
    enabled: true,
    icon: '🔒',
    description: 'Privacy-respecting metasearch engine',
    isCustom: false,
    urlPattern: '^searx(ng)?\\.',
    querySelector: '?q',
    elementSelector: '#sidebar',
    insertPosition: 'first',
  },
  {
    id: 'baidu',
    name: 'Baidu',
    enabled: true,
    icon: '🐾',
    description: 'Leading Chinese search engine',
    isCustom: false,
    urlPattern: 'baidu\\.com',
    querySelector: '?wd',
    elementSelector: '#con-ar',
    insertPosition: 'first',
  },
  {
    id: 'kagi',
    name: 'Kagi',
    enabled: true,
    icon: '🔎',
    description: 'Ad-free, privacy-focused search',
    isCustom: false,
    urlPattern: 'kagi\\.com$',
    querySelector: '?q',
    elementSelector: 'div.right-content-box',
    insertPosition: 'first',
  },
  {
    id: 'startpage',
    name: 'Startpage',
    enabled: true,
    icon: '🛡️',
    description: 'Private search using Google results',
    isCustom: false,
    urlPattern: 'startpage\\.com$',
    querySelector: '#q',
    // The right column, next to the results (section#main).
    elementSelector: 'section#sidebar',
    insertPosition: 'first',
  },
  {
    id: 'brave',
    name: 'Brave Search',
    enabled: true,
    icon: '🦁',
    description: 'Independent search index from Brave',
    isCustom: false,
    urlPattern: 'search\\.brave\\.com$',
    querySelector: '?q',
    // The right column; above the results when the window has no room for
    // it (src/entrypoints/content/searchingEngines).
    elementSelector: '#mixed-side',
    insertPosition: 'first',
  },
];

export const searchEngineConfig = storage.defineItem<SearchEngineConfig[]>(
  'local:searchEngineConfig',
  {
    version: 2,
    fallback: BUILT_IN_SEARCH_ENGINES,
  },
);

export const aiConfig = storage.defineItem<AIConfig>('local:aiConfig', {
  version: 1,
  fallback: {
    enabled: false,
    providers: [],
    autoRun: false,
    defaultContext: '{{fullHtml}}',
  },
});

// Highlights storage - stores all user highlights across websites
export const highlights = storage.defineItem<HighlightData[]>(
  'local:highlights',
  {
    version: 1,
    fallback: [],
  },
);

/**
 * The highlights sidebar drawn on pages is open, in every tab: browsers
 * without a sidebar of their own (src/utils/sidebar.ts). `local`, not
 * `session`: Safari and Firefox do not reliably give content scripts the
 * session area. The background closes it when the browser starts.
 */
export const inPageSidebarOpenItem = storage.defineItem<boolean>(
  'local:inPageSidebarOpen',
  {
    fallback: false,
  },
);

/**
 * The sidebar drawn on pages is pinned, in every tab: the page makes room for
 * it instead of being covered (src/entrypoints/content/sidebar-dock.ts). It
 * stays pinned when the sidebar closes and opens again.
 */
export const inPageSidebarPinnedItem = storage.defineItem<boolean>(
  'local:inPageSidebarPinned',
  {
    fallback: false,
  },
);

/**
 * The user's choice of the sidebar drawn on pages over the browser's own
 * (options page). `null` until the user picks: then it follows Arc detection
 * (src/utils/sidebar.ts).
 */
export const inPageSidebarItem = storage.defineItem<boolean | null>(
  'local:inPageSidebar',
  {
    fallback: null,
  },
);

/**
 * A content script saw Arc's palette on a page. Arc has the side panel API
 * but never shows the panel. Kept: the toolbar button needs to know before
 * any page has loaded.
 */
export const arcDetectedItem = storage.defineItem<boolean>(
  'local:arcDetected',
  {
    fallback: false,
  },
);

// Recall rules storage - stores rules for customizing search behavior per website
export const recallRulesConfig = storage.defineItem<RecallRuleConfig[]>(
  'local:recallRulesConfig',
  {
    version: 1,
    fallback: [
      {
        id: 'default-spa',
        name: 'Single-page apps',
        enabled: true,
        description: 'Ignores the URL hash (#...) on single-page apps that route with it.',
        urlPattern: '.*',
        queryProcessing: {
          ignoreHashFragments: true,
          ignoreQueryParams: false,
          excludeKeywords: [],
          includeKeywords: [],
          ignorePathSegments: [],
        },
        searchScope: {
          journalDateRange: {
            enabled: false,
            days: 30,
          },
        },
        // No maxResults: this rule matches every site, and a limit here
        // capped every search (the sidebars) at 10 blocks. The result
        // lists show the first 10 and the rest behind "Show all".
        resultFiltering: {
          prioritizeRecent: false,
        },
      },
      {
        id: 'github-pr',
        name: 'GitHub Pull Request',
        enabled: false,
        description: 'Recalls notes about the same repository on GitHub pull requests and issues.',
        urlPattern: 'github\\.com.*/(pull|issues)/',
        queryProcessing: {
          ignoreHashFragments: true,
          ignoreQueryParams: true,
          excludeKeywords: [],
          includeKeywords: [],
          ignorePathSegments: ['files', 'commits'],
          // github.com/owner/repo
          scopeDepth: 2,
        },
        searchScope: {
          journalDateRange: {
            enabled: false,
            days: 30,
          },
        },
        // Not recent first: the page's own notes must stay above the
        // repository's (urlSearch returns them in that order).
        resultFiltering: {
          prioritizeRecent: false,
        },
      },
    ],
  },
);

// Define individual storage items for better type safety and default values
export const versionItem = storage.defineItem<string>('local:version', {
  fallback: '',
});

// Legacy (pre hostname/port split) full-URL key. Not part of the config any
// more: logseqHostName + logseqPort are the single source of truth, and
// upgrade.ts migrates and removes this key.
export const logseqHostItem = storage.defineItem<string>('local:logseqHost', {
  fallback: 'http://localhost:12315',
});

export const logseqHostNameItem = storage.defineItem<string>(
  'local:logseqHostName',
  {
    fallback: 'localhost',
  },
);

export const logseqPortItem = storage.defineItem<number>('local:logseqPort', {
  fallback: 12315,
});

export const logseqAuthTokenItem = storage.defineItem<string>(
  'local:logseqAuthToken',
  {
    fallback: import.meta.env.WXT_LOGSEQ_TOKEN || '',
  },
);

export const enableClipNoteFloatButtonItem = storage.defineItem<boolean>(
  'local:enableClipNoteFloatButton',
  {
    fallback: false,
  },
);

/** Highlight the text of a clipped selection on the page. */
export const highlightClippedTextItem = storage.defineItem<boolean>(
  'local:highlightClippedText',
  {
    fallback: true,
  },
);

/**
 * Experimental, off by default: a clip stores its images in the graph's assets
 * (background/logseq/image-assets.ts) instead of linking to their URLs.
 */
export const saveImagesToLogseqItem = storage.defineItem<boolean>(
  'local:saveImagesToLogseq',
  {
    fallback: false,
  },
);

/** A page per video by default, or today's journal (background/video-notes.ts). */
export const videoNoteLocationItem = storage.defineItem<VideoNoteLocation>(
  'local:videoNoteLocation',
  {
    fallback: 'videoPage',
  },
);

/**
 * The moment noted last, written by the background: the sidebar watches it to
 * show the moment. `at` makes noting the same moment again a change too.
 */
export const lastNotedMomentItem = storage.defineItem<
  (NotedMoment & { at: number }) | null
>('local:lastNotedMoment', { fallback: null });

export const clipNoteLocationItem = storage.defineItem<string>(
  'local:clipNoteLocation',
  {
    fallback: 'journal',
  },
);

export const clipNoteCustomPageItem = storage.defineItem<string>(
  'local:clipNoteCustomPage',
  {
    fallback: '',
  },
);

export const clipNoteTemplateItem = storage.defineItem<string>(
  'local:clipNoteTemplate',
  {
    fallback: `#[[Clip]] [{{title}}]({{url}})
{{content}}`,
  },
);

// Convenience function to get all configuration as an object
export const getLogseqCopliotConfig =
  async (): Promise<LogseqCopliotConfig> => {
    const [
      version,
      logseqHostName,
      logseqPort,
      logseqAuthToken,
      enableClipNoteFloatButton,
      highlightClippedText,
      saveImagesToLogseq,
      videoNoteLocation,
      clipNoteLocation,
      clipNoteCustomPage,
      clipNoteTemplate,
    ] = await Promise.all([
      versionItem.getValue(),
      logseqHostNameItem.getValue(),
      logseqPortItem.getValue(),
      logseqAuthTokenItem.getValue(),
      enableClipNoteFloatButtonItem.getValue(),
      highlightClippedTextItem.getValue(),
      saveImagesToLogseqItem.getValue(),
      videoNoteLocationItem.getValue(),
      clipNoteLocationItem.getValue(),
      clipNoteCustomPageItem.getValue(),
      clipNoteTemplateItem.getValue(),
    ]);

    return {
      version,
      logseqHostName,
      logseqPort,
      logseqAuthToken,
      enableClipNoteFloatButton,
      highlightClippedText,
      saveImagesToLogseq,
      videoNoteLocation,
      clipNoteLocation,
      clipNoteCustomPage,
      clipNoteTemplate,
    };
  };

// Convenience function to save partial configuration updates
export const saveLogseqCopliotConfig = async (
  updates: Partial<LogseqCopliotConfig>,
): Promise<void> => {
  log.debug('saveLogseqCopliotConfig', updates);

  const updatePromises: Promise<void>[] = [];

  if (updates.version !== undefined) {
    updatePromises.push(versionItem.setValue(updates.version));
  }
  if (updates.logseqHostName !== undefined) {
    updatePromises.push(logseqHostNameItem.setValue(updates.logseqHostName));
  }
  if (updates.logseqPort !== undefined) {
    updatePromises.push(logseqPortItem.setValue(updates.logseqPort));
  }
  if (updates.logseqAuthToken !== undefined) {
    updatePromises.push(logseqAuthTokenItem.setValue(updates.logseqAuthToken));
  }
  if (updates.enableClipNoteFloatButton !== undefined) {
    updatePromises.push(
      enableClipNoteFloatButtonItem.setValue(updates.enableClipNoteFloatButton),
    );
  }
  if (updates.highlightClippedText !== undefined) {
    updatePromises.push(
      highlightClippedTextItem.setValue(updates.highlightClippedText),
    );
  }
  if (updates.saveImagesToLogseq !== undefined) {
    updatePromises.push(
      saveImagesToLogseqItem.setValue(updates.saveImagesToLogseq),
    );
  }
  if (updates.videoNoteLocation !== undefined) {
    updatePromises.push(
      videoNoteLocationItem.setValue(updates.videoNoteLocation),
    );
  }
  if (updates.clipNoteLocation !== undefined) {
    updatePromises.push(
      clipNoteLocationItem.setValue(updates.clipNoteLocation),
    );
  }
  if (updates.clipNoteCustomPage !== undefined) {
    updatePromises.push(
      clipNoteCustomPageItem.setValue(updates.clipNoteCustomPage),
    );
  }
  if (updates.clipNoteTemplate !== undefined) {
    updatePromises.push(
      clipNoteTemplateItem.setValue(updates.clipNoteTemplate),
    );
  }

  await Promise.all(updatePromises);
};

// Export individual storage items for direct access if needed
export const storageItems = {
  version: versionItem,
  logseqHostName: logseqHostNameItem,
  logseqPort: logseqPortItem,
  logseqAuthToken: logseqAuthTokenItem,
  enableClipNoteFloatButton: enableClipNoteFloatButtonItem,
  highlightClippedText: highlightClippedTextItem,
  saveImagesToLogseq: saveImagesToLogseqItem,
  videoNoteLocation: videoNoteLocationItem,
  clipNoteLocation: clipNoteLocationItem,
  clipNoteCustomPage: clipNoteCustomPageItem,
  clipNoteTemplate: clipNoteTemplateItem,
} as const;

// The UI language setting, in a module of its own: i18n starts in every
// context without loading (and migrating) the items above.
export { uiLanguageItem } from '@/i18n/setting';
