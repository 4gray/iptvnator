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
});
