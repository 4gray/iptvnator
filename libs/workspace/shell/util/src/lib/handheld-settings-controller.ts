import { computed, signal, type DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
    NavigationEnd,
    NavigationSkipped,
    NavigationSkippedCode,
    type Router,
} from '@angular/router';
import { filter } from 'rxjs';
import { getAndroidShellControls } from '@iptvnator/services/android-shell-controls';
import {
    PHONE_VIEWPORT_QUERY,
    viewportMediaQuery,
} from '@iptvnator/ui/breakpoints';
import type { HandheldSettingsController } from './workspace-shell-context-drawer.service';

/** Track the drawer while its workspace shell exists. Outside the workspace
 * the drawer cannot be opened by any UI, so startup needs only the shared state. */
export function trackWorkspaceDrawer(
    router: Router,
    destroyRef: DestroyRef,
    close: () => void
): void {
    router.events
        .pipe(
            filter((event) => event instanceof NavigationEnd),
            takeUntilDestroyed(destroyRef)
        )
        .subscribe(close);
    const media = viewportMediaQuery(PHONE_VIEWPORT_QUERY);
    if (media) {
        const onChange = (event: MediaQueryListEvent) => {
            if (!event.matches) close();
        };
        media.addEventListener('change', onChange);
        destroyRef.onDestroy(() =>
            media.removeEventListener('change', onChange)
        );
    }
    destroyRef.onDestroy(close);
}

/** The Android-only settings index belongs to the lazy workspace shell.
 * Attach synchronously when that shell is created, never at app bootstrap. */
export function createHandheldSettingsController(
    router: Router,
    destroyRef: DestroyRef,
    close: () => void
): HandheldSettingsController | null {
    if (!getAndroidShellControls()) return null;
    const media = viewportMediaQuery('(max-width: 899px)');
    const compact = signal(media?.matches ?? false);
    const route = signal(false);
    const index = signal(false);
    const handheldSettings = computed(() => compact() && route());
    const settingsIndexOpen = computed(() => handheldSettings() && index());
    function update(url: string | undefined, navigationCompleted = false) {
        if (!url) return;
        const path = url.split('?')[0];
        const settings = /^\/workspace\/settings(?:\/|$)/.test(path);
        if (settings && !route())
            index.set(
                path === '/workspace/settings/general' ||
                    path === '/workspace/settings'
            );
        else if (
            settings &&
            navigationCompleted &&
            path !== '/workspace/settings'
        )
            index.set(false);
        if (!settings || /[?&]q=[^&]/.test(url)) index.set(false);
        route.set(settings);
    }
    if (media) {
        const onChange = (event: MediaQueryListEvent) => {
            compact.set(event.matches);
            close();
        };
        media.addEventListener('change', onChange);
        destroyRef.onDestroy(() =>
            media.removeEventListener('change', onChange)
        );
    }
    // During lazy shell activation the router already exposes the destination.
    // Let NavigationEnd handle it once, including the redirect to General.
    if (!router.currentNavigation?.()) update(router.url);
    router.events
        .pipe(
            filter(
                (event): event is NavigationEnd | NavigationSkipped =>
                    event instanceof NavigationEnd ||
                    (event instanceof NavigationSkipped &&
                        settingsIndexOpen() &&
                        event.code ===
                            NavigationSkippedCode.IgnoredSameUrlNavigation)
            ),
            takeUntilDestroyed(destroyRef)
        )
        .subscribe((event) => {
            close();
            update(
                event instanceof NavigationEnd
                    ? event.urlAfterRedirects
                    : event.url,
                true
            );
        });
    return {
        handheldSettings,
        settingsIndexOpen,
        openSettingsIndex: () => {
            if (!handheldSettings() || settingsIndexOpen()) return false;
            index.set(true);
            return true;
        },
        selectSettingsSection: () => {
            if (handheldSettings()) index.set(false);
        },
    };
}
