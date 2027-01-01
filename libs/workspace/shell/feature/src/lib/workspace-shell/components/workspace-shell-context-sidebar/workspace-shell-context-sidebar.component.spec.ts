import {
    Component,
    Directive,
    input,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NgComponentOutlet } from '@angular/common';
import { By } from '@angular/platform-browser';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import {
    LiveLayoutSidebarStateService,
    WorkspaceFavoriteFoldersPanel,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { WorkspaceShellContextSidebarComponent } from './workspace-shell-context-sidebar.component';
import { WorkspaceContextPanelLoader } from './workspace-context-panel-loader.service';
import { loadProvidedPortalStores } from '../../services/portal-stores/portal-stores.testing';
import { WorkspaceShellContextDrawerService } from '@iptvnator/workspace/shell/util';
import { WorkspaceFavoriteFoldersPanelComponent } from '../../../workspace-context-panel/workspace-favorite-folders-panel.component';

@Directive({
    selector: '[appResizable]',
    standalone: true,
})
class MockResizableDirective {
    readonly minWidth = input<number | null>(null);
    readonly maxWidth = input<number | null>(null);
    readonly defaultWidth = input<number | null>(null);
    readonly storageKey = input<string | null>(null);
}

@Component({
    selector: 'app-workspace-context-panel',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceContextPanelComponent {
    readonly context = input.required<unknown>();
    readonly section = input.required<string>();
    readonly focusTarget = jest.fn<HTMLElement | null, []>(() => null);
}

@Component({
    selector: 'app-workspace-collection-context-panel',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceCollectionContextPanelComponent {}

@Component({
    selector: 'app-workspace-settings-context-panel',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceSettingsContextPanelComponent {}

@Component({
    selector: 'app-workspace-sources-filters-panel',
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class MockWorkspaceSourcesFiltersPanelComponent {}

describe('WorkspaceShellContextSidebarComponent', () => {
    let fixture: ComponentFixture<WorkspaceShellContextSidebarComponent>;
    let liveSidebarService: LiveLayoutSidebarStateService;
    const drawerOpen = signal(false);
    const xtreamBlocked = signal(false);

    /** The panels inside the sidebar are deferred; let them render. */
    async function panelLoaded(): Promise<void> {
        await fixture.whenStable();
        fixture.detectChanges();
    }

    beforeEach(async () => {
        localStorage.removeItem('live-sidebar-state:portal');
        drawerOpen.set(false);
        xtreamBlocked.set(false);

        await TestBed.configureTestingModule({
            imports: [WorkspaceShellContextSidebarComponent],
            providers: [
                {
                    provide: WorkspaceContextPanelLoader,
                    useValue: {
                        component: signal(MockWorkspaceContextPanelComponent),
                        load: jest.fn(() => Promise.resolve()),
                    },
                },
                {
                    provide: WorkspaceShellContextDrawerService,
                    useValue: { close: jest.fn(), isOpen: drawerOpen },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        isContentBlocked: xtreamBlocked,
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: NEVER,
                        onTranslationChange: NEVER,
                        onDefaultLangChange: NEVER,
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        })
            .overrideComponent(WorkspaceShellContextSidebarComponent, {
                set: {
                    imports: [
                        NgComponentOutlet,
                        MatIcon,
                        MockResizableDirective,
                        MockWorkspaceCollectionContextPanelComponent,
                        WorkspaceFavoriteFoldersPanelComponent,
                        MockWorkspaceSettingsContextPanelComponent,
                        MockWorkspaceSourcesFiltersPanelComponent,
                        TranslatePipe,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(
            WorkspaceShellContextSidebarComponent
        );
        liveSidebarService = TestBed.inject(LiveLayoutSidebarStateService);
        liveSidebarService.setState('portal', 'expanded');
        await loadProvidedPortalStores({ xtream: true });
    });

    it('closes the phone drawer from its always-available close button', () => {
        fixture.componentRef.setInput('variant', 'settings');
        fixture.detectChanges();

        const button: HTMLButtonElement = fixture.nativeElement.querySelector(
            '[data-test-id="context-drawer-close"]'
        );
        expect(button).not.toBeNull();
        expect(button.getAttribute('aria-label')).toBe('CLOSE');

        button.click();

        const drawer = TestBed.inject(
            WorkspaceShellContextDrawerService
        ) as unknown as { close: jest.Mock };
        expect(drawer.close).toHaveBeenCalledTimes(1);
    });

    it.each(['settings', 'category', 'collection', 'sources'] as const)(
        'names the %s panel landmark',
        (variant) => {
            fixture.componentRef.setInput('variant', variant);
            fixture.componentRef.setInput('panelLabel', 'Panel name');
            fixture.componentRef.setInput('context', {
                provider: 'xtreams',
                playlistId: 'pl-1',
            });
            fixture.componentRef.setInput('section', 'vod');
            fixture.detectChanges();

            const panels: HTMLElement[] = [
                ...fixture.nativeElement.querySelectorAll('aside'),
            ];
            expect(
                panels.map((panel) => panel.getAttribute('aria-label'))
            ).toEqual(['Panel name']);
        }
    );

    it('renders the settings panel for the settings variant', async () => {
        fixture.componentRef.setInput('variant', 'settings');
        fixture.detectChanges();
        await panelLoaded();

        expect(
            fixture.nativeElement.querySelector(
                'app-workspace-settings-context-panel'
            )
        ).not.toBeNull();
    });

    it('renders the route context panel for category routes', async () => {
        fixture.componentRef.setInput('variant', 'category');
        fixture.componentRef.setInput('context', {
            provider: 'xtreams',
            playlistId: 'pl-1',
        });
        fixture.componentRef.setInput('section', 'vod');
        fixture.detectChanges();
        await panelLoaded();

        expect(
            fixture.nativeElement.querySelector('app-workspace-context-panel')
        ).not.toBeNull();
    });

    it('renders the shared collection panel for collection routes', async () => {
        fixture.componentRef.setInput('variant', 'collection');
        fixture.detectChanges();
        await panelLoaded();

        expect(
            fixture.nativeElement.querySelector(
                'app-workspace-collection-context-panel'
            )
        ).not.toBeNull();
    });

    it('renders folder counts and valid drag targets and closes the drawer on selection', async () => {
        const onSelect = jest.fn();
        const onCreate = jest.fn();
        TestBed.inject(WorkspaceFavoriteFoldersPanel).set({
            entries: [
                { id: 'all', name: 'All channels', count: 3 },
                { id: 'unfiled', name: 'Without folder', count: 3 },
                { id: 'folder-1', name: 'Example folder', count: 0 },
            ],
            selectedId: 'all',
            dragOriginId: 'unfiled',
            dragTargetId: 'folder-1',
            onSelect,
            onCreate,
            onCollapse: jest.fn(),
            onRename: jest.fn(),
            onRemove: jest.fn(),
        });
        fixture.componentRef.setInput('variant', 'favorite-folders');
        fixture.detectChanges();
        await panelLoaded();

        const article = fixture.nativeElement as HTMLElement;
        const selected = article.querySelector('[aria-pressed="true"]');
        const origin = article.querySelector(
            '[data-favorite-folder-target="unfiled"]'
        );
        const target = article.querySelector<HTMLButtonElement>(
            '[data-favorite-folder-target="folder-1"]'
        );

        expect(selected?.textContent).toContain('All channels');
        expect(selected?.hasAttribute('data-favorite-folder-target')).toBe(
            false
        );
        expect(origin?.classList.contains('folder-row--drop-ready')).toBe(
            false
        );
        expect(target?.textContent).toContain('0');
        expect(target?.classList.contains('folder-row--drag-over')).toBe(true);

        target?.click();
        expect(onSelect).toHaveBeenCalledWith('folder-1');
        expect(
            TestBed.inject(WorkspaceShellContextDrawerService).close
        ).toHaveBeenCalled();

        article
            .querySelector<HTMLButtonElement>('[data-favorite-folder-create]')
            ?.click();
        expect(onCreate).toHaveBeenCalledTimes(1);
    });

    it('opens the keyboard folder menu only for a named folder and targets its actions by id', async () => {
        const onRename = jest.fn();
        const onRemove = jest.fn();
        const panel = TestBed.inject(WorkspaceFavoriteFoldersPanel);
        panel.set({
            entries: [
                { id: 'all', name: 'All channels', count: 1 },
                { id: 'unfiled', name: 'Without folder', count: 0 },
                { id: 'weather', name: 'Weather', count: 1 },
            ],
            selectedId: 'all',
            onSelect: jest.fn(),
            onCreate: jest.fn(),
            onCollapse: jest.fn(),
            onRename,
            onRemove,
        });
        fixture.componentRef.setInput('variant', 'favorite-folders');
        fixture.detectChanges();
        await panelLoaded();

        const article = fixture.nativeElement as HTMLElement;
        const named = article.querySelector<HTMLButtonElement>(
            '[data-favorite-folder-row="weather"]'
        )!;
        const unfiled = article.querySelector<HTMLButtonElement>(
            '[data-favorite-folder-row="unfiled"]'
        )!;
        function openMenu(row: HTMLButtonElement) {
            return row.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'F10',
                    shiftKey: true,
                    bubbles: true,
                    cancelable: true,
                })
            );
        }
        openMenu(unfiled);
        expect(document.querySelector('[role="menu"]')).toBeNull();
        expect(openMenu(named)).toBe(false);
        fixture.detectChanges();
        await fixture.whenStable();

        const menuItems = Array.from(
            document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
        );
        expect(menuItems).toHaveLength(2);
        const rename = menuItems.find((item) =>
            item.textContent?.includes('RENAME_TITLE')
        );
        expect(rename).toBeDefined();
        rename?.click();
        expect(onRename).toHaveBeenCalledWith('weather');
        expect(onRemove).not.toHaveBeenCalled();

        panel.clear();
        fixture.detectChanges();
        expect(article.querySelector('[data-favorite-folder-row]')).toBeNull();
    });

    describe('live sidebar collapse', () => {
        function setupLiveCategory(section: 'live' | 'itv' | 'vod'): void {
            fixture.componentRef.setInput('variant', 'category');
            fixture.componentRef.setInput('context', {
                provider: 'xtreams',
                playlistId: 'pl-1',
            });
            fixture.componentRef.setInput('section', section);
            fixture.detectChanges();
        }

        it('collapses the categories rail when the shared service is collapsed on a live route', () => {
            setupLiveCategory('live');

            liveSidebarService.setState('portal', 'collapsed');
            fixture.detectChanges();

            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                true
            );
        });

        it('folds the categories rail on the first level already (categories-hidden)', () => {
            setupLiveCategory('live');

            liveSidebarService.setState('portal', 'categories-hidden');
            fixture.detectChanges();

            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                true
            );
        });

        it('folds the rail on the live root (no selected category) at categories-hidden too, since the all-items view carries the way back', () => {
            setupLiveCategory('live');

            liveSidebarService.setState('portal', 'categories-hidden');
            fixture.detectChanges();

            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                true
            );

            liveSidebarService.setState('portal', 'expanded');
            fixture.detectChanges();
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                false
            );
        });

        it('keeps the rail visible while the Xtream content gate blocks the live layout, which would carry the way back', () => {
            setupLiveCategory('live');
            liveSidebarService.setState('portal', 'categories-hidden');
            xtreamBlocked.set(true);
            fixture.detectChanges();

            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                false
            );

            xtreamBlocked.set(false);
            fixture.detectChanges();
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                true
            );
        });

        it('takes the folded rail out of the focus order with inert, except inside the open phone drawer', () => {
            setupLiveCategory('live');
            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );

            liveSidebarService.setState('portal', 'categories-hidden');
            fixture.detectChanges();
            expect(aside.hasAttribute('inert')).toBe(true);

            drawerOpen.set(true);
            fixture.detectChanges();
            expect(aside.hasAttribute('inert')).toBe(false);

            drawerOpen.set(false);
            liveSidebarService.setState('portal', 'expanded');
            fixture.detectChanges();
            expect(aside.hasAttribute('inert')).toBe(false);
        });

        it('freezes only the category list while a refresh replaces it', () => {
            setupLiveCategory('live');
            const host: HTMLElement = fixture.nativeElement;
            const aside = host.querySelector('aside.context-panel--route');

            fixture.componentRef.setInput('frozen', true);
            drawerOpen.set(true);
            fixture.detectChanges();

            expect(aside?.hasAttribute('inert')).toBe(true);
            expect(aside?.classList).toContain('context-panel--frozen');
            // The phone drawer must stay dismissible.
            expect(
                host.querySelector('.context-drawer-close')?.closest('[inert]')
            ).toBeNull();

            fixture.componentRef.setInput('frozen', false);
            fixture.detectChanges();
            expect(aside?.hasAttribute('inert')).toBe(false);
        });

        it('hands focus to the panel whenever the rail actually unfolds, including from player-only on the live root', async () => {
            liveSidebarService.setState('portal', 'expanded');
            setupLiveCategory('live');
            await panelLoaded();
            const panel = fixture.debugElement.query(
                By.directive(MockWorkspaceContextPanelComponent)
            ).componentInstance as MockWorkspaceContextPanelComponent;

            (document.activeElement as HTMLElement | null)?.blur();

            liveSidebarService.collapse('portal');
            fixture.detectChanges();
            liveSidebarService.expand('portal');
            fixture.detectChanges();
            await new Promise<void>((resolve) =>
                queueMicrotask(() => resolve())
            );

            // The panel offered no control (categories not loaded), so the
            // rail itself takes focus.
            expect(panel.focusTarget).toHaveBeenCalledTimes(1);
            expect(document.activeElement).toBe(
                fixture.nativeElement.querySelector(
                    'aside.context-panel--route'
                )
            );

            const control = document.createElement('button');
            fixture.nativeElement.appendChild(control);
            panel.focusTarget.mockReturnValue(control);
            (document.activeElement as HTMLElement | null)?.blur();
            liveSidebarService.setState('portal', 'categories-hidden');
            fixture.detectChanges();
            liveSidebarService.showCategories('portal');
            fixture.detectChanges();
            await new Promise<void>((resolve) =>
                queueMicrotask(() => resolve())
            );

            expect(document.activeElement).toBe(control);
        });

        it('also collapses on the Stalker itv section', () => {
            setupLiveCategory('itv');

            liveSidebarService.setState('portal', 'collapsed');
            fixture.detectChanges();

            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                true
            );
        });

        it('does not collapse the categories rail on non-live sections', () => {
            setupLiveCategory('vod');

            liveSidebarService.setState('portal', 'collapsed');
            fixture.detectChanges();

            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                false
            );
        });

        it('keeps the categories rail expanded when the service is expanded', () => {
            setupLiveCategory('live');

            const aside = fixture.nativeElement.querySelector(
                'aside.context-panel--route'
            );
            expect(aside.classList.contains('context-panel--collapsed')).toBe(
                false
            );
        });
    });
});
