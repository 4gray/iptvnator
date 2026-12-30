import type { EmbeddedMpvSession } from '@iptvnator/shared/interfaces';
import {
    embeddedMpvSkipSegments,
    embeddedMpvTimelineSegments,
    sameSkipSegments,
} from './embedded-mpv-chapter-segments';

function session(
    overrides: Partial<EmbeddedMpvSession> = {}
): EmbeddedMpvSession {
    return {
        id: 'session-1',
        title: 'Episode',
        streamUrl: 'https://example.test/episode.mkv',
        status: 'playing',
        positionSeconds: 0,
        durationSeconds: 1500,
        volume: 1,
        audioTracks: [],
        selectedAudioTrackId: null,
        subtitleTracks: [],
        selectedSubtitleTrackId: null,
        playbackSpeed: 1,
        aspectOverride: 'no',
        startedAt: '2026-09-30T10:00:00Z',
        updatedAt: '2026-09-30T10:00:00Z',
        chapters: [
            { timeSeconds: 0, title: 'Opening' },
            { timeSeconds: 1410, title: 'Ending' },
        ],
        ...overrides,
    };
}

describe('embeddedMpvTimelineSegments', () => {
    it('maps mpv chapters when the host passes no segments', () => {
        const expected = [
            {
                startSeconds: 0,
                endSeconds: 1410,
                title: 'Opening',
                chapter: true,
            },
            {
                startSeconds: 1410,
                endSeconds: 1500,
                title: 'Ending',
                chapter: true,
            },
        ];
        expect(embeddedMpvTimelineSegments(null, session())).toEqual(expected);
        expect(embeddedMpvTimelineSegments([], session())).toEqual(expected);
    });

    it('keeps catch-up programmes ahead of file chapters', () => {
        const catchup = [{ startSeconds: 0, endSeconds: 1800, title: 'News' }];
        expect(embeddedMpvTimelineSegments(catchup, session())).toBe(catchup);
    });

    it('draws nothing without chapters or a known duration', () => {
        expect(embeddedMpvTimelineSegments(null, null)).toBeNull();
        expect(
            embeddedMpvTimelineSegments(null, session({ chapters: undefined }))
        ).toBeNull();
        expect(
            embeddedMpvTimelineSegments(
                null,
                session({ durationSeconds: null })
            )
        ).toBeNull();
    });
});

describe('embeddedMpvSkipSegments', () => {
    const chapters = [
        { timeSeconds: 0, title: 'Recap' },
        { timeSeconds: 35, title: 'Opening', chapter: true },
        { timeSeconds: 125, title: 'Part A' },
        { timeSeconds: 1410, title: 'Ending', chapter: true },
    ];
    const on = { enabled: true, autoSkip: false };

    it('reads the recap and the intro from the chapters', () => {
        expect(embeddedMpvSkipSegments(session({ chapters }), on)).toEqual([
            { kind: 'recap', startSeconds: 0, endSeconds: 35, autoSkip: false },
            {
                kind: 'intro',
                startSeconds: 35,
                endSeconds: 125,
                autoSkip: false,
            },
        ]);
    });

    it('carries the auto-skip preference onto every segment', () => {
        const segments = embeddedMpvSkipSegments(session({ chapters }), {
            enabled: true,
            autoSkip: true,
        });
        expect(segments?.every((segment) => segment.autoSkip)).toBe(true);
    });

    it('is null when the setting is off or the chapters name neither', () => {
        expect(
            embeddedMpvSkipSegments(session({ chapters }), {
                enabled: false,
                autoSkip: false,
            })
        ).toBeNull();
        // An "Opening" chapter that spans the episode is not the titles.
        expect(embeddedMpvSkipSegments(session(), on)).toBeNull();
        expect(
            embeddedMpvSkipSegments(session({ chapters: undefined }), on)
        ).toBeNull();
        expect(embeddedMpvSkipSegments(null, on)).toBeNull();
    });

    it('treats equal segment lists as the same', () => {
        const a = embeddedMpvSkipSegments(session({ chapters }), on);
        const b = embeddedMpvSkipSegments(session({ chapters }), on);
        expect(sameSkipSegments(a, b)).toBe(true);
        expect(sameSkipSegments(a, null)).toBe(false);
        expect(sameSkipSegments(null, null)).toBe(true);
    });
});
