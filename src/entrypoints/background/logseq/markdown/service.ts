import { ChangeBlockMarkerResult, LogseqBlockType } from '@/types/logseqBlock';
import LogseqClient from './client';
import { renderBlock, resolveBlockRefs } from '../tool';
import { LogseqServiceInterface } from '../interfaces';
import { throwIfClientError } from '../error';
import { blockUuid, writeClipBlocks } from '../clip-blocks';
import { createNoteBlockApi } from '../note-blocks';
import { findGroupTarget, type GroupRequest } from '../clip-group';
import { expandClips } from '../clip-recall';
import type { ClipBlock } from '@/utils/clip-template';
import type { GraphProperty, GraphTag } from '@/utils/storage';
import log from '@/utils/logger';
import type { RecallResult } from '@/types/recall';
import { recall, type RecallOptions } from '../recall/recall';
import { FileRecallSource } from '../recall/file-source';
import { moreBlocks } from './more-blocks';
import { createFileImageStore } from './image-store';
import { apiPage, blocksWithQuery, readTextRows } from '../page-blocks';
import type { ImageFile } from '../image-assets';
import {
  mentionsScope,
  mentionsTerm,
  scopePrefixes,
  storedHostPath,
} from '@/utils/recall-scope';
import {
  blockMatchesPage,
  searchTermsFor,
  type UrlMatchOptions,
} from '@/utils/recall-url-match';
import { t } from '@/i18n/core';

/**
 * Blocks a search answers at most: a full `App.search` answer (10 blocks)
 * is completed by a full-text query up to this many (see more-blocks.ts).
 */
export const MAX_SEARCH_BLOCKS = 50;

/** Pages that some block or page has as a tag (`tags::`). */
const TAGGED_PAGES_QUERY =
  '[:find ?n :where [?x :block/tags ?p] [?p :block/original-name ?n]]';

/** Every property key in use: `properties-order` lists the keys of an entity. */
const PROPERTY_KEYS_QUERY =
  '[:find ?k :where [?b :block/properties-order ?o] [(identity ?o) [?k ...]]]';

/** Keys Logseq writes for itself (hidden in its own UI). */
const HIDDEN_PROPERTY_KEYS = new Set([
  'id',
  'collapsed',
  'heading',
  'background-color',
  'card-last-interval',
  'card-repeats',
  'card-ease-factor',
  'card-next-schedule',
  'card-last-reviewed',
  'card-last-score',
  'created-at',
  'updated-at',
]);

export default class LogseqService implements LogseqServiceInterface {
  public client: LogseqClient = new LogseqClient();

  private images = createFileImageStore(this.client);
  public readonly imageAssetLimit = this.images.imageAssetLimit;
  public saveImageAsset = (image: ImageFile, title: string) =>
    this.images.saveImageAsset(image, title);

  private noteBlocks = createNoteBlockApi(this.client, () => this.getGraph());
  public readBlock = (uuid: string) => this.noteBlocks.readBlock(uuid);
  public insertChildBlock = (parentUuid: string, content: string) =>
    this.noteBlocks.insertChildBlock(parentUuid, content);
  public updateBlockText = (uuid: string, content: string) =>
    this.noteBlocks.updateBlockText(uuid, content);
  public removeBlock = (uuid: string) => this.noteBlocks.removeBlock(uuid);

  public async getGraph() {
    const graph = throwIfClientError(await this.client.getGraph());
    return graph.name;
  }

  public async showMsg(message: string) {
    return await this.client.showMsg(message);
  }

  public async getVersion() {
    return (throwIfClientError(await this.client.getVersion()) as any).version;
  }

  private async searchGraph(graphName: string, query: string) {
    const result: any = await this.client.search(query);
    result.blocks = await Promise.all(
      result.blocks.map(async (block: any) => {
        return await this.getBlock(block['block/uuid'], graphName, query);
      }),
    );
    const extra = await moreBlocks(
      this.client,
      query,
      result.blocks.map((block: LogseqBlockType) => block.uuid),
      MAX_SEARCH_BLOCKS,
    );
    result.blocks.push(
      ...(await Promise.all(
        extra.map((block) => this.prepareBlock(block, graphName, query)),
      )),
    );
    result.pages = await Promise.all(
      result.pages.map(async (page: string) => {
        return await this.client.getPage({
          name: page,
        });
      }),
    );

    result.count = result.blocks.length + result.pages.length;
    result.graph = graphName;
    return result;
  }

