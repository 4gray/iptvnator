import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    SourceChoiceService,
    SourceStatusService,
} from '@iptvnator/portal/shared/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { DatabaseService } from '@iptvnator/services';
import { CatalogTitleMatchService } from '@iptvnator/services/catalog-title-match';
import type { SourceStatus } from '@iptvnator/shared/interfaces';
import { XtreamDetailLoadErrorComponent } from './xtream-detail-load-error.component';

describe('XtreamDetailLoadErrorComponent', () => {
    const failed = { _id: 'old', title: 'Old Portal' };
    const status = signal<SourceStatus>({ reachability: 'ok' });
    const detailsError = signal<string | null>(null);
    const recheck = jest.fn();
    const navigate = jest.fn();
    const getContentByXtreamId = jest.fn();
    const matchTitles = jest.fn();
    let fixture: ComponentFixture<XtreamDetailLoadErrorComponent>;

    beforeEach(() => {
        jest.clearAllMocks();
        status.set({ reachability: 'ok' });
        detailsError.set('HTTP 500');
        getContentByXtreamId.mockResolvedValue({ title: 'EN | Night Ferry' });
        matchTitles.mockResolvedValue([
            {
                queryTitle: 'EN | Night Ferry',
                playlistId: 'nova',
                playlistName: 'Nova TV',
                categoryId: 7,
                xtreamId: 42,
                type: 'movie',
                trailingYear: null,
            },
        ]);
        TestBed.configureTestingModule({
            imports: [
                XtreamDetailLoadErrorComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist: signal({ id: 'old' }),
                        detailsError,
                    },
                },
                {
                    provide: DatabaseService,
                    useValue: { getContentByXtreamId },
                },
                {
                    provide: CatalogTitleMatchService,
                    useValue: {
                        matchTitles,
                        visibleMatches: (matches: unknown) => matches,
                    },
                },
                {
                    provide: SourceStatusService,
                    useValue: { recheck, supportsStatusFilter: false },
                },
                {
                    provide: SourceChoiceService,
                    useValue: {
                        sources: () =>
                            new Map([
                                ['old', { playlist: failed, status: status() }],
                            ]),
                        rankOf: () => () => ({ group: 1, order: 0 }),
                    },
                },
                { provide: Router, useValue: { url: '/x', navigate } },
            ],
        });
        fixture = TestBed.createComponent(XtreamDetailLoadErrorComponent);
        fixture.componentRef.setInput('type', 'movie');
        fixture.componentRef.setInput('contentId', 10);
    });

    const heading = () =>
        (fixture.nativeElement as HTMLElement)
            .querySelector('h1')
            ?.textContent?.trim();

    async function settle(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    }

    it('asks the failed source once and says why it failed', () => {
        fixture.detectChanges();
        expect(recheck).toHaveBeenCalledTimes(1);
        expect(recheck).toHaveBeenCalledWith(failed);
        expect(heading()).toBe('HTTP 500');

        status.set({ reachability: 'ok', pending: true });
        fixture.detectChanges();
        expect(heading()).toBe('PORTALS.DETAILS_LOAD_FAILED');

        for (const [next, screen] of [
            [{ reachability: 'bad', reason: 'timeout' }, 'NO_SIGNAL'],
            [{ reachability: 'bad', reason: 'auth' }, 'SCRAMBLED'],
            [{ reachability: 'bad', reason: 'http' }, 'INTERFERENCE'],
            [{ reachability: 'expired' }, 'OFF_AIR'],
        ] as [SourceStatus, string][]) {
            status.set(next);
            fixture.detectChanges();
            expect(heading()).toBe(`PORTALS.SIGNAL_VIEW.${screen}.TITLE`);
        }
        expect(recheck).toHaveBeenCalledTimes(1);
    });

    it('opens the same title in another source', async () => {
        await settle();
        expect(getContentByXtreamId).toHaveBeenCalledWith(10, 'old', 'movie');
        const row = (
            fixture.nativeElement as HTMLElement
        ).querySelector<HTMLElement>(
            '[data-test-id="title-other-sources"] li button'
        );
        expect(row?.textContent).toContain('Nova TV');
        row?.click();
        expect(navigate).toHaveBeenCalledWith(
            ['/workspace/xtreams', 'nova', 'vod', '7', '42'],
            { state: undefined }
        );
    });

    it('offers nothing when the title is not in the saved catalog', async () => {
        getContentByXtreamId.mockResolvedValue(null);
        await settle();
        expect(matchTitles).not.toHaveBeenCalled();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="title-other-sources"]'
            )
        ).toBeNull();
    });
});
