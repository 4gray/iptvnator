import { type Signal, computed, inject } from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import {
    chapterSkipSegments,
    type EmbeddedMpvSession,
} from '@iptvnator/shared/interfaces';
import { buildChapterTimelineSegments } from '../player-controls/chapter-timeline-segments';
import type {
    PlayerSkipSegment,
    PlayerTimelineSegment,
} from '../player-controls/player-controls.model';

/**
 * The segments `app-player-controls` draws for an Embedded MPV session: the
 * host's catch-up programmes when it passes any, otherwise the file's own
 * chapters from mpv's `chapter-list`, which also lets a closing-credits
 * chapter time the "Up next" card.
 */
export function embeddedMpvTimelineSegments(
    hostSegments: readonly PlayerTimelineSegment[] | null,
    session: EmbeddedMpvSession | null
): readonly PlayerTimelineSegment[] | null {
    if (hostSegments?.length) {
        return hostSegments;
    }
    const chapters = session?.chapters?.map((chapter) => ({
        startSeconds: chapter.timeSeconds,
        title: chapter.title ?? null,
    }));
    return buildChapterTimelineSegments(chapters, session?.durationSeconds);
}

/** How the viewer wants intros and recaps handled (Settings > Playback). */
export interface EmbeddedMpvSkipPreference {
    enabled: boolean;
    autoSkip: boolean;
}

/**
 * The intro and recap of the playing file for the "Skip intro" button, read
 * from the chapters mpv reports. Null when the viewer turned the button off,
 * the stream is live or the chapters name neither.
 */
export function embeddedMpvSkipSegments(
    session: EmbeddedMpvSession | null,
    preference: EmbeddedMpvSkipPreference
): readonly PlayerSkipSegment[] | null {
    if (!preference.enabled || !session?.chapters?.length) {
        return null;
    }
    const segments = chapterSkipSegments(
        session.chapters.map((chapter) => ({
            startSeconds: chapter.timeSeconds,
            title: chapter.title ?? null,
        })),
        session.durationSeconds
    );
    return segments.length
        ? segments.map((segment) => ({
              ...segment,
              autoSkip: preference.autoSkip,
          }))
        : null;
}

/** Keeps the segment objects stable across session updates (see auto-skip). */
export function sameSkipSegments(
    a: readonly PlayerSkipSegment[] | null,
    b: readonly PlayerSkipSegment[] | null
): boolean {
    if (a === b) {
        return true;
    }
    return (
        !!a &&
        !!b &&
        a.length === b.length &&
        a.every(
            (segment, index) =>
                segment.kind === b[index].kind &&
                segment.startSeconds === b[index].startSeconds &&
                segment.endSeconds === b[index].endSeconds &&
                segment.autoSkip === b[index].autoSkip
        )
    );
}

/**
 * The playing file's skip segments as a signal for `app-player-controls`,
 * following the viewer's "Skip intro" settings. Call in an injection context.
 */
export function injectEmbeddedMpvSkipSegments(
    session: Signal<EmbeddedMpvSession | null>
): Signal<readonly PlayerSkipSegment[] | null> {
    const settings = inject(SettingsStore);
    return computed(
        () =>
            embeddedMpvSkipSegments(session(), {
                enabled: settings.playerSkipIntro?.() !== false,
                autoSkip: settings.playerAutoSkipIntro?.() === true,
            }),
        { equal: sameSkipSegments }
    );
}
