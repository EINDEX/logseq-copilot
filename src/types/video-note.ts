/** The video a page plays, as its content script sees it right now. */
export interface VideoState {
  /** The canonical URL of the video (`canonicalVideoUrl`), without a time. */
  url: string;
  /** The playback position in whole seconds; null while an ad plays. */
  seconds: number | null;
}

/** A moment of a video to write to Logseq. */
export interface VideoMoment {
  /** The canonical URL of the video (`canonicalVideoUrl`), without a time. */
  url: string;
  /** The title of the video, without the name of the site. */
  title: string;
  seconds: number;
}

/** A moment that is in Logseq. */
export interface NotedMoment {
  /** The canonical URL of the video. */
  url: string;
  seconds: number;
  /** The block that holds the link to the moment. Notes go below it. */
  uuid: string;
  /** The page the block is on. */
  page: string;
}

/** One row of the timeline: a moment as Logseq has it now. */
export interface VideoTimelineEntry {
  uuid: string;
  seconds: number;
  /**
   * What the user wrote about it, as plain text in the order of the graph: the
   * text after the link in the block itself, then its direct child blocks.
   */
  notes: string[];
}

/** Where the moments of a video go. */
export type VideoNoteLocation = 'videoPage' | 'journal';
