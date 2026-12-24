import { signal } from '@angular/core';
import { ChannelDetailsDialogComponent } from '@iptvnator/ui/components';
import { StalkerLiveStreamLayoutComponent } from './stalker-live-stream-layout.component';

describe('Stalker live channel menu: stream address and details', () => {
    const channel = {
        id: 'legacy-17',
        stream_id: 'provider-17',
        cmd: 'ffrt4://example.test/itv/17',
        name: 'Motion Arena',
        tv_genre_id: 4,
        logo: 'https://logos.example.test/motion-arena.png',
    };

    function setup(radio = false) {
        const copy = jest.fn().mockResolvedValue(undefined);
        const resolveItvPlayback = jest.fn().mockResolvedValue({
            streamUrl: 'http://portal.example.test/play/itv-17?token=synthetic',
        });
        const resolveRadioPlayback = jest.fn().mockResolvedValue({
            streamUrl: 'http://portal.example.test/play/radio-17',
        });
        const dialog = { open: jest.fn() };
        const component: StalkerLiveStreamLayoutComponent = Object.assign(
            Object.create(StalkerLiveStreamLayoutComponent.prototype),
            {
                stalkerStore: {
                    resolveItvPlayback,
                    resolveRadioPlayback,
                    itvCategories: () => [
                        { category_id: '*', category_name: '' },
                        { category_id: '4', category_name: 'Sports' },
                    ],
                },
                contextMenuChannel: signal(channel),
                isRadioMode: signal(radio),
                selectedCategoryTitle: () => 'All categories',
                streamUrlCopier: { copy },
                dialog,
            }
        );
        return { component, copy, dialog, resolveItvPlayback };
    }

    afterEach(() => jest.restoreAllMocks());

    it.each([
        [false, 'http://portal.example.test/play/itv-17?token=synthetic'],
        [true, 'http://portal.example.test/play/radio-17'],
    ])(
        'asks the portal for a link and copies it (radio: %s)',
        async (radio, expected) => {
            const { component, copy } = setup(radio);

            component.copyStreamUrl();

            await expect(copy.mock.calls[0]?.[0]).resolves.toBe(expected);
        }
    );

    it('opens the details with the category of the channel, not the title of the list, and no stream address or archive row', () => {
        const { component, dialog, resolveItvPlayback } = setup();
        const openForPortal = jest.spyOn(
            ChannelDetailsDialogComponent,
            'openForPortal'
        );

        component.openChannelDetails();

        expect(openForPortal.mock.calls[0]?.[0]).toBe(dialog);
        const details = openForPortal.mock.calls[0]?.[1];
        expect(details?.archiveDays).toBeUndefined();
        expect(details?.portalChannel).toMatchObject({
            id: 'provider-17',
            name: 'Motion Arena',
            url: '',
            group: { title: 'Sports' },
            tvg: { logo: 'https://logos.example.test/motion-arena.png' },
        });
        expect(resolveItvPlayback).not.toHaveBeenCalled();
    });
});
