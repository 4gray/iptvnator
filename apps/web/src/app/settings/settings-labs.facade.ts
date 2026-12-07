import { inject, Injectable, signal } from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    ExploreLabOptions,
    LabsSettings,
    normalizeLabsSettings,
} from '@iptvnator/shared/interfaces';

/**
 * Settings → Labs and the lab option pages write at once, like the parental
 * lock: a lab is a switch to try something, not a staged edit, so it never
 * joins the save bar and Save never undoes it.
 */
@Injectable()
export class SettingsLabsFacade {
    private readonly settings = inject(SettingsStore);
    private readonly notifications = inject(NotificationService);

    readonly labs = this.settings.resolvedLabs;
    readonly tmdbEnabled = () => this.settings.tmdb?.()?.enabled === true;
    readonly busy = signal(false);

    setExplore(enabled: boolean): Promise<boolean> {
        return this.write({ ...this.labs(), explore: enabled });
    }

    setExploreOptions(patch: Partial<ExploreLabOptions>): Promise<boolean> {
        const labs = this.labs();
        return this.write({
            ...labs,
            exploreOptions: { ...labs.exploreOptions, ...patch },
        });
    }

    /**
     * `updateSettings` writes the whole settings object. After a failed
     * startup read that object is the defaults, so the read is retried first
     * and the write refused while settings stay unreadable.
     */
    private async write(next: LabsSettings): Promise<boolean> {
        if (this.settings.storageFailure() === 'load') {
            await this.settings.loadSettings();
            if (this.settings.storageFailure() === 'load') {
                this.fail('SETTINGS.SETTINGS_LOAD_FAILED');
                return false;
            }
        }
        const previous = this.labs();
        this.busy.set(true);
        try {
            await this.settings.updateSettings({
                labs: normalizeLabsSettings(next),
            });
            return true;
        } catch {
            await this.settings
                .updateSettings({ labs: previous })
                .catch(() => undefined);
            this.fail('SETTINGS.SETTINGS_SAVE_FAILED');
            return false;
        } finally {
            this.busy.set(false);
        }
    }

    private fail(key: string): void {
        this.notifications.error(key, undefined, { aboveSaveBar: true });
    }
}
