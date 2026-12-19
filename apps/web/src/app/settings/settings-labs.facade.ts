import { computed, inject, Injectable, signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    ExploreLabOptions,
    LabId,
    LabRequirementId,
    LabsSettings,
    normalizeLabsSettings,
    withLabEnabled,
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

    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly playlists = inject(Store).selectSignal(
        selectAllPlaylistsMeta
    );

    readonly labs = this.settings.resolvedLabs;
    readonly tmdbEnabled = () => this.settings.tmdb?.()?.enabled === true;
    readonly busy = signal(false);

    /**
     * Which lab requirements this device and these settings meet. A new
     * `LabRequirementId` gets its check here.
     */
    private readonly met = computed<Record<LabRequirementId, boolean>>(() => {
        const tmdb = this.settings.tmdb?.();
        return {
            tmdb: tmdb?.enabled === true,
            'tmdb-key': !!tmdb?.apiKey?.trim(),
            desktop: this.runtime.isElectron,
            xtream: (this.playlists() ?? []).some(
                (playlist) => !!playlist.serverUrl
            ),
            epg: (this.settings.epgUrl?.() ?? []).some((url) => !!url?.trim()),
        };
    });

    requirementMet(id: LabRequirementId): boolean {
        return this.met()[id];
    }

    setLab(id: LabId, enabled: boolean): Promise<boolean> {
        return this.write(withLabEnabled(this.labs(), id, enabled));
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
