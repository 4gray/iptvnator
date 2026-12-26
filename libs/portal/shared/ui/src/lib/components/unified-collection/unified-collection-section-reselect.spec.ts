import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    NavigationSkipped,
    NavigationSkippedCode,
    provideRouter,
    Router,
} from '@angular/router';
import {
    getOpenCollectionDetailItemState,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { MiniPlayerService } from '@iptvnator/ui/playback/mini-player';
import { Subject } from 'rxjs';
import { createCollectionDetailState } from './unified-collection-detail-state';
import { pushOpenCollectionDetailState } from './unified-collection-history';

@Component({ template: '' })
class EmptyRouteComponent {}

const movie = {
    uid: 'xtream::source::movie:77',
    name: 'Synthetic movie',
    contentType: 'movie',
    sourceType: 'xtream',
    playlistId: 'source',
    playlistName: 'Synthetic source',
    xtreamId: 77,
} as UnifiedCollectionItem;

function createDetail() {
    return TestBed.runInInjectionContext(() =>
        createCollectionDetailState({
            mode: signal('recent'),
            items: signal([movie]),
            isLoading: signal(false),
            portalType: signal(undefined),
            detailTemplate: signal({}),
            onOpen: jest.fn(),
            onClear: jest.fn(),
        })
    );
}

describe('selecting the section whose inline detail is open', () => {
    afterEach(() => window.history.replaceState({}, document.title));

    it.each(['global-recent', 'global-favorites'])(
        'returns to the %s list',
        async (section) => {
            const url = `/workspace/${section}`;
            TestBed.configureTestingModule({
                providers: [
                    provideRouter([
                        {
                            path: `workspace/${section}`,
                            component: EmptyRouteComponent,
                        },
                    ]),
                ],
            });
            const router = TestBed.inject(Router);
            await router.navigateByUrl(url);
            const detail = createDetail();
            pushOpenCollectionDetailState(movie);
            detail.open(movie);
            // The mini player notes the open title, so it must be told first.
            let itemAtHandOver: UnifiedCollectionItem | null = null;
            const handOver = jest
                .spyOn(TestBed.inject(MiniPlayerService), 'closingInPlace')
                .mockImplementation(() => {
                    itemAtHandOver = detail.item();
                });

            await router.navigateByUrl(url);

            expect(handOver).toHaveBeenCalledTimes(1);
            expect(itemAtHandOver).toEqual(movie);
            expect(detail.item()).toBeNull();
            expect(
                getOpenCollectionDetailItemState(window.history.state)
            ).toBeNull();
        }
    );

    it('leaves Back and Forward to the history entry', () => {
        const events = new Subject<unknown>();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: Router,
                    useValue: {
                        url: '/workspace/global-recent',
                        events,
                        currentNavigation: signal({
                            trigger: 'popstate',
                            extras: {},
                        }),
                    },
                },
            ],
        });
        const detail = createDetail();
        detail.open(movie);

        events.next(
            new NavigationSkipped(
                1,
                '/workspace/global-recent',
                '',
                NavigationSkippedCode.IgnoredSameUrlNavigation
            )
        );

        expect(detail.item()).toEqual(movie);
    });
});
