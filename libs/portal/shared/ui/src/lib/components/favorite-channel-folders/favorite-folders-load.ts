import { computed, DestroyRef, inject, Signal, signal } from '@angular/core';
import { NotificationService } from '@iptvnator/services/notifications';

/** Folder and list reads can outlive the profile that started them. */
export function createFavoriteFoldersLoad(
    enabled: Signal<boolean>,
    store: () => { load(): Promise<void> },
    failureKey = 'WORKSPACE.FAVORITE_FOLDERS.SAVE_FAILED'
) {
    const destroyRef = inject(DestroyRef);
    const notifications = inject(NotificationService);
    const reportFailure = () => notifications.error(failureKey);
    const pending = signal(true);
    let generation = 0;
    const captureProfile = () => {
        const started = generation;
        return () => started === generation && !destroyRef.destroyed;
    };

    return {
        isLoading: computed(() => enabled() && pending()),
        captureProfile,
        reportFailure,
        reset(): void {
            generation++;
            pending.set(true);
        },
        async load(): Promise<void> {
            if (!enabled()) return;
            const stillCurrent = captureProfile();
            // The folder store handles the same switch event and clears its cached load.
            await Promise.resolve();
            if (!stillCurrent()) return;
            try {
                await store().load();
            } catch {
                if (stillCurrent()) reportFailure();
            } finally {
                if (stillCurrent()) pending.set(false);
            }
        },
    };
}
