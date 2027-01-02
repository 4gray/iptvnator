import { DestroyRef, inject, Injector } from '@angular/core';
import { Router } from '@angular/router';
import { FILL_WINDOW_REQUEST_EVENT } from '@iptvnator/shared/interfaces';
import { NotificationService } from '@iptvnator/services/notifications';

/** Attach immediately; update handling is only loaded when requested. */
export function startAppMenuActions(): void {
    const router = inject(Router);
    const injector = inject(Injector);
    const lifetime = inject(DestroyRef);
    const unsubscribe = window.electron?.onAppMenuAction?.(async (action) => {
        if (lifetime.destroyed) return;
        if (action === 'settings') {
            await router.navigateByUrl('/workspace/settings');
        } else if (action === 'toggle-fill-window') {
            document.dispatchEvent(new Event(FILL_WINDOW_REQUEST_EVENT));
        } else if (action === 'proxy-unreadable') {
            injector
                .get(NotificationService)
                .error('SETTINGS.PROXY_BLOCKED', undefined, {
                    action: {
                        labelKey: 'SETTINGS.PROXY_OPEN',
                        run: () =>
                            void router.navigateByUrl(
                                '/workspace/settings/proxy'
                            ),
                    },
                });
        } else {
            const { AppMaintenanceService } =
                await import('./app-maintenance.service');
            if (!lifetime.destroyed) {
                await injector.get(AppMaintenanceService).checkForUpdates();
            }
        }
    });
    if (unsubscribe) lifetime.onDestroy(unsubscribe);
}
