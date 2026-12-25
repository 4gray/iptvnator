import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { ChannelVisibilityService } from '@iptvnator/m3u-state';
import {
    emptyChannelVisibility,
    m3uChannelIdentity,
    setChannelsHidden,
    type Channel,
} from '@iptvnator/shared/interfaces';
import { injectM3uChannelHiding } from './m3u-channel-hiding';

const channelNamed = (name: string) =>
    ({
        name,
        url: `https://example.com/${name}.m3u8`,
        group: { title: 'News' },
    }) as Channel;

describe('injectM3uChannelHiding', () => {
    const hiddenChannel = channelNamed('hidden');
    const listedChannel = channelNamed('listed');
    const setChannelHidden = vi.fn();

    function setup(withStore = true) {
        const channelVisibility = setChannelsHidden(
            emptyChannelVisibility(),
            [m3uChannelIdentity(hiddenChannel)],
            true,
            0
        );
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: ChannelVisibilityService,
                    useValue: { setChannelHidden },
                },
                ...(withStore
                    ? [
                          {
                              provide: Store,
                              useValue: {
                                  selectSignal: () => () => ({
                                      'source-1': { channelVisibility },
                                  }),
                              },
                          },
                      ]
                    : []),
            ],
        });
        return TestBed.runInInjectionContext(() => injectM3uChannelHiding());
    }

    beforeEach(() => setChannelHidden.mockClear());

    it('tells which channels the source hides', () => {
        const hiding = setup();

        expect(hiding.isHidden('source-1', hiddenChannel)).toBe(true);
        expect(hiding.isHidden('source-1', listedChannel)).toBe(false);
        expect(hiding.isHidden('source-2', hiddenChannel)).toBe(false);
        expect(hiding.isHidden('source-1', null)).toBe(false);
    });

    it('flips the channel it is asked about', () => {
        const hiding = setup();

        hiding.toggle('source-1', hiddenChannel);
        hiding.toggle('source-1', listedChannel);

        expect(setChannelHidden.mock.calls).toEqual([
            ['source-1', m3uChannelIdentity(hiddenChannel), false],
            ['source-1', m3uChannelIdentity(listedChannel), true],
        ]);
    });

    it('does nothing without a saved source or a store', () => {
        const hiding = setup(false);

        hiding.toggle(null, listedChannel);
        hiding.toggle('source-1', null);

        expect(hiding.isHidden('source-1', hiddenChannel)).toBe(false);
        expect(setChannelHidden).not.toHaveBeenCalled();
    });
});
