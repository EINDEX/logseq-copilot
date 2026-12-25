import { ChangeBlockMarkerResult, LogseqBlockType } from '@/types/logseqBlock';
import type { RecallResult } from '@/types/recall';
import type { ClipBlock } from '@/utils/clip-template';
import type { GraphProperty, GraphTag } from '@/utils/storage';
import type { UrlMatchOptions } from '@/utils/recall-url-match';
import type { RecallOptions } from './recall/recall';
import type { WrittenClip } from './clip-blocks';
import type { GroupRequest } from './clip-group';
import type { NoteBlockApi } from './note-blocks';
import type { ImageAssetStore } from './image-assets';
import type { GraphPage, TextOnPage } from './page-blocks';

export interface LogseqClientInterface {
  getGraph(): any;
  appendBlock(page: string, content: string): any;
  insertChildBlock(parentUuid: string, content: string): any;
  removeBlock(uuid: string): any;
  /** The blocks of a page as a tree; a page that does not exist has none. */
  getPageBlocksTree(page: string): any;
  getVersion(): any;
  getAllPages(): any;
  showMsg(message: string): any;
  getUserConfig(): any;
  isDBGraph(): any;
  getBlockViaUuid(uuid: string | number, opt?: { includeChildren: boolean }): any;
  updateBlock(block: LogseqBlockType): any;
  search(query: string): any;
}

export interface LogseqServiceInterface extends NoteBlockApi, ImageAssetStore {
  client: any;
  getGraph(): any;
  search(query: string): any;
  getBlock(
    blockUuid: string,
    graph: string,
    query?: string,
    includeChildren?: boolean,
  ): any;
  /**
   * Blocks mentioning the page, then those mentioning its parent paths up to
   * `scopeDepth` segments (src/utils/recall-scope.ts). Every hit is shown as
   * its whole clip: the top-level block it is under with its subtree
   * (`children`, `matched`), see clip-recall.ts. `count` is the number of
   * entries for the page itself.
   */
  urlSearch(
    url: URL,
    opt?: { scopeDepth?: number } & UrlMatchOptions,
  ): any;
  showMsg(message: string): any;
  getVersion(): any;
  /**
   * Appends a clip to `page`: its one root block at the end of the page, the
   * children below it in order. A task marker at the start of any block makes
   * it a task on either kind of graph. Returns the root block's uuid, and the uuid of the block that holds the clip's note
   * (`note` on a block) when there is one.
   *
   * With `group`, the clip joins the last top-level block of `page` that links
   * to the same web page and is of the same kind (a task or not), see
   * clip-group.ts: the root is not written again, its children become one
   * child of that block. The result names the one
   * node the clip added. Only outline templates ask for it.
   */
  clipBlocks(
    page: string,
    root: ClipBlock,
    opts?: { group?: GroupRequest },
  ): Promise<WrittenClip>;
  /**
   * The tags of the graph, by name, the ones of a DB graph with their uuid. Throws when Logseq cannot answer.
   */
  listTags(): Promise<GraphTag[]>;
  /**
   * The properties to offer in the template editor, by title: a DB graph's
   * own properties with their type, the keys a file graph uses. Throws when
   * Logseq cannot answer.
   */
  listProperties(): Promise<GraphProperty[]>;
  changeBlockMarker(
    uuid: string,
    marker: string,
  ): Promise<ChangeBlockMarkerResult>;
  /**
   * Every block whose text contains `text` (case-sensitive), in no order. Asks
   * the graph itself, not the search index, so a block just written is there.
   */
  blocksWith(text: string): Promise<TextOnPage[]>;
  /**
   * The page `name`, made when it is missing. `properties` go on a page made
   * here, on a file graph only: a property of a DB graph is a typed entity that
   * other pages share, and we do not add those to the user's graph.
   */
  openPage(name: string, properties: Record<string, string>): Promise<GraphPage>;
  /** Pages mentioning a search engine query, see recall/recall.ts. */
  recall(query: string, options?: RecallOptions): Promise<RecallResult>;
}
