import {
    afterRenderEffect,
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    input,
    signal,
    viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatDivider } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { filter } from 'rxjs';
import {
    PortalRailLink,
    PortalRailSection,
} from '@iptvnator/portal/shared/util';
import {
    PROFILE_SWITCHER,
    type ServerConnectionState,
    ServerStorageStatusService,
} from '@iptvnator/services';
import {
    PHONE_VIEWPORT_QUERY,
    viewportMediaQuery,
} from '@iptvnator/ui/breakpoints';
import { isRailLinkActive } from '../workspace-shell-rail-links/rail-link-active';
import { touchRailLabels } from '../workspace-shell-rail-links/rail-labels';
import { WorkspaceShellRailLinksComponent } from '../workspace-shell-rail-links/workspace-shell-rail-links.component';
import { resolveRailOverflowCount, splitRailLinks } from './rail-overflow';

@Component({
    selector: 'app-workspace-shell-rail',
    imports: [
        MatDivider,
        MatIcon,
        MatMenu,
        MatMenuItem,
        MatMenuTrigger,
        MatTooltip,
        RouterLink,
        TranslatePipe,
        WorkspaceShellRailLinksComponent,
    ],
    templateUrl: './workspace-shell-rail.component.html',
    styleUrl: './workspace-shell-rail.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceShellRailComponent {
    readonly isMacOS = input(false);
    readonly workspaceLinks = input<PortalRailLink[]>([]);
    readonly primaryContextLinks = input<PortalRailLink[]>([]);
    readonly secondaryContextLinks = input<PortalRailLink[]>([]);
    readonly selectedSection = input<
        PortalRailSection | string | null | undefined
    >(null);
    readonly railProviderClass = input('rail-context-region');
    readonly isSettingsRoute = input(false);

    /** Self-hosted server storage: hidden while `inactive`. */
    readonly serverState = inject(ServerStorageStatusService).state;
    /** The household profile switcher; the app provides it, other hosts have none. */
    readonly switcher = inject(PROFILE_SWITCHER);
    readonly serverIcon = computed(() => SERVER_ICONS[this.serverState()]);
    readonly serverLabelKey = computed(
        () => SERVER_LABEL_KEYS[this.serverState()]
    );
    /** Touch tablets: names under the icons, in place of hover tooltips. */
    protected readonly labelled = touchRailLabels();
    private readonly phoneQuery = viewportMediaQuery(PHONE_VIEWPORT_QUERY);
    /**
     * On a phone the rail is a top bar, so the profile menu drops below it;
     * beside the desktop rail it opens to the side of the avatar.
     */
    protected readonly phoneViewport = signal(
        this.phoneQuery?.matches ?? false
    );

    private readonly router = inject(Router);
    /** Rechecks the menu's current link after every navigation. */
    private readonly navigated = toSignal(
        this.router.events.pipe(
            filter((event) => event instanceof NavigationEnd)
        )
    );
    private readonly rail = viewChild<ElementRef<HTMLElement>>('rail');
    private readonly footer = viewChild<ElementRef<HTMLElement>>('footer');
    /** Bumped when the window changes the rail's height. */
    private readonly railResized = signal(0);
    /** Focus was inside the rail when the last count change was made. */
    private focusWasInRail = false;
    /**
     * Divider and gaps of the source tools group, as last seen: they return
     * with its first link.
     */
    private toolsGroupChrome = 12;
    /** How many links the last measurement moved into the "More" menu. */
    private readonly overflowCount = signal(0);
    /**
     * Links that may move, in hide order: the Labs pages from the last
     * one, then the source's tools from the last one.
     */
    private readonly yieldingLinks = computed(() => [
        ...this.workspaceLinks()
            .filter((link) => link.yields)
            .reverse(),
        ...[...this.secondaryContextLinks()].reverse(),
    ]);
    private readonly movedLinks = computed(() => {
        const yielding = this.yieldingLinks();
        const count = Math.min(this.overflowCount(), yielding.length);
        return new Set(yielding.slice(0, count));
    });
    protected readonly shownWorkspaceLinks = computed(
        () => splitRailLinks(this.workspaceLinks(), this.movedLinks()).shown
    );
    protected readonly shownSecondaryContextLinks = computed(
        () =>
            splitRailLinks(this.secondaryContextLinks(), this.movedLinks())
                .shown
    );
    /** The menu's rows, in rail order. */
    protected readonly overflowLinks = computed(() => [
        ...splitRailLinks(this.workspaceLinks(), this.movedLinks()).moved,
        ...splitRailLinks(this.secondaryContextLinks(), this.movedLinks())
            .moved,
    ]);
    /** The page on screen is one of the menu's: its trigger shows it. */
    protected readonly isOverflowActive = computed(() =>
        this.overflowLinks().some((link) => this.isLinkActive(link))
    );

    constructor() {
        const destroyRef = inject(DestroyRef);
        // Measured after each render that could change what fits: the
        // links, the window height, and the count itself until it settles.
        afterRenderEffect({
            read: () => {
                this.railResized();
                this.yieldingLinks();
                this.primaryContextLinks();
                this.labelled();
                const count = this.overflowCount();
                this.keepFocusInRail();
                const next = this.measureOverflow(count);
                if (next !== count) {
                    const rail = this.rail()?.nativeElement;
                    this.focusWasInRail =
                        !!rail && rail.contains(document.activeElement);
                    this.overflowCount.set(next);
                }
            },
        });
        if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver(() =>
                this.railResized.update((tick) => tick + 1)
            );
            afterRenderEffect({
                read: () => {
                    const rail = this.rail()?.nativeElement;
                    const footer = this.footer()?.nativeElement;
                    observer.disconnect();
                    // The footer grows when the profile button arrives.
                    for (const element of [rail, footer]) {
                        if (element) observer.observe(element);
                    }
                },
            });
            destroyRef.onDestroy(() => observer.disconnect());
        }

        const query = this.phoneQuery;
        if (!query) return;
        const onChange = () => this.phoneViewport.set(query.matches);
        query.addEventListener('change', onChange);
        destroyRef.onDestroy(() =>
            query.removeEventListener('change', onChange)
        );
    }

    protected isLinkActive(link: PortalRailLink): boolean {
        this.navigated();
        return isRailLinkActive(this.router, link, this.selectedSection());
    }

    /**
     * A link or the trigger that held focus can leave the rail when the
     * count changes; focus then goes to the trigger, or to the last link.
     */
    private keepFocusInRail(): void {
        if (!this.focusWasInRail) return;
        this.focusWasInRail = false;
        const rail = this.rail()?.nativeElement;
        if (!rail || rail.contains(document.activeElement)) return;
        const links = rail.querySelectorAll<HTMLElement>('.portal-rail-link');
        (
            rail.querySelector<HTMLElement>('.rail-overflow') ??
            links[links.length - 1]
        )?.focus();
    }

    /** The phone's rail is a bar that scrolls sideways: nothing moves. */
    private measureOverflow(current: number): number {
        const rail = this.rail()?.nativeElement;
        const footer = this.footer()?.nativeElement;
        const link = rail?.querySelector<HTMLElement>('.portal-rail-link');
        if (!rail || !footer || !link || this.phoneViewport()) {
            return 0;
        }
        const gap = px(getComputedStyle(rail).rowGap);
        // The menu's own host element follows its trigger and has no box.
        const before =
            rail.querySelector('.rail-overflow') ??
            footer.previousElementSibling;
        const tools = this.secondaryContextLinks().length;
        const divider = rail.querySelector<HTMLElement>(
            '.rail-context-region .rail-divider'
        );
        if (divider) {
            const style = getComputedStyle(divider);
            const region = divider.parentElement;
            this.toolsGroupChrome =
                divider.offsetHeight +
                px(style.marginTop) +
                px(style.marginBottom) +
                2 * (region ? px(getComputedStyle(region).rowGap) : 0);
        }
        return resolveRailOverflowCount({
            chrome: tools > 0 && !divider ? this.toolsGroupChrome : 0,
            candidates: this.yieldingLinks().length,
            current,
            slot: link.offsetHeight + gap,
            overflow: rail.scrollHeight - rail.clientHeight,
            spare: before
                ? footer.getBoundingClientRect().top -
                  before.getBoundingClientRect().bottom
                : 0,
        });
    }
}

/** A computed length in pixels; 0 for `normal`, `auto` or nothing. */
function px(value: string): number {
    return parseFloat(value) || 0;
}

const SERVER_ICONS: Record<ServerConnectionState, string> = {
    inactive: 'dns',
    online: 'dns',
    offline: 'cloud_off',
    unauthorized: 'lock',
};

const SERVER_LABEL_KEYS: Record<ServerConnectionState, string> = {
    inactive: 'SERVER_STORAGE.STATUS_ONLINE',
    online: 'SERVER_STORAGE.STATUS_ONLINE',
    offline: 'SERVER_STORAGE.STATUS_OFFLINE',
    unauthorized: 'SERVER_STORAGE.STATUS_UNAUTHORIZED',
};
