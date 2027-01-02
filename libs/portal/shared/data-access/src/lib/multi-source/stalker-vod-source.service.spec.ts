import { TestBed } from '@angular/core/testing';
import { StalkerSecondStreamService } from '@iptvnator/portal/stalker/data-access';
import { PlaylistsService } from '@iptvnator/services';
import type { VodSourceCandidate } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { VodSourceResolverService } from './vod-source-resolver.service';

const copy: VodSourceCandidate = {
    id: 'portal:stalker:7',
    playlistId: 'portal',
    playlistName: 'Fixture portal',
    portalType: 'stalker',
    contentId: 7,
    rawTitle: 'Fixture movie',
    matchConfidence: 'exact',
    stalker: {
        providerId: '7',
        categoryId: '3',
        item: {
            id: '7',
            cmd: '/media/7.mpg',
            screenshot_uri: '/covers/7.jpg',
        },
    },
};

describe('Resolving a Stalker copy', () => {
    const resolveStream = jest.fn();
    const getPlaylistById = jest.fn();
    let resolver: VodSourceResolverService;

    beforeEach(() => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        resolveStream.mockReset().mockResolvedValue({
            streamUrl: 'https://stream.example.test/7.mkv',
            title: 'Fixture movie',
            isLive: false,
            headers: { Cookie: 'synthetic' },
        });
        getPlaylistById.mockReset().mockReturnValue(
            of({
                _id: 'portal',
                macAddress: '00:1A:79:00:00:01',
                url: 'https://portal.example.test/c/',
            })
        );
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: StalkerSecondStreamService,
                    useValue: { resolve: resolveStream },
                },
                { provide: PlaylistsService, useValue: { getPlaylistById } },
            ],
        });
        resolver = TestBed.inject(VodSourceResolverService);
    });

    afterEach(() => jest.restoreAllMocks());

    it('asks the portal for the listed row and keeps the timecode', async () => {
        const resolved = await resolver.resolve(copy, { startTime: 95 });

        expect(resolveStream.mock.calls[0]).toEqual([
            expect.objectContaining({
                _id: 'portal',
                portalUrl: 'https://portal.example.test/c/',
            }),
            expect.objectContaining({
                contentType: 'movie',
                sourceType: 'stalker',
                stalkerId: '7',
                categoryId: '3',
                posterUrl: 'https://portal.example.test/covers/7.jpg',
                stalkerItem: expect.objectContaining({
                    cmd: '/media/7.mpg',
                    favoriteContentType: 'vod',
                }),
            }),
        ]);
        expect(resolved).toEqual({
            candidate: copy,
            playback: expect.objectContaining({
                streamUrl: 'https://stream.example.test/7.mkv',
                headers: { Cookie: 'synthetic' },
                startTime: 95,
                contentInfo: {
                    playlistId: 'portal',
                    contentXtreamId: 7,
                    contentType: 'vod',
                },
            }),
        });
    });

    it('cannot play from a source that is gone', async () => {
        getPlaylistById.mockReturnValue(of(undefined));

        await expect(resolver.resolve(copy)).resolves.toBeNull();
        expect(resolveStream).not.toHaveBeenCalled();
    });

    it('reports a refusing portal as unresolvable', async () => {
        resolveStream.mockRejectedValue(new Error('nothing_to_play'));

        await expect(resolver.resolve(copy)).resolves.toBeNull();
    });

    it('drops a link that arrives after the page moved on', async () => {
        let current = true;
        resolveStream.mockImplementation(async () => {
            current = false;
            return { streamUrl: 'https://stream.example.test/7.mkv' };
        });

        await expect(
            resolver.resolve(copy, { isCurrent: () => current })
        ).resolves.toBeNull();
    });
});
