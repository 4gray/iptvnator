/** Timing behind the "On this page" schedule of a blog post. */

const WORDS_PER_MINUTE = 220;

/** Whole minutes to read a post, from its Markdown source and FAQ text. */
export function readingMinutes(...sources: string[]): number {
  const text = sources
    .join(' ')
    .replace(/^import .*$/gm, ' ')
    .replace(/<\/?[A-Za-z][^\s>]*|https?:\S+|[a-zA-Z]+=(?=["{])/g, ' ');
  const words = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu)?.length ?? 0;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

/** Below the site header and the narrow-screen bar, where a linked heading lands. */
const TOP_LINE = 170;

/**
 * How far into the post the reader is, in pixels from its start. The line sits
 * near the top of the window at the beginning and travels to the bottom edge,
 * so the last section ends when the last line of the post comes into view.
 */
export function readingLine(scrolled: number, height: number, viewport: number): number {
  const travel = height - viewport + TOP_LINE;
  const ratio = travel > 0 ? Math.min(Math.max((scrolled + TOP_LINE) / travel, 0), 1) : 1;
  const line = scrolled + TOP_LINE + (viewport - TOP_LINE) * ratio;
  return Math.min(Math.max(line, 0), height);
}

interface ScheduleInput {
  /** Top of each section in pixels from the start of the post, ascending. */
  starts: readonly number[];
  height: number;
  line: number;
  totalMs: number;
  now: number;
  /** Filled in place: when the reader got to each section, then to the end. */
  reached: (number | undefined)[];
}

export interface Schedule {
  active: number;
  sectionProgress: number;
  progress: number;
  leftMs: number;
  /** One clock time per section plus the end. */
  times: number[];
}

/** Share of the post's height stands in for share of its reading time. */
export function planSchedule({ starts, height, line, totalMs, now, reached }: ScheduleInput): Schedule {
  const bounds = [...starts, height];
  const active = Math.max(starts.findLastIndex((start) => start <= line), 0);
  const from = bounds[active];
  const times = bounds.map((bound, i) => {
    const isReached = i <= active || (i === starts.length && line >= height);
    if (isReached) return (reached[i] ??= now);
    // Scrolled back up: the section is ahead again, so it gets a new time.
    reached[i] = undefined;
    return now + ((bound - line) / height) * totalMs;
  });
  return {
    active,
    sectionProgress: Math.min(Math.max((line - from) / Math.max(bounds[active + 1] - from, 1), 0), 1),
    progress: line / height,
    leftMs: ((height - line) / height) * totalMs,
    times,
  };
}