  /** Page name, block ref texts and HTML of a block read from the API. */
  private async prepareBlock(block: any, graph: string, query?: string) {
    if (!block.page?.name) {
      block.page = await this.client.getPage(block.page);
    }
    await resolveBlockRefs(block, (uuid) => this.client.getBlockViaUuid(uuid));
    return renderBlock(block, graph, query);
  }

  public async search(query: string) {
    const graph = await this.getGraph();
    log.debug(`Markdown Graph Name: ${graph}`);
    const resp = {
      msg: 'success',
      status: 200,
      response: await this.searchGraph(graph, query),
    };
    return resp;
  }

  public async getBlock(
    blockUuid: string,
    graph: string,
    query?: string,
    includeChildren: boolean = false,
  ) {
    const block = await this.client.getBlockViaUuid(blockUuid, {
      includeChildren,
    });
    block.page = await this.client.getPage(block.page);
    await resolveBlockRefs(block, (uuid) => this.client.getBlockViaUuid(uuid));
    return renderBlock(block, graph, query);
  }

  public async urlSearch(
    url: URL,
    opt: { scopeDepth?: number } & UrlMatchOptions = {},
  ) {
    const graph = await this.getGraph();
    const blockUuidSet = new Set();
    const blocks: LogseqBlockType[] = [];

    const blockAdd = (block: LogseqBlockType) => {
      if (blockUuidSet.has(block.uuid)) {
        return;
      }
      blockUuidSet.add(block.uuid);
      blocks.push(block);
    };

    const find = async (
      url: string,
      keep: (block: LogseqBlockType) => boolean = () => true,
    ) => {
      const results: LogseqBlockType[] = await this.client.find(url);
      results.filter(keep).forEach(blockAdd);
    };

    // The page's own searches: a search also answers blocks that do not have
    // the term (fuzzy, semantic), keep only the ones that do.
    const findPage = (term: string) =>
      find(term, (block) => mentionsTerm(block.content, term));

    if (url.hash) {
      await findPage(url.host + url.pathname + url.search + url.hash);
    }
    if (url.search) {
      await findPage(url.host + url.pathname + url.search);
    }

    if (url.pathname) {
      await findPage(url.host + url.pathname);
    }

    // A clip writes an unpaired parenthesis of the path as `%28` or `\)`.
    const stored = storedHostPath(url);
    if (stored !== url.host + url.pathname) {
      await findPage(stored);
    }

    // Other forms of the same page (youtu.be/ID for youtube.com/watch?v=ID).
    for (const term of searchTermsFor(url, opt.urlForms)) {
      await findPage(term);
    }

    // The path search finds every block that mentions the path: keep the ones
    // about this page (#59).
    const own = blocks.filter((block) =>
      blockMatchesPage(block.content, url, opt),
    );
    blocks.length = 0;
    blocks.push(...own);
    const count = blocks.length;

    // Parent paths, narrowest first. Search matches substrings, so keep only
    // blocks that mention the whole path (not github.com/foo/barbaz).
    for (const prefix of scopePrefixes(url, opt.scopeDepth).slice(1)) {
      await find(prefix, (block) => mentionsScope(block.content, prefix));
    }

    const clips = await expandClips(
      blocks.map((block) => renderBlock(block, graph, url.href)),
      count,
      {
        getBlock: (ref) => this.client.getBlockViaUuid(ref),
        getTree: (uuid) =>
          this.client.getBlockViaUuid(uuid, { includeChildren: true }),
        prepare: async (block, page) => {
          block.page = page;
          await resolveBlockRefs(block, (uuid) =>
            this.client.getBlockViaUuid(uuid),
          );
          return renderBlock(block, graph, url.href);
        },
      },
    );

    return {
      status: 200,
      msg: 'success',
      response: {
        blocks: clips.blocks,
        graph: graph,
      },
      count: clips.count,
    };
  }

  public async recall(
    query: string,
    options?: RecallOptions,
  ): Promise<RecallResult> {
    return recall(
      new FileRecallSource(this.client, () => this.getGraph()),
      query,
      options,
    );
  }

