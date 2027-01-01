import {
    AppUpdateChannel,
    normalizeAppUpdateChannel,
} from '@iptvnator/shared/interfaces';
import {
    APP_UPDATE_CHANNEL,
    APP_UPDATE_CHECK_ON_STARTUP,
    store,
} from './store.service';

type AppUpdateChannelListener = (channel: AppUpdateChannel) => void;

const listeners = new Set<AppUpdateChannelListener>();

/**
 * The persisted update channel, read synchronously from the main-process
 * config so the startup update check can use it before any renderer exists.
 * Junk in the config file collapses to `stable`.
 */
export function readStoredAppUpdateChannel(): AppUpdateChannel {
    return normalizeAppUpdateChannel(store.get(APP_UPDATE_CHANNEL));
}

/**
 * Mirrors a saved `Settings.updateChannel` into the config file and tells
 * the updater. Listeners only run on an actual change, so a Save that keeps
 * the channel cannot restart an update check.
 */
export function persistAppUpdateChannel(value: unknown): AppUpdateChannel {
    const channel = normalizeAppUpdateChannel(value);
    const previous = readStoredAppUpdateChannel();

    store.set(APP_UPDATE_CHANNEL, channel);

    if (channel !== previous) {
        for (const listener of listeners) {
            listener(channel);
        }
    }

    return channel;
}

export function onAppUpdateChannelChange(
    listener: AppUpdateChannelListener
): () => void {
    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
}

/**
 * Whether the launch-time update check runs. Only an explicit `false`
 * turns it off, so a missing or junk value keeps the check.
 */
export function readStoredAppUpdateCheckOnStartup(): boolean {
    return store.get(APP_UPDATE_CHECK_ON_STARTUP) !== false;
}

/** Mirrors a saved `Settings.checkForUpdatesOnStartup` for the next launch. */
export function persistAppUpdateCheckOnStartup(value: unknown): boolean {
    const enabled = value !== false;
    store.set(APP_UPDATE_CHECK_ON_STARTUP, enabled);
    return enabled;
}
