import { TestBed } from '@angular/core/testing';
import type { ChannelFrameRecord } from './channel-frame-idb';
import {
    CHANNEL_FRAME_MAX_AGE_MS,
    CHANNEL_FRAME_MAX_BYTES,
    CHANNEL_FRAME_REFRESH_MS,
    ChannelFramesService,
} from './channel-frames.service';
import { setActivePersonalScope } from '../profiles/active-scope';

const stored = new Map<string, ChannelFrameRecord>();

jest.mock('./channel-frame-idb', () => ({
    ChannelFrameIdb: class {
        readAll = async () => [...stored.values()];
        put = async (record: ChannelFrameRecord) => {
            stored.set(record.key, record);
        };
        delete = async (keys: readonly string[]) => {
            keys.forEach((key) => stored.delete(key));
        };
        clear = async () => stored.clear();
    },
}));

const blob = (size: number) => new Blob([new Uint8Array(size)]);

describe('ChannelFramesService', () => {
    let urls = 0;
    const revoked: string[] = [];

    beforeEach(() => {
        stored.clear();
        revoked.length = 0;
        URL.createObjectURL = jest.fn(() => `blob:frame-${++urls}`);
        URL.revokeObjectURL = jest.fn((url: string) => {
            revoked.push(url);
        });
        TestBed.configureTestingModule({});
    });

    const service = () => TestBed.inject(ChannelFramesService);

    it('saves a frame and finds it by source and display name', async () => {
        const frames = service();
        await frames.save({
            playlistId: 'pl-1',
            title: 'Sport 1 HD',
            blob: blob(1000),
            score: 42,
        });
        const frame = frames.frameFor('pl-1', ' sport 1 hd ');
        expect(frame?.url).toMatch(/^blob:frame-/);
        expect(frames.usage()).toEqual({ count: 1, bytes: 1000 });
        expect(stored.size).toBe(1);
    });

    it("keeps each profile's frames apart", async () => {
        const frames = service();
        await frames.save({
            playlistId: 'pl-1',
            title: 'News',
            blob: blob(10),
            score: 1,
        });
        await frames.save({
            playlistId: 'pl-1',
            title: 'Sport',
            blob: blob(10),
            score: 1,
            scope: 'profile:kid',
        });
        expect(frames.frameFor('pl-1', 'News')).not.toBeNull();
        expect(frames.frameFor('pl-1', 'Sport')).toBeNull();
        setActivePersonalScope('profile:kid');
        try {
            expect(frames.frameFor('pl-1', 'News')).toBeNull();
            expect(frames.frameFor('pl-1', 'Sport')).not.toBeNull();
        } finally {
            setActivePersonalScope('shared');
        }
        expect(stored.has('pl-1::news')).toBe(true);
        expect(stored.has('profile:kid|pl-1::sport')).toBe(true);
    });

    it('replaces the previous frame of a channel and revokes its URL', async () => {
        const frames = service();
        const first = await frames.save({
            playlistId: 'pl-1',
            title: 'News',
            blob: blob(10),
            score: 1,
        });
        await frames.save({
            playlistId: 'pl-1',
            title: 'News',
            blob: blob(20),
            score: 2,
        });
        expect(revoked).toContain(first?.url);
        expect(frames.usage()).toEqual({ count: 1, bytes: 20 });
    });

    it('is due without a frame and again a day after the last one', async () => {
        const frames = service();
        const now = Date.now();
        await frames.save({
            playlistId: 'pl-1',
            title: 'News',
            blob: blob(10),
            score: 1,
            capturedAt: now,
        });
        const key = frames.frameFor('pl-1', 'News')?.key as string;
        expect(await frames.isDue('pl-1::other')).toBe(true);
        expect(await frames.isDue(key, now + 60_000)).toBe(false);
        expect(await frames.isDue(key, now + CHANNEL_FRAME_REFRESH_MS)).toBe(
            true
        );
    });

    it('drops expired frames and the oldest past the byte budget', async () => {
        const now = Date.now();
        const record = (
            key: string,
            capturedAt: number,
            bytes: number
        ): ChannelFrameRecord => ({
            key,
            playlistId: 'pl-1',
            title: key,
            capturedAt,
            score: 1,
            bytes,
            blob: blob(1),
        });
        stored.set('old', record('old', now - CHANNEL_FRAME_MAX_AGE_MS - 1, 1));
        stored.set(
            'big-old',
            record('big-old', now - 2000, CHANNEL_FRAME_MAX_BYTES)
        );
        stored.set('new', record('new', now - 1000, 100));
        const frames = service();
        await frames.load();
        expect([...frames.frames().keys()]).toEqual(['new']);
        expect([...stored.keys()]).toEqual(['new']);
    });

    it('removes the frames of a deleted source and clears everything', async () => {
        const frames = service();
        await frames.save({
            playlistId: 'a',
            title: 'One',
            blob: blob(1),
            score: 1,
        });
        await frames.save({
            playlistId: 'b',
            title: 'Two',
            blob: blob(1),
            score: 1,
        });
        await frames.removePlaylist('a');
        expect(frames.frameFor('a', 'One')).toBeNull();
        expect(frames.frameFor('b', 'Two')).not.toBeNull();
        await frames.clear();
        expect(frames.usage().count).toBe(0);
        expect(stored.size).toBe(0);
    });
});
