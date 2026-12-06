import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { CategoryLockMenuComponent } from '@iptvnator/ui/components';
import { WorkspaceShellContextDrawerService } from '@iptvnator/workspace/shell/util';
import { WorkspaceShellSearchSyncService } from '../workspace-shell/services/workspace-shell-search-sync.service';
import { StalkerCategoryQuickHide } from './stalker-category-quick-hide';
import { WorkspaceCategoryHideActionService } from './workspace-category-hide-action.service';
import { WorkspaceContextPanelComponent } from './workspace-context-panel.component';

describe('WorkspaceContextPanelComponent category context menu', () => {
    let fixture: ComponentFixture<WorkspaceContextPanelComponent>;
    const xtreamStore = {
        getCategoriesBySelectedType: signal([{ id: 1, name: 'News' }]),
        getCategoryItemCounts: signal(new Map<number, number>()),
        selectedCategoryId: signal<number | null>(null),
        selectedTypeContentState: signal('ready'),
        selectedTypeContentReady: signal(true),
        selectedTypeCountsReady: signal(true),
        isImporting: signal(false),
        currentImportPhase: signal<string | null>(null),
        isLoadingCategories: signal(false),
        isContentBlocked: signal(false),
    };
    const stalkerStore = {
        currentPlaylist: signal(undefined),
        selectedContentType: signal('itv'),
        getCategoryResource: signal([]),
        selectedCategoryId: signal<string | null>(null),
        isCategoryResourceLoading: signal(false),
        isCategoryResourceFailed: signal(false),
        itvFullListActive: signal(false),
        itvFullListLoading: signal(false),
        itvCategoryItemCounts: signal(new Map<number, number>()),
    };

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [WorkspaceContextPanelComponent, NoopAnimationsModule],
            providers: [
                { provide: StalkerCategoryQuickHide, useValue: {} },
                {
                    provide: WorkspaceShellSearchSyncService,
                    useValue: { searchQuery: signal('') },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: of(null),
                        onTranslationChange: of(null),
                        onDefaultLangChange: of(null),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
                { provide: XtreamStore, useValue: xtreamStore },
                { provide: StalkerStore, useValue: stalkerStore },
                { provide: Router, useValue: { navigate: jest.fn() } },
                { provide: MatDialog, useValue: { open: jest.fn() } },
                {
                    // Root-provided in production; stubbed because the spec's
                    // Router mock has no `events` stream for the real service.
                    provide: WorkspaceShellContextDrawerService,
                    useValue: { close: jest.fn(), isOpen: signal(false) },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(WorkspaceContextPanelComponent);
        fixture.componentRef.setInput('context', {
            provider: 'xtreams',
            playlistId: 'playlist-1',
        });
    });

    const row = { category_id: 7, category_name: 'Example News' };

    function rightClick(): { event: MouseEvent; open: jest.SpyInstance } {
        fixture.componentRef.setInput('section', 'live');
        fixture.detectChanges();
        const menu = fixture.debugElement.query(
            By.directive(CategoryLockMenuComponent)
        ).componentInstance as CategoryLockMenuComponent;
        const open = jest.spyOn(menu, 'open');
        const event = new MouseEvent('contextmenu', { cancelable: true });
        fixture.componentInstance.onCategoryContextMenu('xtreams', {
            item: row,
            event,
        });
        return { event, open };
    }

    it('offers Hide with the lock off once a provider can hide', () => {
        const service = TestBed.inject(WorkspaceCategoryHideActionService);
        jest.spyOn(service, 'canHide').mockReturnValue(true);
        const hide = jest.spyOn(service, 'hide').mockResolvedValue(true);
        const { event, open } = rightClick();

        // Lock off, so the menu opened for Hide alone.
        expect(open).toHaveReturnedWith(true);
        expect(event.defaultPrevented).toBe(true);
        fixture.componentInstance.onCategoryHide();
        expect(hide.mock.calls[0][0].item).toBe(row);
    });
});
