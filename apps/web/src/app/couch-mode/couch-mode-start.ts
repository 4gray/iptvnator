import { effect, Injector, untracked } from '@angular/core';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';

/**
 * Loads the couch mode the first time its setting is on, at start-up or once
 * it is saved. Until then the app carries none of its code.
 */
export function startCouchMode(injector: Injector): void {
    if (!injector.get(RuntimeCapabilitiesService).supportsCouchMode) return;
    const settings = injector.get(SettingsStore);
    const watcher = effect(
        () => {
            if (settings.couchMode?.() !== true) return;
            watcher.destroy();
            untracked(() => {
                import('./couch-mode.service')
                    .then(({ CouchModeService }) =>
                        injector.get(CouchModeService).start()
                    )
                    .catch(() =>
                        console.warn('Couch mode could not be loaded.')
                    );
            });
        },
        { injector }
    );
}
