import { OverlayModule } from '@angular/cdk/overlay';
import {
    ApplicationRef,
    Component,
    input,
    output,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { Subject, of } from 'rxjs';
import {
    LIVE_CATEGORIES_POPOVER,
    LIVE_COMPACT_VIEWPORT_QUERY,
    LiveLayoutSidebarStateService,
    liveSidebarStateStorageKey,
} from '@iptvnator/portal/shared/util';
import { WorkspaceShellContextDrawerService } from '@iptvnator/workspace/shell/util';
import { WorkspaceContextPanelComponent } from '../workspace-context-panel/workspace-context-panel.component';
import { WorkspaceShellRouteStateService } from '../workspace-shell/services/workspace-shell-route-state.service';
import { WorkspaceLiveCategoriesPopoverComponent } from './workspace-live-categories-popover.component';
import { WorkspaceLiveCategoriesPopoverService } from './workspace-live-categories-popover.service';

@Component({
    selector: 'app-workspace-context-panel',
    template: `<div data-test-id="stub-context-panel">{{ section() }}</div>
        <button data-test-id="stub-pick" (click)="categorySelected.emit()">
            pick
        </button>`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class StubWorkspaceContextPanelComponent {
    readonly context = input.required<unknown>();
    readonly section = input.required<string>();
    readonly presentation = input<'sidebar' | 'popover'>('sidebar');
    readonly categorySelected = output<void>();
}

describe('WorkspaceLiveCategoriesPopoverService', () => {
    let service: WorkspaceLiveCategoriesPopoverService;
    let sidebarState: LiveLayoutSidebarStateService;
    let origin: HTMLButtonElement;
    let routerEvents: Subject<unknown>;
    const drawer = { open: jest.fn(), close: jest.fn(), isOpen: () => false };
    let phoneViewport = false;
    let compactListeners: ((event: MediaQueryListEvent) => void)[] = [];

    function crossCompactBand(matches: boolean): void {
        for (const listener of compactListeners) {
            listener({ matches } as MediaQueryListEvent);
        }
        TestBed.inject(ApplicationRef).tick();
    }

    // Opens the popover and waits for its lazily loaded panel to attach.
    // Portal-attached views render on the next application tick; no fixture
    // drives change detection here.
    async function open(): Promise<void> {
        service.open(origin);
        await import('./workspace-live-categories-popover.component');
        await new Promise((resolve) => setTimeout(resolve));
        TestBed.inject(ApplicationRef).tick();
    }

    function pane(): HTMLElement | null {
        return document.querySelector(
            '.workspace-live-categories-popover-pane'
        );
    }

    beforeEach(async () => {
        localStorage.removeItem(liveSidebarStateStorageKey('portal'));
        routerEvents = new Subject();
        drawer.open.mockClear();
        phoneViewport = false;
        compactListeners = [];
        Object.defineProperty(window, 'matchMedia', {
            configurable: true,
            writable: true,
            value: (query: string) => ({
                matches: query.includes('640') && phoneViewport,
                media: query,
                addEventListener: (
                    _type: string,
                    listener: (event: MediaQueryListEvent) => void
                ) => {
                    if (query === LIVE_COMPACT_VIEWPORT_QUERY) {
                        compactListeners.push(listener);
                    }
                },
                removeEventListener: jest.fn(),
            }),
        });
        await TestBed.configureTestingModule({
            imports: [OverlayModule, NoopAnimationsModule],
            providers: [
                WorkspaceLiveCategoriesPopoverService,
                {
                    provide: LIVE_CATEGORIES_POPOVER,
                    useExisting: WorkspaceLiveCategoriesPopoverService,
                },
                {
                    provide: WorkspaceShellContextDrawerService,
                    useValue: drawer,
                },
                {
                    provide: Router,
                    useValue: { events: routerEvents.asObservable() },
                },
                {
                    provide: WorkspaceShellRouteStateService,
                    useValue: {
                        currentContext: signal({
                            provider: 'xtreams',
                            playlistId: 'pl-1',
                        }),
                        currentSection: signal('live'),
                    },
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
            ],
        })
            .overrideComponent(WorkspaceLiveCategoriesPopoverComponent, {
                remove: {
                    imports: [WorkspaceContextPanelComponent, TranslatePipe],
                },
                add: {
                    imports: [
                        StubWorkspaceContextPanelComponent,
                        MockPipe(TranslatePipe, (value: string) => value),
                    ],
                },
            })
            .compileComponents();

        service = TestBed.inject(WorkspaceLiveCategoriesPopoverService);
        sidebarState = TestBed.inject(LiveLayoutSidebarStateService);
        sidebarState.hideCategories('portal');
        origin = document.createElement('button');
        document.body.appendChild(origin);
    });

    afterEach(() => {
        service.close();
        origin.remove();
        sidebarState.setState('portal', 'expanded');
        localStorage.removeItem(liveSidebarStateStorageKey('portal'));
    });

    it('opens the categories panel in popover presentation under the origin', async () => {
        await open();

        const panel = pane()?.querySelector(
            '[data-test-id="stub-context-panel"]'
        );
        expect(panel).not.toBeNull();
        expect(panel?.textContent).toContain('live');
        expect(origin.getAttribute('aria-expanded')).toBe('true');
    });

    it('toggles closed when opened again from the same origin', async () => {
        await open();
        await open();

        expect(pane()).toBeNull();
        expect(origin.getAttribute('aria-expanded')).toBe('false');
    });

    it('drops an open that is still loading when its trigger is pressed again', async () => {
        service.open(origin);
        expect(origin.getAttribute('aria-expanded')).toBe('true');
        service.open(origin);
        await import('./workspace-live-categories-popover.component');
        await new Promise((resolve) => setTimeout(resolve));
        TestBed.inject(ApplicationRef).tick();

        expect(pane()).toBeNull();
        expect(origin.getAttribute('aria-expanded')).toBe('false');
    });

    it.each([
        [
            'Escape',
            () =>
                document.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'Escape',
                        bubbles: true,
                    })
                ),
        ],
        [
            'a press outside',
            () =>
                document.body.dispatchEvent(
                    new Event('pointerdown', { bubbles: true })
                ),
        ],
    ])('drops an open that is still loading on %s', async (_name, dismiss) => {
        service.open(origin);
        dismiss();
        expect(origin.getAttribute('aria-expanded')).toBe('false');
        await import('./workspace-live-categories-popover.component');
        await new Promise((resolve) => setTimeout(resolve));
        TestBed.inject(ApplicationRef).tick();

        expect(pane()).toBeNull();
    });

    it('keeps a loading open when the press lands on its own trigger', async () => {
        service.open(origin);
        origin.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        await import('./workspace-live-categories-popover.component');
        await new Promise((resolve) => setTimeout(resolve));
        TestBed.inject(ApplicationRef).tick();

        expect(pane()).not.toBeNull();
        expect(origin.getAttribute('aria-expanded')).toBe('true');
    });

    it('does not attach to a trigger that left the page while loading', async () => {
        service.open(origin);
        origin.remove();
        await import('./workspace-live-categories-popover.component');
        await new Promise((resolve) => setTimeout(resolve));
        TestBed.inject(ApplicationRef).tick();

        expect(pane()).toBeNull();
        expect(origin.getAttribute('aria-expanded')).toBe('false');
    });

    it('restores the rail from the footer and closes', async () => {
        await open();

        (
            pane()?.querySelector(
                '[data-test-id="live-categories-popover-show-panel"]'
            ) as HTMLButtonElement
        ).click();

        expect(sidebarState.stateOf('portal')()).toBe('expanded');
        expect(pane()).toBeNull();
        expect(drawer.open).not.toHaveBeenCalled();
    });

    it('opens the phone context drawer as well, since the rail is that drawer there', async () => {
        phoneViewport = true;
        await open();

        service.showCategoriesPanel();

        expect(sidebarState.stateOf('portal')()).toBe('expanded');
        expect(pane()).toBeNull();
        expect(drawer.open).toHaveBeenCalledTimes(1);
    });

    it('closes after a category selection', async () => {
        await open();

        (
            pane()?.querySelector(
                '[data-test-id="stub-pick"]'
            ) as HTMLButtonElement
        ).click();

        expect(pane()).toBeNull();
        expect(sidebarState.stateOf('portal')()).toBe('categories-hidden');
    });

    it('closes on backdrop click and leaves the rail folded', async () => {
        await open();

        const backdrop = document.querySelector(
            '.cdk-overlay-backdrop'
        ) as HTMLElement;
        expect(backdrop).not.toBeNull();
        backdrop.click();

        expect(pane()).toBeNull();
        expect(sidebarState.stateOf('portal')()).toBe('categories-hidden');
    });

    it('is a labelled modal dialog that traps and takes focus on open', async () => {
        // JSDOM lays nothing out, so the CDK interactivity checker sees every
        // element as invisible and never focuses one; give them geometry.
        const geometry = jest
            .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
            .mockReturnValue(10);
        try {
            await open();
            // CdkTrapFocus captures focus once the zone settles.
            await new Promise((resolve) => setTimeout(resolve));

            const host = pane()?.querySelector(
                'app-workspace-live-categories-popover'
            );
            expect(host?.getAttribute('role')).toBe('dialog');
            expect(host?.getAttribute('aria-modal')).toBe('true');
            expect(host?.getAttribute('aria-label')).toBe(
                'LAYOUT.CHOOSE_CATEGORY'
            );
            expect(
                pane()?.querySelectorAll('.cdk-focus-trap-anchor').length
            ).toBe(2);
            expect(host?.contains(document.activeElement)).toBe(true);

            service.close();

            expect(document.activeElement).toBe(origin);
        } finally {
            geometry.mockRestore();
        }
    });

    it('closes when a navigation starts, so it cannot float over the next route', async () => {
        await open();

        routerEvents.next(new NavigationEnd(1, '/a', '/a'));
        expect(pane()).not.toBeNull();

        routerEvents.next(new NavigationStart(2, '/b'));

        expect(pane()).toBeNull();
    });

    it('closes on any live-panel level change, e.g. Cmd/Ctrl+B reaching the layout through the dialog', async () => {
        await open();

        sidebarState.collapse('portal');
        TestBed.inject(ApplicationRef).tick();

        expect(pane()).toBeNull();
    });

    it('closes when widening past the compact band unfolds the rail without a level change (UI-67)', async () => {
        sidebarState.setState('portal', 'expanded');
        crossCompactBand(true);
        expect(sidebarState.areCategoriesHiddenFor('portal')()).toBe(true);
        await open();
        expect(pane()).not.toBeNull();

        crossCompactBand(false);

        expect(sidebarState.stateOf('portal')()).toBe('expanded');
        expect(pane()).toBeNull();
    });

    it('does not hand focus back to a trigger inside a folded, inert rail', async () => {
        const rail = document.createElement('div');
        rail.appendChild(origin);
        document.body.appendChild(rail);
        await open();

        rail.setAttribute('inert', '');
        service.close();

        expect(document.activeElement).not.toBe(origin);
        rail.remove();
    });

    it('closes on Escape', async () => {
        await open();

        document.body.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );

        expect(pane()).toBeNull();
    });

    it('closes on Escape from inside the panel, even when the overlay stream is taken', async () => {
        await open();
        const panel = document.querySelector(
            'app-workspace-live-categories-popover'
        ) as HTMLElement;
        // A tooltip overlay stacked above takes the overlay keydown stream;
        // the panel's own listener still closes it.
        const escape = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: false,
            cancelable: true,
        });
        panel.dispatchEvent(escape);

        expect(escape.defaultPrevented).toBe(true);
        expect(pane()).toBeNull();
    });

    it('ignores other keys and an Escape already handled inside the panel', async () => {
        await open();
        const panel = document.querySelector(
            'app-workspace-live-categories-popover'
        ) as HTMLElement;
        panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        const handled = new KeyboardEvent('keydown', {
            key: 'Escape',
            cancelable: true,
        });
        handled.preventDefault();
        panel.dispatchEvent(handled);

        expect(pane()).not.toBeNull();
    });
});
