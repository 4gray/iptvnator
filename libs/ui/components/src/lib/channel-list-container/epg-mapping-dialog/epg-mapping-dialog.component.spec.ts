import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateModule } from '@ngx-translate/core';
import {
    EpgRuntimeBridgeService,
    EpgService,
} from '@iptvnator/epg/data-access';
import { EpgMappingDialogComponent } from './epg-mapping-dialog.component';

describe('EPG mapping search recovery', () => {
    let fixture: ComponentFixture<EpgMappingDialogComponent>;
    const matches = [{ id: 'demo', displayName: 'Demo news', iconUrl: null }];
    const bridge = {
        getEpgMapping: vi.fn().mockResolvedValue(null),
        searchEpgChannels: vi.fn(),
        setEpgMapping: vi.fn().mockResolvedValue({ success: true }),
        deleteEpgMapping: vi.fn().mockResolvedValue({ success: true }),
    };
    const epgService = { refreshEpgData: vi.fn() };

    beforeEach(async () => {
        bridge.searchEpgChannels.mockReset().mockResolvedValue(matches);
        epgService.refreshEpgData.mockClear();
        await TestBed.configureTestingModule({
            imports: [EpgMappingDialogComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: { channelKey: 'news', channelName: 'News' },
                },
                { provide: MatDialogRef, useValue: { close: vi.fn() } },
                { provide: MatSnackBar, useValue: { open: vi.fn() } },
                { provide: EpgRuntimeBridgeService, useValue: bridge },
                { provide: EpgService, useValue: epgService },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(EpgMappingDialogComponent);
        await fixture.whenStable();
        // RxJS debounces with an interval. Leave Angular's render scheduler on real time.
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    async function search(term: string) {
        fixture.componentInstance.onSearchInput(term);
        await vi.advanceTimersByTimeAsync(301);
        await fixture.whenStable();
    }

    it('says what the search matches while the query is empty', () => {
        const input = (
            fixture.nativeElement as HTMLElement
        ).querySelector<HTMLInputElement>('input.app-field__control');

        expect(input?.placeholder).toBe(
            'EPG_MAPPING_DIALOG.SEARCH_PLACEHOLDER'
        );
    });

    it.each(['save', 'remove'] as const)(
        'reloads the open channel schedule after a mapping %s',
        async (action: 'save' | 'remove') => {
            if (action === 'save') {
                fixture.componentInstance.selectChannel('demo');
                fixture.componentInstance.save();
            } else {
                fixture.componentInstance.removeMapping();
            }
            await fixture.whenStable();

            expect(epgService.refreshEpgData).toHaveBeenCalledTimes(1);
        }
    );

    it('distinguishes a rejected lookup from no matches and keeps accepting new queries', async () => {
        bridge.searchEpgChannels.mockRejectedValueOnce(new Error('offline'));
        await search('news');
        expect(fixture.componentInstance.searchFailed()).toBe(true);
        expect(
            fixture.nativeElement.querySelector('[role="alert"]').textContent
        ).toContain('PORTALS.SEARCH_VIEW.ERROR_TITLE');
        expect(fixture.nativeElement.textContent).not.toContain(
            'EPG_MAPPING_DIALOG.NO_RESULTS'
        );
        await search('demo');
        expect(bridge.searchEpgChannels).toHaveBeenCalledTimes(2);
        expect(fixture.componentInstance.searchFailed()).toBe(false);
        expect(fixture.componentInstance.results()).toEqual(matches);
        expect(fixture.componentInstance.loading()).toBe(false);
    });

    it('retries the same query after a synchronous bridge failure', async () => {
        bridge.searchEpgChannels.mockImplementationOnce(() => {
            throw new Error('bridge unavailable');
        });
        await search('news');
        expect(fixture.componentInstance.searchFailed()).toBe(true);
        fixture.nativeElement
            .querySelector('[data-state-action="retry"]')
            .click();
        await vi.advanceTimersByTimeAsync(301);
        expect(bridge.searchEpgChannels).toHaveBeenLastCalledWith('news');
        expect(fixture.componentInstance.results()).toEqual(matches);
        expect(fixture.componentInstance.searchFailed()).toBe(false);
    });

    it('clears a previous selection when the query changes', async () => {
        await search('news');
        fixture.componentInstance.selectChannel('demo');
        await search('new query');
        expect(fixture.componentInstance.selectedId()).toBeNull();
    });

    it('clears a failed lookup when the query becomes too short without another request', async () => {
        bridge.searchEpgChannels.mockRejectedValueOnce(new Error('offline'));
        await search('demo');
        await search(' ');
        expect(bridge.searchEpgChannels).toHaveBeenCalledTimes(1);
        expect(fixture.componentInstance.searchFailed()).toBe(false);
        expect(fixture.componentInstance.loading()).toBe(false);
        expect(fixture.componentInstance.results()).toEqual([]);
        expect(
            fixture.nativeElement.querySelector('[role="status"]')
        ).toBeNull();
    });

    it.each([undefined, null])(
        'treats an unavailable or empty bridge response (%s) as no results',
        async (response: undefined | null) => {
            bridge.searchEpgChannels.mockReturnValueOnce(
                response === undefined ? undefined : Promise.resolve(response)
            );
            await search('demo');
            expect(fixture.componentInstance.results()).toEqual([]);
            expect(fixture.componentInstance.loading()).toBe(false);
            expect(fixture.componentInstance.searchFailed()).toBe(false);
            expect(fixture.nativeElement.textContent).toContain(
                'EPG_MAPPING_DIALOG.NO_RESULTS'
            );
        }
    );
});
