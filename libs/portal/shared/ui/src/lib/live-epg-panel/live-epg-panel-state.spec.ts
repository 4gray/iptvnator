import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LIVE_EPG_PANEL_STATE_STORAGE_KEY } from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { EpgViewMode } from '@iptvnator/shared/interfaces';
import { getTodayEpgDateKey } from '@iptvnator/ui/epg';
import { createLiveEpgPanelState } from './live-epg-panel-state';

describe('createLiveEpgPanelState', () => {
    const viewMode = signal<EpgViewMode>('timeline');

    function create() {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgViewMode: viewMode },
                },
            ],
        });
        return TestBed.runInInjectionContext(() => createLiveEpgPanelState());
    }

    afterEach(() => {
        localStorage.removeItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY);
        viewMode.set('timeline');
    });

    it('starts expanded on today with the view chosen in settings', () => {
        const panel = create();

        expect(panel.isCollapsed()).toBe(false);
        expect(panel.selectedDate()).toBe(getTodayEpgDateKey());
        expect(panel.viewMode()).toBe('timeline');

        viewMode.set('list');
        expect(panel.viewMode()).toBe('list');
    });

    describe('on a phone', () => {
        const originalMatchMedia = window.matchMedia;

        beforeEach(() => {
            window.matchMedia = ((query: string) => ({
                matches: query.includes('max-width: 640px'),
                media: query,
            })) as typeof window.matchMedia;
        });

        afterEach(() => {
            window.matchMedia = originalMatchMedia;
        });

        it('starts as the one-line strip until the viewer chooses', () => {
            expect(create().isCollapsed()).toBe(true);
        });

        it('keeps the expanded state the viewer saved', () => {
            localStorage.setItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY, 'expanded');

            expect(create().isCollapsed()).toBe(false);
        });
    });

    it('restores the collapsed state another panel saved', () => {
        localStorage.setItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY, 'collapsed');

        expect(create().isCollapsed()).toBe(true);
    });

    it('persists collapse changes for the next panel', () => {
        const panel = create();

        panel.setCollapsed(true);
        expect(panel.isCollapsed()).toBe(true);
        expect(localStorage.getItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY)).toBe(
            'collapsed'
        );

        panel.setCollapsed(false);
        expect(panel.isCollapsed()).toBe(false);
        expect(localStorage.getItem(LIVE_EPG_PANEL_STATE_STORAGE_KEY)).toBe(
            'expanded'
        );
    });

    it('shows the day the view selected', () => {
        const panel = create();

        panel.selectDate('2026-12-24');

        expect(panel.selectedDate()).toBe('2026-12-24');
    });
});