  /**
   * Appends a clip: its root block and the tree below it. A file graph reads
   * task markers, tags and properties in the text.
   */
  public async clipBlocks(
    page: string,
    root: ClipBlock,
    opts: { group?: GroupRequest } = {},
  ) {
    // A block of a file graph is a task when it has a marker.
    const target = opts.group
      ? findGroupTarget(
          await this.client.getPageBlocksTree(page),
          opts.group,
          root.content,
          (block) => Boolean(block?.marker),
        )
      : undefined;
    return await writeClipBlocks(
      page,
      root,
      {
        append: async (to, content) => {
          const block = await this.client.appendBlock(to, content);
          return { uuid: blockUuid(block) };
        },
        insertChild: async (parentUuid, content) => {
          const block = await this.client.insertChildBlock(parentUuid, content);
          return { uuid: blockUuid(block) };
        },
      },
      target,
    );
  }

  public async blocksWith(text: string) {
    return readTextRows(
      await this.client.datascriptQuery(
        blocksWithQuery(text, {
          text: ':block/content',
          pageName: ':block/original-name',
          pageRef: ':block/original-name',
        }),
      ),
    );
  }

  public async openPage(name: string, properties: Record<string, string>) {
    const page =
      (await this.client.getPage({ name })) ??
      (await this.client.createPage(name, properties));
    return apiPage(page, 'originalName');
  }

  /**
   * File graphs have no tag API. Pages already used as tags (`tags::`) come
   * first from a query; a graph without any lists its pages (no journals).
   */
  public async listTags(): Promise<GraphTag[]> {
    const names = new Set<string>();
    try {
      const rows = await this.client.datascriptQuery(TAGGED_PAGES_QUERY);
      if (Array.isArray(rows)) {
        for (const row of rows) {
          const name = Array.isArray(row) ? row[0] : row;
          if (typeof name === 'string' && name.trim()) names.add(name);
        }
      }
    } catch (error) {
      log.warn('Could not query the tags of the graph.', error);
    }
    if (names.size === 0) {
      const pages = throwIfClientError(await this.client.getAllPages());
      if (!Array.isArray(pages)) {
        throw new Error(t('background.logseq.noPages'));
      }
      for (const page of pages) {
        if (page?.['journal?'] === true) continue;
        const name = page?.originalName ?? page?.name;
        if (typeof name === 'string' && name.trim()) names.add(name);
      }
    }
    return [...names]
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ name }));
  }

  /**
   * The property keys the graph's blocks and pages use (0.10.x has no
   * `getAllProperties`), without the ones Logseq keeps for itself.
   */
  public async listProperties(): Promise<GraphProperty[]> {
    const rows = await this.client.datascriptQuery(PROPERTY_KEYS_QUERY);
    if (!Array.isArray(rows)) {
      throw new Error(
        rows && typeof rows === 'object' && 'error' in rows
          ? String((rows as any).error)
          : t('background.logseq.noGraphProperties'),
      );
    }
    const keys = new Set<string>();
    for (const row of rows) {
      const key = String(Array.isArray(row) ? row[0] : row).replace(/^:/, '');
      if (key && !HIDDEN_PROPERTY_KEYS.has(key) && !key.startsWith('logseq.')) {
        keys.add(key);
      }
    }
    return [...keys].sort((a, b) => a.localeCompare(b)).map((title) => ({ title }));
  }

  public async changeBlockMarker(
    uuid: string,
    marker: string,
  ): Promise<ChangeBlockMarkerResult> {
    const graph = await this.getGraph();
    const block = await this.getBlock(uuid, graph);

    if (block.content.includes('SCHEDULED:')) {
      return {
        type: 'change-block-marker-result',
        uuid: uuid,
        status: 'failed',
        marker: marker,
        msg: t('background.logseq.scheduledTask'),
      };
    }
    block.content = block.content.replace(block.marker, marker);

    const result = await this.client.updateBlock(block);
    log.debug(result);
    // The HTTP API reports failures as a 200 response carrying `{ error }`.
    if (result && typeof result === 'object' && 'error' in result) {
      return {
        type: 'change-block-marker-result',
        uuid: uuid,
        status: 'failed',
        marker: marker,
        msg: String(result.error),
      };
    }
    return {
      type: 'change-block-marker-result',
      uuid: uuid,
      status: 'success',
      marker: marker,
    };
  }
}
