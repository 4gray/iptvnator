import { TestBed } from '@angular/core/testing';
import {
    EpgPreferencesService,
    EpgSourceSettingsService,
} from '@iptvnator/services';
import { EpgChannelMetadata } from '@iptvnator/shared/interfaces';
import { of, Subject } from 'rxjs';
import {
    EpgChannelLogoService,
    pickChannelLogo,
} from './epg-channel-logo.service';
import {
    EpgImportProgress,
    EpgRuntimeBridgeService,
} from './epg-runtime-bridge.service';
import { EpgService } from './epg.service';

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));

function metadata(
    entries: Record<string, string | null>
): Map<string, EpgChannelMetadata | null> {
    return new Map(
        Object.entries(entries).map(([id, icon]) => [
            id,
            icon === null ? null : { id, displayName: id, iconUrl: icon },
        ])
    );
}

describe('pickChannelLogo', () => {
    it('keeps the playlist logo and lets the guide fill a missing one', () => {
        expect(pickChannelLogo('own.png', 'epg.png', false)).toBe('own.png');
        expect(pickChannelLogo(' ', 'epg.png', false)).toBe('epg.png');
        expect(pickChannelLogo(undefined, '', false)).toBe('');
    });

    it('prefers the guide logo when asked, falling back to the own one', () => {
        expect(pickChannelLogo('own.png', 'epg.png', true)).toBe('epg.png');
        expect(pickChannelLogo('own.png', null, true)).toBe('own.png');
    });
});

describe('EpgChannelLogoService', () => {
    let getChannelMetadataForChannels: jest.Mock;
    let progress: ((data: EpgImportProgress) => void) | undefined;
    let sourcesChanged: Subject<void>;
    let enabled: boolean;

    function create(): EpgChannelLogoService {
        TestBed.configureTestingModule({
            providers: [
                EpgChannelLogoService,
                {
                    provide: EpgService,
                    useValue: { getChannelMetadataForChannels },
                },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: {
                        supportsChannelMetadata: true,
                        onProgress: (cb: typeof progress) => (progress = cb),
                    },
                },
                {
                    provide: EpgPreferencesService,
                    useValue: { enabled: () => enabled },
                },
                {
                    provide: EpgSourceSettingsService,
                    useValue: { changed$: sourcesChanged },
                },
            ],
        });
        return TestBed.inject(EpgChannelLogoService);
    }

    beforeEach(() => {
        enabled = true;
        progress = undefined;
        sourcesChanged = new Subject<void>();
        getChannelMetadataForChannels = jest.fn((ids: string[]) =>
            of(
                metadata(
                    Object.fromEntries(
                        ids.map((id) => [
                            id,
                            id === 'none' ? null : `${id}.png`,
                        ])
                    )
                )
            )
        );
    });

    afterEach(() => TestBed.resetTestingModule());

    it('coalesces requests from one tick into a single batched read', async () => {
        const service = create();
        service.request(['a', ' b ', '', null]);
        service.request(['b', 'c']);
        await flush();

        expect(getChannelMetadataForChannels).toHaveBeenCalledTimes(1);
        expect(getChannelMetadataForChannels).toHaveBeenCalledWith(
            ['a', 'b', 'c'],
            undefined
        );
        expect(service.iconFor('b')).toBe('b.png');
    });

    it('does not ask again for answered ids, including ones without an icon', async () => {
        const service = create();
        service.request(['a', 'none']);
        await flush();
        const version = service.version();
        service.request(['a', 'none']);
        await flush();

        expect(getChannelMetadataForChannels).toHaveBeenCalledTimes(1);
        expect(service.iconFor('none')).toBe('');
        expect(service.version()).toBe(version);
    });

    it('requests only logo-less rows unless guide logos are preferred', async () => {
        const service = create();
        const rows = [
            { logo: 'own.png', epgId: 'a' },
            { logo: '', epgId: 'b' },
            { logo: null, epgId: null },
        ];
        service.requestFor(rows, false);
        await flush();
        expect(getChannelMetadataForChannels).toHaveBeenLastCalledWith(
            ['b'],
            undefined
        );

        service.requestFor(rows, true);
        await flush();
        expect(getChannelMetadataForChannels).toHaveBeenLastCalledWith(
            ['a'],
            undefined
        );
        expect(service.logoFor('own.png', 'a', true)).toBe('a.png');
        expect(service.logoFor('own.png', 'a', false)).toBe('own.png');
    });

    it('retries ids whose read failed (empty answer)', async () => {
        getChannelMetadataForChannels.mockReturnValueOnce(of(new Map()));
        const service = create();
        service.request(['a']);
        await flush();
        service.request(['a']);
        await flush();

        expect(getChannelMetadataForChannels).toHaveBeenCalledTimes(2);
        expect(service.iconFor('a')).toBe('a.png');
    });

    it('drops the cache when sources change or an import completes', async () => {
        const service = create();
        service.request(['a']);
        await flush();

        sourcesChanged.next();
        expect(service.iconFor('a')).toBe('');
        service.request(['a']);
        await flush();

        progress?.({ status: 'complete' } as EpgImportProgress);
        service.request(['a']);
        await flush();

        expect(getChannelMetadataForChannels).toHaveBeenCalledTimes(3);
    });

    it('keeps playlist-scoped answers apart from global ones', async () => {
        const service = create();
        service.request(['a'], ['http://epg.example.test/local.xml']);
        await flush();

        expect(getChannelMetadataForChannels).toHaveBeenCalledWith(['a'], {
            sourceUrls: ['http://epg.example.test/local.xml'],
        });
        expect(
            service.iconFor('a', ['http://epg.example.test/local.xml'])
        ).toBe('a.png');
        expect(service.iconFor('a')).toBe('');
    });

    it('fetches the rows asked for last again after an import completes', async () => {
        const service = create();
        service.request(['a', 'b']);
        await flush();

        progress?.({ status: 'complete' } as EpgImportProgress);
        await flush();

        expect(getChannelMetadataForChannels).toHaveBeenCalledTimes(2);
        expect(getChannelMetadataForChannels).toHaveBeenLastCalledWith(
            ['a', 'b'],
            undefined
        );
        expect(service.iconFor('a')).toBe('a.png');
    });

    it('does nothing while the guide is turned off', async () => {
        enabled = false;
        const service = create();
        service.request(['a']);
        await flush();

        expect(getChannelMetadataForChannels).not.toHaveBeenCalled();
    });
});
