import { t } from '@/i18n/core';
import { escapeQueryString } from './client';
import { throwIfError } from './note-blocks';

/** A page of the open graph. */
export interface GraphPage {
  name: string;
  /**
   * What `appendBlock` and `getPageBlocksTree` take for it: the name on a file
   * graph, the uuid on a DB graph, where two pages can have one name.
   */
  ref: string;
  journal: boolean;
}

/** The text of a block, and the page it is on. */
export interface TextOnPage {
  text: string;
  page: GraphPage;
}

/** The attributes a kind of graph keeps these in. */
interface TextAttributes {
  text: string;
  pageName: string;
  pageRef: string;
}

/**
 * The blocks whose text contains `text`. It finds plain values only, not whole
 * blocks: their keys differ between the versions of Logseq, rows do not.
 */
export const blocksWithQuery = (text: string, attr: TextAttributes, where = '') =>
  `[:find ?text ?name ?ref ?day :where [?b ${attr.text} ?text]` +
  ` [(clojure.string/includes? ?text "${escapeQueryString(text)}")]` +
  ` [?b :block/page ?p] [?p ${attr.pageName} ?name] [?p ${attr.pageRef} ?ref]` +
  ` [(get-else $ ?p :block/journal-day 0) ?day]${where && ` ${where}`}]`;

export const readTextRows = (rows: unknown): TextOnPage[] => {
  throwIfError(rows);
  if (!Array.isArray(rows)) throw new Error(t('background.error.unknown'));
  return rows.map(([text, name, ref, day]) => ({
    text: String(text),
    page: { name: String(name), ref: String(ref), journal: Boolean(day) },
  }));
};

/** A page as `getPage` and `createPage` answer it. */
export const apiPage = (page: any, ref: 'originalName' | 'uuid'): GraphPage => {
  throwIfError(page);
  const name = page?.originalName ?? page?.title ?? page?.name;
  if (!name || !page.uuid) throw new Error(t('background.error.unknown'));
  return {
    name,
    ref: ref === 'uuid' ? page.uuid : name,
    journal: Boolean(page.journalDay),
  };
};
