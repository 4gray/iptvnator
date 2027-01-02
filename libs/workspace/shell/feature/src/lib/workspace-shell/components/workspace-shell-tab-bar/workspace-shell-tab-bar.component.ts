import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    inject,
    input,
    output,
    signal,
    type Signal,
    type TemplateRef,
    viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatIcon } from '@angular/material/icon';
import {
    MatBottomSheet,
    type MatBottomSheetRef,
} from '@angular/material/bottom-sheet';
import {
    IsActiveMatchOptions,
    NavigationEnd,
    Router,
    RouterLink,
} from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { filter } from 'rxjs';
import {
    PortalRailLink,
    PortalRailSection,
} from '@iptvnator/portal/shared/util';
import {
    PROFILE_SWITCHER,
    ServerStorageStatusService,
} from '@iptvnator/services';
import {
    PHONE_VIEWPORT_QUERY,
    viewportMediaQuery,
} from '@iptvnator/ui/breakpoints';
import { railShortLabelKey } from '../workspace-shell-rail-links/rail-labels';

/** Tabs beside More: a thumb reaches five without the bar scrolling. */
const TAB_BAR_SLOTS = 4;

/** Sections that give way first when a source has more than fit. */
const OVERFLOW_FIRST: ReadonlySet<string> = new Set(['radio']);

/** The header's search field already opens it, so it needs no tab. */
const GLOBAL_SEARCH_PATH = '/workspace/search';

/**
 * True on a touch phone, the only place the tab bar is shown. The shell
 * renders the bar from this, so other windows carry no hidden copy of
 * the rail's links. Call in an injection context.
 */
export function touchPhoneViewport(): Signal<boolean> {
    const query = viewportMediaQuery(
        `${PHONE_VIEWPORT_QUERY} and (pointer: coarse)`
    );
    const matches = signal(query?.matches ?? false);
    if (query) {
        const onChange = () => matches.set(query.matches);
        query.addEventListener('change', onChange);
        inject(DestroyRef).onDestroy(() =>
            query.removeEventListener('change', onChange)
        );
    }
    return matches.asReadonly();
}

export interface TabBarSplit {
    readonly tabs: readonly PortalRailLink[];
    readonly more: readonly PortalRailLink[];
}

/**
 * The phone's bottom navigation: Home, then the open source's sections, or
 * the workspace collections when no source is open. Everything else, the
 * rail's secondary links included, goes to More, so nothing the rail
 * offered is lost.
 */
export function splitTabBarLinks(
    workspaceLinks: readonly PortalRailLink[],
    primaryContextLinks: readonly PortalRailLink[],
    secondaryContextLinks: readonly PortalRailLink[]
): TabBarSplit {
    const isHome = (link: PortalRailLink) =>
        link.path.join('/') === '/workspace/dashboard';
    const home = workspaceLinks.filter(isHome);
    const isSearch = (link: PortalRailLink) =>
        link.path.join('/') === GLOBAL_SEARCH_PATH;
    const rest = [
        ...workspaceLinks.filter((link) => !isHome(link) && !isSearch(link)),
        ...workspaceLinks.filter(isSearch),
    ];
    const sections = [
        ...primaryContextLinks.filter(
            (l) => !OVERFLOW_FIRST.has(l.section ?? '')
        ),
        ...primaryContextLinks.filter((l) =>
            OVERFLOW_FIRST.has(l.section ?? '')
        ),
    ];
    const candidates = sections.length ? sections : rest;
    const room = TAB_BAR_SLOTS - home.length;
    const tabs = [...home, ...candidates.slice(0, room)];
    const more = [
        ...candidates.slice(room),
        ...secondaryContextLinks,
        ...(sections.length ? rest : []),
    ];
    return { tabs, more };
}

@Component({
    selector: 'app-workspace-shell-tab-bar',
    imports: [MatIcon, RouterLink, TranslatePipe],
    templateUrl: './workspace-shell-tab-bar.component.html',
    styleUrl: './workspace-shell-tab-bar.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceShellTabBarComponent {
    private readonly router = inject(Router);
    private readonly bottomSheet = inject(MatBottomSheet);
    private readonly translate = inject(TranslateService);
    private readonly moreSheet =
        viewChild.required<TemplateRef<unknown>>('moreSheet');
    private moreRef: MatBottomSheetRef | null = null;

    /** Whether the More sheet is open, for the tab's expanded state. */
    readonly moreOpen = signal(false);

    readonly workspaceLinks = input<PortalRailLink[]>([]);
    readonly primaryContextLinks = input<PortalRailLink[]>([]);
    readonly secondaryContextLinks = input<PortalRailLink[]>([]);
    readonly selectedSection = input<
        PortalRailSection | string | null | undefined
    >(null);
    readonly isSettingsRoute = input(false);
    readonly addSourceRequested = output<void>();

    readonly serverState = inject(ServerStorageStatusService).state;
    readonly switcher = inject(PROFILE_SWITCHER);

    /** Re-evaluates active states on every navigation. */
    private readonly navigation = toSignal(
        this.router.events.pipe(filter((e) => e instanceof NavigationEnd)),
        { initialValue: null }
    );

    readonly split = computed(() =>
        splitTabBarLinks(
            this.workspaceLinks(),
            this.primaryContextLinks(),
            this.secondaryContextLinks()
        )
    );

    readonly moreActive = computed(() => {
        this.navigation();
        this.selectedSection();
        return (
            this.isSettingsRoute() ||
            this.split().more.some((link) => this.isActive(link))
        );
    });

    /** Profile, server and settings live under More on a phone. */
    readonly serverLabelKey = computed(() =>
        this.serverNeedsAttention()
            ? this.serverState() === 'offline'
                ? 'SERVER_STORAGE.STATUS_OFFLINE'
                : 'SERVER_STORAGE.STATUS_UNAUTHORIZED'
            : 'SERVER_STORAGE.STATUS_ONLINE'
    );
    readonly serverNeedsAttention = computed(
        () =>
            this.serverState() === 'offline' ||
            this.serverState() === 'unauthorized'
    );

    openMore(): void {
        if (this.moreRef) return;
        const ref = this.bottomSheet.open(this.moreSheet(), {
            ariaLabel: this.translate.instant('WORKSPACE.SHELL.TAB_BAR_MORE'),
            panelClass: 'tab-bar-sheet-panel',
        });
        this.moreRef = ref;
        this.moreOpen.set(true);
        ref.afterDismissed().subscribe(() => {
            this.moreRef = null;
            this.moreOpen.set(false);
        });
    }

    closeMore(): void {
        this.moreRef?.dismiss();
    }

    isActive(link: PortalRailLink): boolean {
        this.navigation();
        const selectedSection = this.selectedSection();
        if (selectedSection && link.section) {
            return selectedSection === link.section;
        }
        const tree = this.router.createUrlTree(link.path.map(String));
        const options: IsActiveMatchOptions = {
            paths: link.exact ? 'exact' : 'subset',
            queryParams: 'ignored',
            fragment: 'ignored',
            matrixParams: 'ignored',
        };
        return this.router.isActive(tree, options);
    }

    /** A tab has room for one word: the rail's longer names get a short one. */
    shortLabelKey(link: PortalRailLink): string | null {
        return railShortLabelKey(link);
    }

    icon(link: PortalRailLink): string {
        return link.path.join('/').includes('/workspace/sources')
            ? 'playlist_play'
            : link.icon;
    }
}
