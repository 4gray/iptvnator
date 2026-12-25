import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { PortalCatalogHideWatched } from '@iptvnator/portal/shared/util';
import { CategoryContentViewComponent } from '../category-content-view.component';

/** The switch as a facade offers it; unsupported until a case says so. */
export function createVersionGrouping() {
    const enabled = signal(false);
    return {
        supported: signal(false),
        enabled,
        setEnabled: (value: boolean) => enabled.set(value),
    };
}

/** Companion cases share the existing catalog fixture without enlarging its suite. */
export function registerHideWatchedCases({
    getFixture,
    catalog,
    isPaginatedContentLoading,
    categoryItemCount,
    hasMore,
}: {
    getFixture(): ComponentFixture<CategoryContentViewComponent>;
    catalog: {
        provider: 'xtream' | 'stalker';
        hideWatched?: PortalCatalogHideWatched;
        versionGrouping: ReturnType<typeof createVersionGrouping>;
        paginatedContent: WritableSignal<unknown[]>;
    };
    isPaginatedContentLoading: WritableSignal<boolean>;
    categoryItemCount: WritableSignal<number>;
    hasMore: WritableSignal<boolean>;
}) {
    it('switches one card per film from the menu', () => {
        const { enabled, supported } = catalog.versionGrouping;
        supported.set(true);
        const key = getFixture().componentInstance.gridResetKey();
        getFixture().detectChanges();
        getFixture().nativeElement.querySelector('.refine-action').click();
        getFixture().detectChanges();
        const checkbox = document.querySelector<HTMLButtonElement>(
            '[data-test-id="refine-group-versions"]'
        );
        expect(checkbox?.getAttribute('aria-checked')).toBe('false');
        checkbox?.click();
        expect(enabled()).toBe(true);
        expect(getFixture().componentInstance.gridResetKey()).not.toBe(key);
        // A view setting, not a filter: nothing to count or to clear.
        expect(getFixture().componentInstance.activeRefinementCount()).toBe(0);
    });

    it('offers only the Stalker hide-watched checkbox, with a removable chip and truthful loaded count', () => {
        const enabled = signal(false);
        const setEnabled = vi.fn((value: boolean) => enabled.set(value));
        catalog.provider = 'stalker';
        catalog.hideWatched = {
            enabled,
            loadState: signal('ready'),
            hasSnapshot: signal(true),
            paused: signal(false),
            resumeVersion: signal(0),
            setEnabled,
            retryPositions: vi.fn(),
            continueLoading: vi.fn(),
            pauseAutomaticLoading: vi.fn(),
        };
        isPaginatedContentLoading.set(false);
        categoryItemCount.set(100);
        catalog.paginatedContent.set([{ id: 2 }]);
        getFixture().detectChanges();
        getFixture().nativeElement.querySelector('.refine-action').click();
        getFixture().detectChanges();
        const checkbox = document.querySelector<HTMLButtonElement>(
            '[role="menuitemcheckbox"]'
        );
        expect(checkbox).not.toBeNull();
        expect(checkbox?.getAttribute('aria-checked')).toBe('false');
        checkbox?.click();
        getFixture().detectChanges();
        expect(setEnabled).toHaveBeenCalledWith(true);
        expect(getFixture().componentInstance.activeRefinementCount()).toBe(1);
        expect(getFixture().componentInstance.categoryItemSubtitle()).toEqual({
            key: 'WORKSPACE.REFINE_HIDE_WATCHED_COUNT',
            params: { shown: 1, count: 100 },
        });
        getFixture().nativeElement.querySelector('.hide-watched-chip').click();
        getFixture().detectChanges();
        expect(setEnabled).toHaveBeenLastCalledWith(false);
        catalog.paginatedContent.set([]);
    });

    it('disables the checkbox without a progress snapshot and exposes progress retry', () => {
        catalog.provider = 'stalker';
        const loadState = signal<'error' | 'retrying'>('error');
        const retryPositions = vi.fn(() => loadState.set('retrying'));
        catalog.hideWatched = {
            enabled: signal(false),
            loadState,
            hasSnapshot: signal(false),
            paused: signal(false),
            resumeVersion: signal(0),
            setEnabled: vi.fn(),
            retryPositions,
            continueLoading: vi.fn(),
            pauseAutomaticLoading: vi.fn(),
        };
        isPaginatedContentLoading.set(false);
        const fixture = getFixture();
        fixture.detectChanges();
        const notice = fixture.nativeElement.querySelector(
            '.catalog-progress-notice[role="alert"]'
        ) as HTMLElement;
        const button = notice.querySelector('button') as HTMLButtonElement;
        button.click();
        fixture.detectChanges();
        expect(retryPositions).toHaveBeenCalledTimes(1);
        expect(
            fixture.nativeElement.querySelector('.catalog-progress-notice')
        ).toBe(notice);
        expect(notice.getAttribute('aria-busy')).toBe('true');
        expect(button.disabled).toBe(true);
        loadState.set('error');
        fixture.detectChanges();
        expect(button.disabled).toBe(false);

        fixture.nativeElement.querySelector('.refine-action').click();
        fixture.detectChanges();
        expect(
            document.querySelector<HTMLButtonElement>(
                '[role="menuitemcheckbox"]'
            )?.disabled
        ).toBe(true);
    });

    it('returns keyboard focus to Refine after clearing the hide-watched chip', async () => {
        const enabled = signal(true);
        const setEnabled = vi.fn((value: boolean) => enabled.set(value));
        catalog.provider = 'stalker';
        catalog.hideWatched = {
            enabled,
            loadState: signal('ready'),
            hasSnapshot: signal(true),
            paused: signal(false),
            resumeVersion: signal(0),
            setEnabled,
            retryPositions: vi.fn(),
            continueLoading: vi.fn(),
            pauseAutomaticLoading: vi.fn(),
        };
        isPaginatedContentLoading.set(false);
        const fixture = getFixture();
        fixture.detectChanges();
        const chip = fixture.nativeElement.querySelector(
            '.hide-watched-chip'
        ) as HTMLButtonElement;
        expect(chip).not.toBeNull();
        chip.focus();
        expect(document.activeElement).toBe(chip);
        chip.click();
        fixture.detectChanges();
        await fixture.whenStable();
        expect(setEnabled).toHaveBeenCalledWith(false);
        expect(
            fixture.nativeElement.querySelector('.hide-watched-chip')
        ).toBeNull();
        expect(document.activeElement).toBe(
            fixture.nativeElement.querySelector('.refine-action')
        );
    });

    it('keeps source has-more separate from the paused automatic-loading gate', () => {
        catalog.hideWatched = {
            enabled: signal(true),
            loadState: signal('ready'),
            hasSnapshot: signal(true),
            paused: signal(true),
            resumeVersion: signal(0),
            setEnabled: vi.fn(),
            retryPositions: vi.fn(),
            continueLoading: vi.fn(),
            pauseAutomaticLoading: vi.fn(),
        };
        hasMore.set(true);
        isPaginatedContentLoading.set(false);
        getFixture().detectChanges();
        expect(getFixture().componentInstance.sourceHasMore()).toBe(true);
        expect(getFixture().componentInstance.infiniteHasMore()).toBe(false);
        const grid = getFixture().debugElement.query(By.css('app-grid-list'))
            .componentInstance as {
            sourceHasMore(): boolean;
            loadMorePaused(): boolean;
            continueLoading: { emit(): void };
        };
        expect(grid.sourceHasMore()).toBe(true);
        expect(grid.loadMorePaused()).toBe(true);
        grid.continueLoading.emit();
        expect(catalog.hideWatched.continueLoading).toHaveBeenCalledTimes(1);
    });
}
