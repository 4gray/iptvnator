import {
    EnvironmentInjector,
    computed,
    inject,
    runInInjectionContext,
    signal,
} from '@angular/core';
import type { ProfileSwitcher } from '@iptvnator/services';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';

/**
 * The rail's switcher as the app provides it. Only this stand-in is in the
 * startup bundle: the real switcher, and the profiles code behind it, load
 * when a server is connected. Until then it shows nothing.
 */
export function lazyProfileSwitcherFactory(): ProfileSwitcher {
    const injector = inject(EnvironmentInjector);
    const real = signal<ProfileSwitcher | null>(null);
    if (sourceConnection())
        void import('./profile-switcher')
            .then(({ profileSwitcherFactory }) =>
                real.set(runInInjectionContext(injector, profileSwitcherFactory))
            )
            .catch(() => undefined);
    return {
        available: computed(() => real()?.available() ?? false),
        active: computed(() => real()?.active() ?? null),
        others: computed(() => real()?.others() ?? []),
        choose: async (id) => real()?.choose(id),
        manage: () => real()?.manage(),
    };
}
