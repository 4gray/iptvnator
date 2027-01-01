import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    XTREAM_DATA_SOURCE,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { SettingsStore } from '@iptvnator/services';
import type {
    LiveChannelCopy,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { XtreamLiveBackup } from './xtream-live-backup';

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

describe('XtreamLiveBackup', () => {
    const lab = signal(true);
    const find = jest.fn();
    const base = signal<ResolvedPortalPlayback | null>(null);
    let backup: XtreamLiveBackup;
    let playback: ReturnType<XtreamLiveBackup['connect']>;

    const settle = async () => {
        TestBed.tick();
        await new Promise((resolve) => setTimeout(resolve));
        TestBed.tick();
    };

    beforeEach(() => {
        lab.set(true);
        base.set(null);
        find.mockReset().mockResolvedValue([copy]);
        window.electron = {
            dbFindLiveChannelCopies: find,
        } as unknown as typeof window.electron;
        TestBed.configureTestingModule({
            providers: [
                XtreamLiveBackup,
                {
                    provide: SettingsStore,
                    useValue: { liveBackupStreamLab: lab },
                },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: {
                        getPlaylist: async (id: string) => ({
                            id,
                            name: id === 'north' ? 'Northline' : 'Harbor TV',
                            serverUrl: `http://${id}.test`,
                            username: 'user',
                            password: 'pass',
                            userAgent: `${id}-agent`,
                        }),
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

        await backup.select(copy);
        expect(playback()).toEqual(
            expect.objectContaining({
                streamUrl: 'http://north.test/live/30.m3u8',
                userAgent: 'north-agent',
                title: 'Fieldside Sports',
                catalogIdentity: { playlistId: 'harbor', type: 'live', id: 1 },
            })
        );
        expect(backup.activeKey()).toBe('north:30');

        await backup.select(null);
        expect(playback()?.streamUrl).toBe('http://harbor.test/live/1.m3u8');
        expect(backup.activeKey()).toBe('');
    });

    it('drops the copy when another channel is tuned', async () => {
        base.set(live(1, 'http://harbor.test/live/1.m3u8'));
        await settle();
        await backup.select(copy);

        find.mockResolvedValue([]);
        base.set(live(2, 'http://harbor.test/live/2.m3u8'));
        await settle();

        expect(playback()?.streamUrl).toBe('http://harbor.test/live/2.m3u8');
        expect(backup.copies()).toEqual([]);
        expect(backup.activeCopy()).toBeNull();
    });

    it('looks for nothing while the lab is off or the runtime has no catalog', async () => {
        lab.set(false);
        base.set(live(1, 'http://harbor.test/live/1.m3u8'));
        await settle();
        expect(find).not.toHaveBeenCalled();
        expect(backup.copies()).toEqual([]);

        lab.set(true);
        delete (window as { electron?: unknown }).electron;
        base.set(live(3, 'http://harbor.test/live/3.m3u8'));
        await settle();
        expect(backup.copies()).toEqual([]);
    });
});
