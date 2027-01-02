import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    XTREAM_DATA_SOURCE,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { ParentalLockService, SettingsStore } from '@iptvnator/services';
import type {
    LiveChannelCopy,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    LIVE_COPY_START_TIMEOUT_MS,
    XtreamLiveBackup,
} from './xtream-live-backup';
import { liveSourceLabel } from './xtream-live-backup-order';
import { XtreamStreamPassports } from './xtream-stream-passports';

const copy: LiveChannelCopy = {
    playlistId: 'north',
    playlistName: 'Northline',
    xtreamId: 30,
    title: 'Fieldside Sports HD',
    match: 'reliable',
    quality: 'HD',
    sameServer: false,
};

const live = (id: number, streamUrl: string): ResolvedPortalPlayback => ({
    streamUrl,
    title: 'Fieldside Sports',
    isLive: true,
    userAgent: 'own-agent',
    catalogIdentity: { playlistId: 'harbor', type: 'live', id },
});

const playlistOf = (id: string) => ({
    id,
    name: id === 'north' ? 'Northline' : 'Harbor TV',
    serverUrl: `http://${id}.test`,
    username: 'user',
    password: 'pass',
    userAgent: `${id}-agent`,
});

describe('XtreamLiveBackup', () => {
    const lab = signal(true);
    const options = signal<{ autoSwitch: boolean; priority?: string }>({
        autoSwitch: true,
    });
    const find = jest.fn();
    const base = signal<ResolvedPortalPlayback | null>(null);
    const lockVersion = signal(0);
    const updateSettings = jest.fn();
    const passports = {
        of: jest.fn(),
        load: jest.fn().mockResolvedValue(undefined),
        begin: jest.fn(),
        started: jest.fn(),
        failed: jest.fn(),
        dropped: jest.fn(),
        facts: jest.fn(),
    };
    let backup: XtreamLiveBackup;
    let playback: ReturnType<XtreamLiveBackup['connect']>;

    const settle = async () => {
        TestBed.tick();
        await new Promise((resolve) => setTimeout(resolve));
        TestBed.tick();
    };

    beforeEach(() => {
        lab.set(true);
        options.set({ autoSwitch: true });
        base.set(null);
        find.mockReset().mockResolvedValue([copy]);
        updateSettings.mockReset().mockResolvedValue(undefined);
        Object.values(passports).forEach((mock) => mock.mockClear());
        passports.of.mockReset();
        window.electron = {
            dbFindLiveChannelCopies: find,
        } as unknown as typeof window.electron;
        TestBed.configureTestingModule({
            providers: [
                XtreamLiveBackup,
                {
                    provide: SettingsStore,
                    useValue: {
                        liveBackupStreamLab: lab,
                        resolvedLabs: () => ({
                            liveBackupStreamOptions: options(),
                        }),
                        updateSettings,
                    },
                },
                {
                    provide: XtreamStreamPassports,
                    useValue: passports,
                },
                {
                    provide: ParentalLockService,
                    useValue: { version: lockVersion },
                },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: {
                        getPlaylist: async (id: string) => {
                            if (id === 'gone') return null;
                            if (id === 'broken') throw new Error('db');
                            return playlistOf(id);
                        },
                    },
                },
                {
                    provide: XtreamUrlService,
                    useValue: {
                        constructLiveUrl: (
                            playlist: { serverUrl: string },
                            id: number
                        ) => `${playlist.serverUrl}/live/${id}.m3u8`,
                        constructAutoLiveTsUrl: () => undefined,
                    },
                },
            ],
        });
        backup = TestBed.inject(XtreamLiveBackup);
        playback = backup.connect(base);
    });

    afterEach(() => {
        delete (window as { electron?: unknown }).electron;
    });

    it('finds the copies of the playing channel and names its own source', async () => {
        base.set(live(1, 'http://harbor.test/live/1.m3u8'));
        await settle();

        expect(find).toHaveBeenCalledWith({
            playlistId: 'harbor',
            xtreamId: 1,
        });
        expect(backup.copies()).toEqual([copy]);
        expect(backup.ownName()).toBe('Harbor TV');
        expect(playback()?.streamUrl).toBe('http://harbor.test/live/1.m3u8');
    });

    it('plays the chosen copy as the same channel and returns to the original', async () => {
        base.set(live(1, 'http://harbor.test/live/1.m3u8'));
        await settle();

        await backup.choose(copy);
        expect(playback()).toEqual(
            expect.objectContaining({
                streamUrl: 'http://north.test/live/30.m3u8',
                userAgent: 'north-agent',
                title: 'Fieldside Sports',
                catalogIdentity: { playlistId: 'harbor', type: 'live', id: 1 },
            })
        );
        expect(backup.activeKey()).toBe('north:30');

        await backup.choose(null);
        expect(playback()?.streamUrl).toBe('http://harbor.test/live/1.m3u8');
        expect(backup.activeKey()).toBe('');
    });

    it('drops the copy when another channel is tuned', async () => {
        base.set(live(1, 'http://harbor.test/live/1.m3u8'));
        await settle();
        await backup.choose(copy);

        find.mockResolvedValue([]);
        base.set(live(2, 'http://harbor.test/live/2.m3u8'));
        await settle();

        expect(playback()?.streamUrl).toBe('http://harbor.test/live/2.m3u8');
        expect(backup.copies()).toEqual([]);
        expect(backup.activeCopy()).toBeNull();

        find.mockResolvedValue([copy]);
        base.set(live(1, 'http://harbor.test/live/1.m3u8'));
        await settle();
        expect(backup.activeCopy()).toBeNull();
        expect(playback()?.streamUrl).toBe('http://harbor.test/live/1.m3u8');
    });

    it('stops a copy that a closed parental lock no longer allows', async () => {
        base.set(live(1, 'http://harbor.test/live/1.m3u8'));
        await settle();
        await backup.choose(copy);
        expect(backup.activeCopy()).not.toBeNull();

        find.mockResolvedValue([]);
        lockVersion.update((version) => version + 1);
        await settle();

        expect(backup.copies()).toEqual([]);
        expect(backup.activeCopy()).toBeNull();
        expect(playback()?.streamUrl).toBe('http://harbor.test/live/1.m3u8');
    });

    it('starts the search for a stream that failed before its copies were found', async () => {
        base.set(live(1, 'http://harbor.test/live/1.m3u8'));
        backup.onPlaybackFailed();
        expect(backup.searchProgress()).toBeNull();
        await settle();
        await settle();

        expect(backup.activeCopy()?.copy.playlistId).toBe(copy.playlistId);
    });

    it('follows the stream for its passport', async () => {
        base.set(live(1, 'http://harbor.test/live/1.m3u8'));
        await settle();
        expect(passports.begin).toHaveBeenLastCalledWith({
            playlistId: 'harbor',
            contentType: 'live',
            itemId: '1',
        });
        expect(passports.load).toHaveBeenLastCalledWith([
            { playlistId: 'harbor', contentType: 'live', itemId: '1' },
            { playlistId: 'north', contentType: 'live', itemId: '30' },
        ]);

        backup.onPlaybackStarted();
        backup.onStreamDropped();
        backup.onStreamFacts({ height: 720 } as never);
        backup.onPlaybackFailed();
        expect(passports.started).toHaveBeenCalledTimes(1);
        expect(passports.dropped).toHaveBeenCalledTimes(1);
        expect(passports.facts).toHaveBeenCalledWith({ height: 720 });
        expect(passports.failed).toHaveBeenCalledTimes(1);

        await backup.choose(copy);
        await settle();
        expect(passports.begin).toHaveBeenLastCalledWith({
            playlistId: 'north',
            contentType: 'live',
            itemId: '30',
        });

        lab.set(false);
        await settle();
        expect(passports.begin).toHaveBeenLastCalledWith(null);
    });

    it('tries first what the passports and the priority put first', async () => {
        const pier = { ...copy, playlistId: 'pier' };
        find.mockResolvedValue([copy, pier]);
        passports.of.mockImplementation((key: { playlistId: string }) =>
            key.playlistId === 'pier'
                ? { facts: { height: 2160, fps: 50 }, starts: [] }
                : { facts: { height: 720, fps: 25 }, starts: [] }
        );
        options.set({ autoSwitch: true, priority: 'picture' });
        base.set(live(1, 'http://harbor.test/live/1.m3u8'));
        await settle();

        backup.findWorking();
        await settle();
        expect(backup.activeKey()).toBe('pier:30');
        backup.onPlaybackStarted();
        expect(backup.landedOn()).toMatchObject({
            copy: { playlistId: 'pier' },
            before: null,
        });

        backup.setPriority('fast');
        expect(updateSettings).toHaveBeenLastCalledWith({
            labs: {
                liveBackupStreamOptions: {
                    autoSwitch: true,
                    priority: 'fast',
                },
            },
        });
    });

    it('saves the automatic switch and restores it when the save fails', async () => {
        backup.setAutoSwitch(false);
        expect(updateSettings).toHaveBeenCalledWith({
            labs: {
                liveBackupStreamOptions: {
                    autoSwitch: false,
                    priority: 'stable',
                },
            },
        });

        updateSettings.mockReset().mockRejectedValueOnce(new Error('disk'));
        backup.setAutoSwitch(false);
        await settle();
        expect(updateSettings).toHaveBeenLastCalledWith({
            labs: { liveBackupStreamOptions: { autoSwitch: true } },
        });
    });

    it('skips a source that is gone and ends when none is left', async () => {
        find.mockResolvedValue([
            { ...copy, playlistId: 'gone' },
            { ...copy, playlistId: 'broken' },
            copy,
        ]);
        base.set(live(1, 'http://harbor.test/live/1.m3u8'));
        await settle();
        backup.findWorking();
        await settle();
        await settle();
        expect(backup.activeCopy()?.copy.playlistId).toBe('north');

        find.mockResolvedValue([{ ...copy, playlistId: 'gone' }]);
        base.set(live(2, 'http://harbor.test/live/2.m3u8'));
        await settle();
        backup.findWorking();
        await settle();
        expect(backup.activeCopy()).toBeNull();
        expect(backup.searchProgress()).toBeNull();
    });

    it('names a source given by its address by the host only', () => {
        expect(liveSourceLabel('Harbor TV')).toBe('Harbor TV');
        expect(liveSourceLabel('http://user:pass@harbor.test:8080/get')).toBe(
            'harbor.test'
        );
        expect(liveSourceLabel('http://')).toBe('http://');
    });

    it('searches past the copy that is on and gives up on a silent one', async () => {
        find.mockResolvedValue([copy, { ...copy, playlistId: 'pier' }]);
        base.set(live(1, 'http://harbor.test/live/1.m3u8'));
        await settle();
        await backup.choose(copy);
        expect(backup.activeCopy()?.copy.playlistId).toBe('north');

        jest.useFakeTimers();
        try {
            backup.findWorking();
            await jest.advanceTimersByTimeAsync(0);
            expect(backup.activeCopy()?.copy.playlistId).toBe('pier');
            await jest.advanceTimersByTimeAsync(LIVE_COPY_START_TIMEOUT_MS);
            await jest.advanceTimersByTimeAsync(0);
        } finally {
            jest.useRealTimers();
        }
        await settle();
        expect(backup.activeCopy()).toBeNull();
    });

    it('looks for nothing while the lab is off or the runtime has no catalog', async () => {
        lab.set(false);
        base.set(live(1, 'http://harbor.test/live/1.m3u8'));
        await settle();
        expect(find).not.toHaveBeenCalled();
        expect(backup.copies()).toEqual([]);

        lab.set(true);
        options.set({ autoSwitch: true });
        delete (window as { electron?: unknown }).electron;
        base.set(live(3, 'http://harbor.test/live/3.m3u8'));
        await settle();
        expect(backup.copies()).toEqual([]);
    });
    describe('search for a copy that plays', () => {
        const east: LiveChannelCopy = {
            ...copy,
            playlistId: 'east',
            playlistName: 'Eastgate',
            match: 'similar',
        };
        const west: LiveChannelCopy = {
            ...copy,
            playlistId: 'west',
            playlistName: 'Westside',
        };
        const own = 'http://harbor.test/live/1.m3u8';

        beforeEach(async () => {
            find.mockResolvedValue([copy, west, east]);
            base.set(live(1, own));
            await settle();
        });

        it('offers the search on the error screen only with copies', () => {
            expect(backup.searchOffer()).toEqual({
                total: 3,
                exhausted: false,
            });
        });

        it('tries the copies in turn and stays on the first that plays', async () => {
            backup.findWorking();
            await settle();
            expect(playback()?.streamUrl).toBe(
                'http://north.test/live/30.m3u8'
            );
            expect(backup.searchProgress()).toEqual({ index: 1, total: 3 });

            backup.onPlaybackFailed();
            await settle();
            expect(playback()?.streamUrl).toBe('http://west.test/live/30.m3u8');
            expect(backup.searchProgress()).toEqual({ index: 2, total: 3 });

            backup.onPlaybackStarted();
            expect(backup.searchProgress()).toBeNull();
            expect(backup.activeKey()).toBe('west:30');
        });

        it('returns to the own stream and says so when no copy plays', async () => {
            backup.findWorking();
            await settle();
            for (let i = 0; i < 3; i++) {
                backup.onPlaybackFailed();
                await settle();
            }

            expect(playback()?.streamUrl).toBe(own);
            expect(backup.searchProgress()).toBeNull();
            expect(backup.searchOffer()).toEqual({ total: 3, exhausted: true });
        });

        it('searches by itself once per tune, through the sure copies only', async () => {
            backup.onPlaybackFailed();
            await settle();
            expect(backup.activeKey()).toBe('north:30');

            backup.onPlaybackFailed();
            await settle();
            expect(backup.activeKey()).toBe('west:30');

            backup.onPlaybackFailed();
            await settle();
            expect(playback()?.streamUrl).toBe(own);
            expect(backup.searchOffer()?.exhausted).toBe(false);

            backup.onPlaybackFailed();
            await settle();
            expect(playback()?.streamUrl).toBe(own);
        });

        it('leaves a failed stream alone when the automatic search is off', async () => {
            options.set({ autoSwitch: false });
            backup.onPlaybackFailed();
            await settle();

            expect(playback()?.streamUrl).toBe(own);
        });

        it('starts the next search with the source that played', async () => {
            backup.findWorking();
            await settle();
            backup.onPlaybackFailed();
            await settle();
            backup.onPlaybackStarted();

            base.set(live(2, 'http://harbor.test/live/2.m3u8'));
            await settle();
            backup.findWorking();
            await settle();

            expect(backup.activeKey()).toBe('west:30');
        });

        it('treats a copy that never starts as failed', async () => {
            jest.useFakeTimers();
            backup.findWorking();
            await jest.advanceTimersByTimeAsync(1);
            expect(backup.activeKey()).toBe('north:30');

            await jest.advanceTimersByTimeAsync(LIVE_COPY_START_TIMEOUT_MS);
            jest.useRealTimers();
            await settle();

            expect(backup.activeKey()).toBe('west:30');
        });

        it('ends the search when the viewer picks a source', async () => {
            backup.findWorking();
            await settle();
            await backup.choose(west);

            expect(backup.searchProgress()).toBeNull();
            expect(backup.activeKey()).toBe('west:30');
        });
    });

    it('shows only the host of a source named by its address', async () => {
        find.mockResolvedValue([
            {
                ...copy,
                playlistName: 'http://user:secret@tv.example:8080/get.php',
            },
        ]);
        base.set(live(1, 'http://harbor.test/live/1.m3u8'));
        await settle();

        expect(backup.copies()[0].playlistName).toBe('tv.example');
    });
});
