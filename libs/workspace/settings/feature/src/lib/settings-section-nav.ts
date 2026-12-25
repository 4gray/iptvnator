import { computed, inject, type Signal } from '@angular/core';
import {
    RuntimeCapabilitiesService,
    SETTINGS_PROFILES_STATE,
    SettingsStore,
} from '@iptvnator/services';
import { SettingsExploreSectionComponent } from './settings-explore-section.component';
import { SettingsLabsSectionComponent } from './settings-labs-section.component';
import { SettingsLiveSubtitlesSectionComponent } from './settings-live-subtitles-section.component';
import {
    buildSettingsSectionNavItems,
    type SettingsSectionVisibility,
} from './settings-options';
import type { SettingsSection } from './settings.models';

/** Settings → Labs and the option pages of labs, imported by the page. */
export const SETTINGS_LAB_SECTIONS = [
    SettingsLabsSectionComponent,
    SettingsExploreSectionComponent,
    SettingsLiveSubtitlesSectionComponent,
] as const;

/** Host capabilities that the settings page knows itself. */
export type SettingsHostCapabilities = Omit<
    SettingsSectionVisibility,
    'supportsProfiles' | 'supportsStorageUsage' | 'labs'
>;

/**
 * The settings nav: host capabilities plus the injected ones (profiles,
 * disk usage, enabled Labs). Call in an injection context.
 */
export function injectSettingsSectionNav(
    host: () => SettingsHostCapabilities
): Signal<SettingsSection[]> {
    const profilesState = inject(SETTINGS_PROFILES_STATE);
    const runtime = inject(RuntimeCapabilitiesService);
    const settingsStore = inject(SettingsStore);
    return computed(() =>
        buildSettingsSectionNavItems({
            ...host(),
            supportsProfiles: profilesState() !== 'unsupported',
            supportsStorageUsage: runtime.supportsStorageUsage,
            // Optional call: hosts and tests may provide a partial store.
            labs: settingsStore.labs?.(),
        })
    );
}
