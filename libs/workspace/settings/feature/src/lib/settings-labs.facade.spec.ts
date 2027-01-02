import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ChannelFramesService, SettingsStore } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    normalizeLabsSettings,
    type LabsSettings,
} from '@iptvnator/shared/interfaces';
import { SettingsLabsFacade } from './settings-labs.facade';

describe('SettingsLabsFacade', () => {
    it('applies a switch to the settings a retried read returned', async () => {
        // The startup read failed, so the store holds the defaults.
        const labs = signal<LabsSettings | undefined>(undefined);
        const failure = signal<'load' | null>('load');
        const saved: LabsSettings = {
            explore: false,
            exploreOptions: { maxLinks: 16, availableOnly: true },
        } as LabsSettings;
        const store = {
            resolvedLabs: computed(() => normalizeLabsSettings(labs())),
            storageFailure: failure,
            loadSettings: vi.fn(async () => {
                labs.set(saved);
                failure.set(null);
            }),
            updateSettings: vi
                .fn<(patch: { labs: LabsSettings }) => Promise<void>>()
                .mockResolvedValue(undefined),
        };
        TestBed.configureTestingModule({
            providers: [
                SettingsLabsFacade,
                { provide: SettingsStore, useValue: store },
                {
                    provide: NotificationService,
                    useValue: { error: vi.fn() },
                },
                { provide: ChannelFramesService, useValue: { clear: vi.fn() } },
            ],
        });

        await TestBed.inject(SettingsLabsFacade).setEnabled('explore', true);

        expect(store.updateSettings).toHaveBeenCalledWith({
            labs: normalizeLabsSettings({ ...saved, explore: true }),
        });
        expect(
            store.updateSettings.mock.calls[0][0].labs.exploreOptions
        ).toMatchObject({ maxLinks: 16, availableOnly: true });
    });

    it('deletes the kept frames when the channel frames lab is switched off', async () => {
        const clear = vi.fn().mockResolvedValue(undefined);
        TestBed.configureTestingModule({
            providers: [
                SettingsLabsFacade,
                {
                    provide: SettingsStore,
                    useValue: {
                        resolvedLabs: signal(normalizeLabsSettings(undefined)),
                        storageFailure: signal(null),
                        updateSettings: vi.fn().mockResolvedValue(undefined),
                    },
                },
                {
                    provide: NotificationService,
                    useValue: { error: vi.fn() },
                },
                { provide: ChannelFramesService, useValue: { clear } },
            ],
        });
        const facade = TestBed.inject(SettingsLabsFacade);

        await facade.setEnabled('channelFrames', true);
        expect(clear).not.toHaveBeenCalled();
        await facade.setEnabled('channelFrames', false);
        expect(clear).toHaveBeenCalledTimes(1);
    });
});
