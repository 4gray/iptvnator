import { inject, Injectable, signal } from '@angular/core';
import { ChannelFramesService, SettingsStore } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    isLabEnabled,
    type LabId,
    labOptionsKey,
    type LabsSettings,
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
    private readonly channelFrames = inject(ChannelFramesService);

    readonly labs = this.settings.resolvedLabs;
    readonly busy = signal(false);

    isEnabled(id: LabId): boolean {
        return isLabEnabled(this.labs(), id);
    }

    async setEnabled(id: LabId, enabled: boolean): Promise<boolean> {
        const saved = await this.write((labs) => ({ ...labs, [id]: enabled }));
        // Switching the lab off deletes the kept frames: the only way to clear
        // them where Settings → Storage is not offered (the web version).
        if (saved && id === 'channelFrames' && !enabled) {
            await this.channelFrames
                .clear()
                .catch(() => this.fail('SETTINGS.STORAGE.CLEAR_FAILED'));
        }
        return saved;
    }

    /** Merges a patch into a lab's options (`<id>Options`). */
    setOptions<
        // Not every lab has options: only the stored `<id>Options` keys count.
        Key extends Extract<keyof LabsSettings, `${LabId}Options`>,
    >(id: LabId, patch: Partial<LabsSettings[Key]>): Promise<boolean> {
        const key = labOptionsKey(id) as Key;
        return this.write((labs) => ({
            ...labs,
            [key]: { ...labs[key], ...patch },
        }));
    }

    /**
     * `updateSettings` writes the whole settings object. After a failed
     * startup read that object is the defaults, so the read is retried first
     * and the write refused while settings stay unreadable. The change is
     * applied to what the retried read returned, never to the defaults.
     */
    private async write(
        change: (labs: LabsSettings) => LabsSettings
    ): Promise<boolean> {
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
                labs: normalizeLabsSettings(change(previous)),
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
