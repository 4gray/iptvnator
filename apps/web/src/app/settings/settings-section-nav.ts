import { computed, inject, type Signal } from '@angular/core';
import {
    SETTINGS_PROFILES_AVAILABLE,
    SettingsStore,
} from '@iptvnator/services';
import {
    buildSettingsSectionNavItems,
    type SettingsSectionVisibility,
} from './settings-options';
import type { SettingsSection } from './settings.models';

/** Host capabilities that the settings page knows itself. */
export type SettingsHostCapabilities = Omit<
    SettingsSectionVisibility,
    'supportsProfiles' | 'labExplore'
>;

/**
 * The settings nav: host capabilities plus the injected ones (profiles,
 * enabled Labs). Call in an injection context.
 */
export function injectSettingsSectionNav(
    host: () => SettingsHostCapabilities
): Signal<SettingsSection[]> {
    const supportsProfiles = inject(SETTINGS_PROFILES_AVAILABLE);
    const settingsStore = inject(SettingsStore);
    return computed(() =>
        buildSettingsSectionNavItems({
            ...host(),
            supportsProfiles: supportsProfiles(),
            // Optional call: hosts and tests may provide a partial store.
            labExplore: settingsStore.labs?.()?.explore === true,
        })
    );
}
