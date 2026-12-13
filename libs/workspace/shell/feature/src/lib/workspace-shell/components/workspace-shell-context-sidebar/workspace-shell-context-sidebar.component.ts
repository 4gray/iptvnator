import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    ElementRef,
    inject,
    input,
    viewChild,
} from '@angular/core';
import { NgComponentOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { filter, take } from 'rxjs';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { ResizableDirective } from '@iptvnator/ui/components';
import {
    focusIfFocusLost,
    LiveLayoutSidebarStateService,
    PortalRailSection,
    WorkspaceFavoriteFoldersPanel,
} from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    WorkspaceShellContextDrawerService,
    WorkspacePortalContext,
    WorkspaceShellContextPanel,
} from '@iptvnator/workspace/shell/util';
import { WorkspaceCollectionContextPanelComponent } from '../../../workspace-context-panel/workspace-collection-context-panel.component';
import { WorkspaceFavoriteFoldersPanelComponent } from '../../../workspace-context-panel/workspace-favorite-folders-panel.component';
import { WorkspaceSettingsContextPanelComponent } from '../../../workspace-context-panel/workspace-settings-context-panel.component';
import { WorkspaceSourcesFiltersPanelComponent } from '../../../workspace-sources-filters-panel/workspace-sources-filters-panel.component';
import {
    WorkspaceContextPanelLike,
    WorkspaceContextPanelLoader,
} from './workspace-context-panel-loader.service';

const LIVE_SECTIONS: ReadonlySet<PortalRailSection> = new Set([
    'live',
    'itv',
    'radio',
]);

@Component({
    selector: 'app-workspace-shell-context-sidebar',
    imports: [
        MatIcon,
        ResizableDirective,
        TranslatePipe,
        NgComponentOutlet,
        WorkspaceCollectionContextPanelComponent,
        WorkspaceFavoriteFoldersPanelComponent,
        WorkspaceSettingsContextPanelComponent,
        WorkspaceSourcesFiltersPanelComponent,
    ],
    templateUrl: './workspace-shell-context-sidebar.component.html',
    styleUrl: './workspace-shell-context-sidebar.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceShellContextSidebarComponent {
    private readonly liveSidebarStateService = inject(
        LiveLayoutSidebarStateService
    );
    private readonly xtreamStore = inject(XtreamStore);
    // Root-provided; optional keeps standalone unit tests light. Only relevant
    // when the sidebar renders as the phone drawer — the close button that
    // calls this is CSS-hidden above the phone breakpoint.
    private readonly contextDrawer = inject(
        WorkspaceShellContextDrawerService,
        {
            optional: true,
        }
    );
    readonly favoriteFolders = inject(WorkspaceFavoriteFoldersPanel).state;
    private readonly contextPanelLoader = inject(WorkspaceContextPanelLoader);
    readonly contextPanelComponent = this.contextPanelLoader.component;

    readonly variant = input.required<WorkspaceShellContextPanel>();
    readonly context = input<WorkspacePortalContext | null>(null);
    readonly section = input<PortalRailSection | null>(null);
    readonly hasPlaylists = input(true);

    readonly isLiveCategoryRoute = computed(() => {
        const section = this.section();
        return (
            this.variant() === 'category' &&
            section !== null &&
            LIVE_SECTIONS.has(section)
        );
    });
    /**
     * The Xtream content gate replaces the live layout with an error view
     * while content cannot load, so no control to unfold the rail exists.
     */
    readonly isLiveContentBlocked = computed(
        () =>
            this.context()?.provider === 'xtreams' &&
            this.xtreamStore.isContentBlocked()
    );
    // The categories rail is the outermost panel, so it folds on the first
    // collapse level already (`categories-hidden`). The live layouts render
    // the way back (channels header or all-items header) in every state
    // except a blocked Xtream portal, which keeps the rail visible.
    readonly isContextPanelCollapsed = computed(() =>
        this.variant() === 'favorite-folders'
            ? this.liveSidebarStateService.isCollapsedFor('favorite-folders')()
            : this.isLiveCategoryRoute() &&
              !this.isLiveContentBlocked() &&
              this.liveSidebarStateService.areCategoriesHiddenFor('portal')()
    );
    /**
     * A folded rail is only 0px wide; its search, sort and category buttons
     * would still take Tab stops and screen-reader focus. `inert` removes
     * them from both. Not while the panel renders as the open phone drawer,
     * whose stylesheet ignores the folded state.
     */
    readonly isContextPanelInert = computed(
        () => this.isContextPanelCollapsed() && !this.contextDrawer?.isOpen()
    );

    private readonly contextPanelOutlet = viewChild(NgComponentOutlet);
    private readonly routePanel = viewChild('routePanel', {
        read: ElementRef<HTMLElement>,
    });

    constructor() {
        // The route context panel loads on demand (see the loader). Starting
        // with the first navigation after startup keeps it off the first
        // screen and usually has it here before the portal route renders;
        // a route that opens with the panel (a deep link) loads it directly.
        inject(Router)
            .events.pipe(
                filter(
                    (event) => event instanceof NavigationStart && event.id > 1
                ),
                take(1),
                takeUntilDestroyed()
            )
            .subscribe(() => void this.contextPanelLoader.load());
        effect(() => {
            if (this.variant() === 'category') {
                void this.contextPanelLoader.load();
            }
        });

        // Unfolding the rail removes the control the user activated (the
        // layout's show-categories button or the floating restore handle),
        // so focus drops to <body>; the rail picks it up once rendered. This
        // watches the rail's ACTUAL fold state rather than the raw level:
        // on the live root the rail stays visible at `categories-hidden`,
        // and only `collapsed` ↔ visible is a real transition there. The
        // panel names its control; with none rendered (categories loading,
        // a failed load) the `tabindex="-1"` aside itself takes focus, so a
        // keyboard user always lands inside the rail.
        // Seeded on the first run: the required inputs are not readable in
        // the constructor yet.
        let wasCollapsed: boolean | null = null;
        effect(() => {
            const collapsed = this.isContextPanelCollapsed();
            const unfolded = wasCollapsed === true && !collapsed;
            wasCollapsed = collapsed;
            if (unfolded && this.variant() === 'category') {
                queueMicrotask(() =>
                    focusIfFocusLost(
                        (
                            this.contextPanelOutlet()?.componentInstance as
                                WorkspaceContextPanelLike | undefined
                        )?.focusTarget() ?? this.routePanel()?.nativeElement
                    )
                );
            }
        });
    }

    closeDrawer(): void {
        this.contextDrawer?.close();
    }
}
