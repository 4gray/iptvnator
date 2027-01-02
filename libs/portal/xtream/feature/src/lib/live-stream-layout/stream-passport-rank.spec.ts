import type {
    LiveChannelCopy,
    StreamPassport,
    StreamPassportStart,
} from '@iptvnator/shared/interfaces';
import {
    orderLiveCopies,
    passportFactLabels,
    passportPictureLabel,
    passportStability,
    passportStartMs,
    passportStartsSummary,
} from './stream-passport-rank';

const copy = (
    playlistId: string,
    match: LiveChannelCopy['match'] = 'reliable'
): LiveChannelCopy => ({
    playlistId,
    playlistName: playlistId,
    xtreamId: 1,
    title: 'Fieldside Sports',
    match,
    quality: null,
    sameServer: false,
});
const ok = (startMs: number, dropped = false): StreamPassportStart => ({
    at: 1,
    ok: true,
    startMs,
    ...(dropped ? { dropped } : {}),
});
const failed: StreamPassportStart = { at: 1, ok: false, startMs: null };
const passport = (
    starts: StreamPassportStart[],
    height: number | null = null,
    fps: number | null = null
): StreamPassport => ({
    playlistId: 'x',
    contentType: 'live',
    itemId: '1',
    facts:
        height === null
            ? null
            : {
                  width: null,
                  height,
                  fps,
                  videoCodec: 'hevc',
                  audioCodec: 'aac',
                  audioLanguages: ['eng', 'deu', 'fra', 'spa'],
                  bitrateBps: null,
              },
    starts,
});

describe('stream passport ranking', () => {
    const order = (
        passports: Record<string, StreamPassport>,
        priority: 'stable' | 'picture' | 'fast',
        copies = Object.keys(passports).map((id) => copy(id)),
        health = new Map<string, boolean>()
    ) =>
        orderLiveCopies(
            copies,
            health,
            (item) => passports[item.playlistId],
            priority
        ).map((item) => item.playlistId);

    it('measures how starts held and how long they took', () => {
        expect(passportStability(undefined)).toBeNull();
        expect(passportStability(passport([ok(1), ok(1, true), failed]))).toBe(
            0.5
        );
        expect(passportStartMs(passport([failed]))).toBeNull();
        expect(passportStartMs(passport([ok(900), ok(5000), ok(1200)]))).toBe(
            1200
        );
    });

    it('puts the viewer priority first among equal copies', () => {
        const passports = {
            sharp: passport([ok(4000), failed], 2160, 50),
            steady: passport([ok(2000), ok(2000)], 720, 25),
            quick: passport([ok(500), ok(500, true)], 1080, 25),
            unknown: passport([]),
        };
        expect(order(passports, 'stable')).toEqual([
            'steady',
            'quick',
            'sharp',
            'unknown',
        ]);
        expect(order(passports, 'picture')).toEqual([
            'sharp',
            'quick',
            'steady',
            'unknown',
        ]);
        expect(order(passports, 'fast')).toEqual([
            'quick',
            'steady',
            'sharp',
            'unknown',
        ]);
    });

    it('keeps what happened in this session and sure matches ahead', () => {
        const passports = {
            dead: passport([failed, failed], 2160),
            similar: passport([ok(100)], 2160),
            failedNow: passport([ok(100)], 2160),
            plain: passport([]),
            playedNow: passport([], 480),
        };
        const copies = [
            copy('dead'),
            copy('similar', 'similar'),
            copy('failedNow'),
            copy('plain'),
            copy('playedNow'),
        ];
        const health = new Map([
            ['failedNow', false],
            ['playedNow', true],
        ]);
        expect(order(passports, 'picture', copies, health)).toEqual([
            'playedNow',
            'plain',
            'similar',
            'dead',
            'failedNow',
        ]);
        expect(
            orderLiveCopies([copy('a'), copy('b')], new Map()).map(
                (item) => item.playlistId
            )
        ).toEqual(['a', 'b']);
    });

    it('describes a passport in short labels', () => {
        const sharp = passport([ok(1840), ok(900, true), failed], 1080, 50);
        expect(passportPictureLabel(sharp.facts)).toBe('1080p50');
        expect(passportPictureLabel(passport([], 720, 25).facts)).toBe('720p');
        expect(passportPictureLabel(null)).toBe('');
        expect(passportFactLabels(sharp.facts)).toEqual([
            '1080p50',
            'HEVC',
            'ENG, DEU, FRA +1',
        ]);
        expect(passportFactLabels(null)).toEqual([]);
        expect(passportStartsSummary(sharp)).toEqual({
            held: 1,
            total: 3,
            tone: 'fair',
            seconds: '1.8',
        });
        expect(passportStartsSummary(passport([failed]))?.tone).toBe('poor');
        expect(passportStartsSummary(passport([ok(1)]))?.tone).toBe('good');
        expect(passportStartsSummary(passport([]))).toBeNull();
    });
});
