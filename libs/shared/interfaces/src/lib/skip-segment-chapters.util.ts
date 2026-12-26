/**
 * Finds the opening titles and the "previously on" recap among a file's
 * chapters, for the player's "Skip intro" / "Skip recap" button. It mirrors
 * the closing-credits lookup in `up-next-timing.util.ts`: the chapter title
 * decides, and where the chapter sits in the episode guards against a
 * same-named chapter that means something else.
 */

/** What a skip button jumps over. */
export type SkipSegmentKind = 'intro' | 'recap';

export interface SkipSegmentChapter {
    startSeconds: number;
    title: string | null;
}

export interface ChapterSkipSegment {
    kind: SkipSegmentKind;
    startSeconds: number;
    endSeconds: number;
}

/** An intro or recap chapter only counts when it starts in the first third. */
const SKIP_CHAPTER_MAX_START_RATIO = 1 / 3;
/** Shorter than this, a jump saves nothing. */
const SKIP_CHAPTER_MIN_SECONDS = 5;
/** Longer than this, an "Opening" chapter is an act, not the titles. */
const SKIP_CHAPTER_MAX_SECONDS = 5 * 60;

const RECAP_CHAPTER_TITLE =
    /\brecap\b|\bpreviously\b|ранее в|в предыдущих|краткое содержание|rückblick|was bisher geschah|\brésumé(?![a-zà-ÿ])|précédemment|\bresumen\b|anteriormente|riassunto|poprzednio/i;
const INTRO_CHAPTER_TITLE =
    /\bintro(?:duction)?\b|\bopening\b|\btitle sequence\b|\bmain titles?\b|заставка|вступление|опенинг|vorspann|générique de début|\bapertura\b|\babertura\b|\bsigla\b|czołówka/i;
/** Anime chapter lists mark the opening theme as `OP` / `OP1`. */
const OPENING_THEME_TITLE = /^\s*OP\d*\s*$/;

function chapterKind(title: string | null): SkipSegmentKind | null {
    if (!title) {
        return null;
    }
    if (RECAP_CHAPTER_TITLE.test(title)) {
        return 'recap';
    }
    return INTRO_CHAPTER_TITLE.test(title) || OPENING_THEME_TITLE.test(title)
        ? 'intro'
        : null;
}

/**
 * The intro and recap stretches the file's chapters name, in playback
 * order. A chapter ends where the next one starts (the last one at the end
 * of the file). Empty when the engine reports no chapters or the duration
 * is unknown.
 */
export function chapterSkipSegments(
    chapters: readonly SkipSegmentChapter[] | null | undefined,
    durationSeconds: number | null | undefined
): ChapterSkipSegment[] {
    if (
        !chapters?.length ||
        typeof durationSeconds !== 'number' ||
        !Number.isFinite(durationSeconds) ||
        durationSeconds <= 0
    ) {
        return [];
    }
    const sorted = chapters
        .filter((chapter) => Number.isFinite(chapter.startSeconds))
        .slice()
        .sort((a, b) => a.startSeconds - b.startSeconds);
    const latestStart = durationSeconds * SKIP_CHAPTER_MAX_START_RATIO;
    const segments: ChapterSkipSegment[] = [];
    sorted.forEach((chapter, index) => {
        const kind = chapterKind(chapter.title);
        if (!kind || chapter.startSeconds > latestStart) {
            return;
        }
        const startSeconds = Math.max(0, chapter.startSeconds);
        const endSeconds = Math.min(
            sorted[index + 1]?.startSeconds ?? durationSeconds,
            durationSeconds
        );
        const length = endSeconds - startSeconds;
        if (
            length >= SKIP_CHAPTER_MIN_SECONDS &&
            length <= SKIP_CHAPTER_MAX_SECONDS
        ) {
            segments.push({ kind, startSeconds, endSeconds });
        }
    });
    return segments;
}
