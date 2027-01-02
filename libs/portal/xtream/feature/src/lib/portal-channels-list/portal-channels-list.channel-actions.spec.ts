import { signal } from '@angular/core';
import { ChannelDetailsDialogComponent } from '@iptvnator/ui/components';
import { PortalChannelsListComponent } from './portal-channels-list.component';

describe('Xtream live channel menu: stream address and details', () => {
    const streamUrl =
        'http://portal.example.test/live/viewer/secret-pass/17.m3u8';
    const channel = {
        xtream_id: 17,
        type: 'live' as const,
        title: 'Motion Arena',
        stream_icon: 'https://logos.example.test/motion-arena.png',
        epg_channel_id: 'motion-arena',
        tv_archive: 1,
        tv_archive_duration: '3',
    };

    function setup() {
        const copy = jest.fn().mockResolvedValue(undefined);
        const constructStreamUrl = jest.fn().mockReturnValue(streamUrl);
        const dialog = { open: jest.fn() };
        const component: PortalChannelsListComponent = Object.assign(
            Object.create(PortalChannelsListComponent.prototype),
            {
                xtreamStore: {
                    constructStreamUrl,
                    getSelectedCategory: () => ({ name: 'Sports' }),
                    currentPlaylist: () => ({ id: 'pl-1' }),
                    selectedContentType: () => 'live',
                },
                contextMenuChannel: signal(channel),
                streamUrlCopier: { copy },
                dialog,
            }
        );
        return { component, constructStreamUrl, copy, dialog };
    }

    afterEach(() => jest.restoreAllMocks());

    it('reads the selected mapping before and after the mapping dialog', async () => {
        const key = 'xtream:playlist:9';
        const { component } = setup();
        const runtime = { supportsEpgMapping: false };
        const getEpgMapping = jest
            .fn()
            .mockResolvedValueOnce({ epgChannelId: ' guide ' })
            .mockResolvedValueOnce(null);
        Object.assign(component, {
            runtime,
            epgPreferences: { enabled: () => true },
            backend: () => ({ getEpgMapping }),
        });
        expect(await component['readEpgMapping'](key)).toBeNull();
        expect(getEpgMapping).not.toHaveBeenCalled();
        runtime.supportsEpgMapping = true;
        expect(await component['readEpgMapping'](key)).toBe('guide');
        expect(await component['readEpgMapping'](key)).toBeNull();
        expect(getEpgMapping).toHaveBeenCalledWith(key);
    });

    it('copies the live address without selecting the channel', () => {
        const { component, constructStreamUrl, copy } = setup();

        component.copyStreamUrl();

        expect(constructStreamUrl).toHaveBeenCalledWith(
            channel,
            undefined,
            false
        );
        expect(copy).toHaveBeenCalledWith(streamUrl);
    });

    it('opens the details with the password masked on screen and the whole address kept for copying', () => {
        const { component, dialog } = setup();
        const openForPortal = jest.spyOn(
            ChannelDetailsDialogComponent,
            'openForPortal'
        );

        component.openChannelDetails();

        const details = openForPortal.mock.calls[0]?.[1];
        expect(openForPortal.mock.calls[0]?.[0]).toBe(dialog);
        expect(details?.playlistId).toBe('pl-1');
        expect(details).toMatchObject({
            archiveDays: 3,
            shownStreamUrl:
                'http://portal.example.test/live/viewer/\u2022\u2022\u2022\u2022\u2022\u2022/17.m3u8',
            portalChannel: {
                id: '17',
                name: 'Motion Arena',
                url: streamUrl,
                group: { title: 'Sports' },
                tvg: {
                    id: 'motion-arena',
                    logo: 'https://logos.example.test/motion-arena.png',
                },
            },
        });
    });

    it('reports no archive when the provider sends the flag as the text "0"', () => {
        const { component } = setup();
        component.contextMenuChannel.set({
            ...channel,
            tv_archive: '0' as unknown as number,
        });
        const openForPortal = jest.spyOn(
            ChannelDetailsDialogComponent,
            'openForPortal'
        );

        component.openChannelDetails();

        expect(openForPortal.mock.calls[0]?.[1].archiveDays).toBe(0);
    });

    it('offers both actions for a live row only and does nothing once the row is gone', () => {
        const { component, copy, dialog } = setup();
        const menu = component as unknown as { contextMenuIsLive(): boolean };
        const openForPortal = jest.spyOn(
            ChannelDetailsDialogComponent,
            'openForPortal'
        );

        expect(menu.contextMenuIsLive()).toBe(true);
        component.contextMenuChannel.set({ ...channel, type: 'movie' });
        expect(menu.contextMenuIsLive()).toBe(false);

        component.contextMenuChannel.set(null);
        expect(menu.contextMenuIsLive()).toBe(false);
        component.copyStreamUrl();
        component.openChannelDetails();

        expect(copy).toHaveBeenCalledWith(null);
        expect(openForPortal).not.toHaveBeenCalled();
        expect(dialog.open).not.toHaveBeenCalled();
    });

    it('falls back to the name and the poster when a row has no title or icon', () => {
        const { component } = setup();
        component.contextMenuChannel.set({
            xtream_id: 18,
            type: 'live',
            name: 'Civic One',
            poster_url: 'https://logos.example.test/civic-one.png',
        });
        const openForPortal = jest.spyOn(
            ChannelDetailsDialogComponent,
            'openForPortal'
        );

        component.openChannelDetails();

        expect(openForPortal.mock.calls[0]?.[1]).toMatchObject({
            archiveDays: 0,
            portalChannel: {
                name: 'Civic One',
                tvg: {
                    id: '',
                    logo: 'https://logos.example.test/civic-one.png',
                },
            },
        });
    });
});
