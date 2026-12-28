import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    NavigationEnd,
    NavigationStart,
    Router,
    type Event as RouterEvent,
} from '@angular/router';
import { ParentalLockService, SettingsStore } from '@iptvnator/services';
import {
    VideoPlayer,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { Subject } from 'rxjs';
import type { PreviewStream } from './mini-player-channel.service';
import {
    MiniPlayerPreviewService,
    previewChannelKey,
} from './mini-player-preview.service';
import { MiniPlayerService } from './mini-player.service';

const sports = '/workspace/sports';
const channel = (itemId: string) => ({
    playlistId: 'm1',
    itemId,
    name: `Arena ${itemId}`,
});
const target = (itemId: string) => ({
    url: '/workspace/playlists/m1/all',
    state: { openM3uChannelId: itemId },
    resume: false,
});

describe('MiniPlayerPreviewService', () => {
    function setup({ enabled = false, player = VideoPlayer.VideoJs } = {}) {
        const events = new Subject<RouterEvent>();
        const router = {
            events,
            url: sports,
            navigateByUrl: vi.fn(async () => true),
        };
        const locked = signal(false);
        const miniPlayerEnabled = signal(enabled);
        TestBed.configureTestingModule({
            providers: [
                { provide: Router, useValue: router },
                {
                    provide: SettingsStore,
                    useValue: { miniPlayerEnabled, player: () => player },
                },
                { provide: ParentalLockService, useValue: { active: locked } },
            ],
        });
        const preview = TestBed.inject(MiniPlayerPreviewService);
        const service = TestBed.inject(MiniPlayerService);
        const resolve = vi.fn(
            async ({
                itemId,
            }: {
                itemId: string;
            }): Promise<PreviewStream | null> => ({
                playback: {
                    streamUrl: `https://media.test/${itemId}.m3u8`,
                    title: itemId,
                } as ResolvedPortalPlayback,
                player: null,
            })
        );
        preview.loadChannels = async () => ({ resolve }) as never;
        const go = async (to: string) => {
            events.next(new NavigationStart(1, to));
            router.url = to;
            events.next(new NavigationEnd(1, to, to));
            await Promise.resolve();
        };
        return { preview, service, router, resolve, locked, go };
    }

    it('plays in the window without the setting and names the channel', async () => {
        const { preview, service, router } = setup();
        const opened = preview.open(channel('a'), target('a'));
        // The row answers the click before the stream is known.
        expect(preview.playing()).toBe(previewChannelKey(channel('a')));
        expect(await opened).toBe(true);
        expect(service.session()).toMatchObject({
            isLive: true,
            playback: { streamUrl: 'https://media.test/a.m3u8' },
        });

        await preview.open(channel('b'), target('b'));
        expect(service.session()?.playback.title).toBe('b');
        expect(preview.playing()).toBe(previewChannelKey(channel('b')));

        // A click on the window leads to the channel, not back to the list.
        await service.expand();
        expect(router.navigateByUrl).toHaveBeenCalledWith(target('b').url, {
            state: target('b').state,
        });

        preview.stop();
        expect(service.session()).toBeNull();
        expect(preview.playing()).toBeNull();
    });

    it('lets the latest of two quick clicks win', async () => {
        const { preview, service, resolve } = setup();
        let finish: (stream: PreviewStream | null) => void = () => undefined;
        resolve.mockReturnValueOnce(new Promise((done) => (finish = done)));
        const slow = preview.open(channel('a'), target('a'));
        await preview.open(channel('b'), target('b'));
        finish(null);
        // Overtaken, not failed: the page of "a" must not open.
        expect(await slow).toBe(true);
        expect(service.session()?.playback.title).toBe('b');
    });

    it('leaves what the window cannot play to the page', async () => {
        const external = setup({ player: VideoPlayer.MPV });
        expect(await external.preview.open(channel('a'), target('a'))).toBe(
            false
        );
        expect(external.resolve).not.toHaveBeenCalled();
        TestBed.resetTestingModule();

        const { preview, resolve } = setup();
        resolve.mockResolvedValueOnce(null);
        expect(await preview.open(channel('a'), target('a'))).toBe(false);
        resolve.mockRejectedValueOnce(new Error('offline'));
        expect(await preview.open(channel('a'), target('a'))).toBe(false);
        expect(preview.playing()).toBeNull();
    });

    it('does not pull the user back to a channel that failed after they left', async () => {
        const { preview, resolve, go } = setup();
        let finish: (stream: null) => void = () => undefined;
        resolve.mockReturnValueOnce(new Promise((done) => (finish = done)));
        const opened = preview.open(channel('a'), target('a'));
        await go('/workspace/dashboard');
        finish(null);
        expect(await opened).toBe(true);
    });

    it('ends with its page while the setting is off', async () => {
        const { preview, service, go } = setup();
        await preview.open(channel('a'), target('a'));
        await go(`${sports}?q=arena`);
        expect(service.session()).not.toBeNull();
        await go('/workspace/dashboard');
        expect(service.session()).toBeNull();
    });

    it('stays over the next page with the setting on', async () => {
        const { preview, service, go } = setup({ enabled: true });
        await preview.open(channel('a'), target('a'));
        await go('/workspace/dashboard');
        expect(service.session()).not.toBeNull();
    });

    it('starts nothing for a list, a profile or a lock state that is gone', async () => {
        const { preview, service, resolve, go, locked } = setup();
        const later = () => {
            let finish: () => void = () => undefined;
            const stream = { playback: { streamUrl: 'x' }, player: null };
            resolve.mockReturnValueOnce(
                new Promise((done) => (finish = () => done(stream as never)))
            );
            const opened = preview.open(channel('a'), target('a'));
            return { opened, finish: () => finish() };
        };
        const switched = later();
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        switched.finish();
        expect(await switched.opened).toBe(true);
        expect(service.session()).toBeNull();

        const left = later();
        await go('/workspace/dashboard');
        left.finish();
        await left.opened;
        expect(service.session()).toBeNull();

        await go(sports);
        await preview.open(channel('b'), target('b'));
        const closed = later();
        service.close();
        closed.finish();
        expect(await closed.opened).toBe(true);
        expect(service.session()).toBeNull();

        await preview.open(channel('b'), target('b'));
        expect(service.session()).not.toBeNull();
        locked.set(true);
        TestBed.tick();
        expect(service.session()).toBeNull();
    });
});
