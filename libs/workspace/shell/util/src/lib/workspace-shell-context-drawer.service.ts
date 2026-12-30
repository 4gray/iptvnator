import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
    NavigationEnd,
    NavigationSkipped,
    NavigationSkippedCode,
    Router,
} from '@angular/router';
import { filter } from 'rxjs';
import { getAndroidShellControls } from '@iptvnator/services/android-shell-controls';
import {
    PHONE_VIEWPORT_QUERY,
    viewportMediaQuery,
} from '@iptvnator/ui/breakpoints';

/**
 * Open/closed state of the workspace context panel when it renders as an
 * off-canvas drawer (phone widths, ≤640px). On wider viewports the panel is
 * always visible beside the content and this state has no visual effect —
 * the drawer styles only apply inside the phone media query, so the service
 * can stay viewport-agnostic.
 *
 * Root-provided from the shell's util lib so consumers outside the shell's
 * element injector — AppComponent's global Ctrl/Cmd+R shortcut, the Embedded
 * MPV overlay-visibility gate — can also observe the modal state without
 * pulling the lazy shell feature chunk into the eager bundle. The context
 * panels inject it optionally: closing after a selection is a drawer-only
 * concern, and several selections (Stalker ITV/radio categories, settings
 * sections, sources filters, collection filters) update stores without
 * navigating, so a NavigationEnd listener alone cannot cover them.
 */
@Injectable({ providedIn: 'root' })
export class WorkspaceShellContextDrawerService {
    private readonly router = inject(Router);
    private readonly destroyRef = inject(DestroyRef);

    private readonly openState = signal(false);
    readonly isOpen = this.openState.asReadonly();
    private readonly handheld = !!getAndroidShellControls();
    private readonly compactSettings = signal(false);
    private readonly settingsRoute = signal(false);
    private readonly settingsIndex = signal(false);
    readonly handheldSettings = computed(
        () => this.handheld && this.compactSettings() && this.settingsRoute()
    );
    readonly settingsIndexOpen = computed(
        () => this.handheldSettings() && this.settingsIndex()
    );

    constructor() {
        const media = viewportMediaQuery('(max-width: 899px)');
        if (this.handheld && media) {
            this.compactSettings.set(media.matches);
            const onChange = (event: MediaQueryListEvent) => {
                this.compactSettings.set(event.matches);
                this.openState.set(false);
            };
            media.addEventListener('change', onChange);
            this.destroyRef.onDestroy(() =>
                media.removeEventListener('change', onChange)
            );
        }
        this.updateSettingsRoute(this.router.url);
        // Selections that navigate (Xtream VOD/series/live categories,
        // Stalker VOD/series, the settings back button) close the drawer
        // here rather than through per-call-site hooks. Same-URL settings
        // commands can be skipped by Angular while the index hides the
        // already active section, so treat those as a detail selection too.
        this.router.events
            .pipe(
                filter(
                    (event): event is NavigationEnd | NavigationSkipped =>
                        event instanceof NavigationEnd ||
                        (event instanceof NavigationSkipped &&
                            this.settingsIndexOpen() &&
                            event.code ===
                                NavigationSkippedCode.IgnoredSameUrlNavigation)
                ),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe((event) => {
                this.openState.set(false);
                this.updateSettingsRoute(
                    event instanceof NavigationEnd
                        ? event.urlAfterRedirects
                        : event.url,
                    true
                );
            });

        // A drawer left open while the viewport grows past the phone
        // breakpoint would keep its focus trap active on the now in-flow
        // desktop sidebar, holding keyboard focus hostage. Guarded because
        // JSDOM has no matchMedia.
        const drawerMedia = viewportMediaQuery(PHONE_VIEWPORT_QUERY);
        if (drawerMedia) {
            const onChange = (event: MediaQueryListEvent) => {
                if (!event.matches) {
                    this.openState.set(false);
                }
            };
            drawerMedia.addEventListener('change', onChange);
            this.destroyRef.onDestroy(() =>
                drawerMedia.removeEventListener('change', onChange)
            );
        }
    }

    private updateSettingsRoute(
        url: string | undefined,
        navigationCompleted = false
    ): void {
        if (!this.handheld || !url) return;
        const path = url.split('?')[0];
        const settings = /^\/workspace\/settings(?:\/|$)/.test(path);
        if (settings && !this.settingsRoute())
            this.settingsIndex.set(
                path === '/workspace/settings/general' ||
                    path === '/workspace/settings'
            );
        else if (
            settings &&
            navigationCompleted &&
            path !== '/workspace/settings'
        )
            this.settingsIndex.set(false);
        if (!settings || /[?&]q=[^&]/.test(url)) this.settingsIndex.set(false);
        this.settingsRoute.set(settings);
    }

    /** Return to the existing section index instead of exiting Settings. */
    openSettingsIndex(): boolean {
        if (!this.handheldSettings() || this.settingsIndexOpen()) return false;
        this.settingsIndex.set(true);
        return true;
    }

    selectSettingsSection(): void {
        if (this.handheldSettings()) this.settingsIndex.set(false);
        this.close();
    }

    toggle(): void {
        if (this.openSettingsIndex()) return;
        this.openState.update((open) => !open);
    }

    /**
     * Opens the drawer. Only meaningful at phone widths; on wider viewports
     * the panel is in flow and the styles ignore this state.
     */
    open(): void {
        this.openState.set(true);
    }

    close(): void {
        this.openState.set(false);
    }
}
