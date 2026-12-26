import { EnvironmentInjector, inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { ParentalLockService } from '@iptvnator/services';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import {
    readActiveProfileId,
    readKidsLast,
    readProfilesStart,
    loadProfileSwitch,
    loadProfilesRuntime,
    needsPicker,
} from '@iptvnator/workspace/runtime/data-access';
import {
    PROFILE_PICKER_PATH,
    profilePickedThisSession,
    sanitizeReturnUrl,
} from './profile-picker-route';

/** Start-up never waits longer than this for the server to answer. */
export const PROFILES_GUARD_TIMEOUT_MS = 1500;

/**
 * Sends the first workspace entry of a session to "Who's watching?" when the
 * household uses profiles and this device asks. Anything else, an error, an
 * offline server or a slow answer included, lets the user in as Default.
 * Static imports stay tiny: the runtime loads lazily, and only for a
 * device with a connected server.
 */
export const profilePickerGuard: CanActivateFn = async (_route, state) => {
    const instanceId = sourceConnection()?.instanceId;
    if (!instanceId) return true;
    // The last profile of this device was a kids profile: hold the lock on
    // from the first moment, until the runtime has answered who is watching.
    if (readKidsLast(instanceId)) inject(ParentalLockService).setForced(true);
    if (profilePickedThisSession()) return true;
    const injector = inject(EnvironmentInjector);
    const router = inject(Router);
    let abandoned = false;
    const ask = await withTimeout(
        shouldAsk(injector, instanceId, () => abandoned),
        PROFILES_GUARD_TIMEOUT_MS
    );
    if (ask === null) {
        abandoned = true;
        void loadProfilesRuntime(injector)
            .then((runtime) => runtime.holdDefault())
            .catch(() => undefined);
    }
    return ask
        ? router.createUrlTree([PROFILE_PICKER_PATH], {
              queryParams: { returnUrl: sanitizeReturnUrl(state.url) },
          })
        : true;
};

/**
 * `/profile-picker` exists only while a server is connected. Opened
 * directly, it holds the lock for a device whose last profile was kids, as
 * the workspace guard does: the picker must not let an adult tile through
 * without the PIN.
 */
export const profilePickerRouteGuard: CanActivateFn = () => {
    const instanceId = sourceConnection()?.instanceId;
    if (!instanceId) return inject(Router).parseUrl('/workspace');
    if (readKidsLast(instanceId)) inject(ParentalLockService).setForced(true);
    return true;
};

async function shouldAsk(
    injector: EnvironmentInjector,
    instanceId: string,
    abandoned: () => boolean
): Promise<boolean | null> {
    try {
        const runtime = await loadProfilesRuntime(injector);
        await runtime.refresh();
        // The saved kids profile is restored only where a PIN can unlock it.
        await runtime.readLocalPin();
        // No verified answer (offline, refused, checking): stay on Default
        // for the session, so a later poll cannot switch the viewer.
        if (abandoned() || runtime.state() !== 'ready') return null;
        const ask = needsPicker({
            connected: true,
            capable: runtime.capable(),
            enabled: runtime.enabled(),
            startPref: readProfilesStart(instanceId),
            lastId: readActiveProfileId(instanceId),
            hasParentalPin: runtime.localPin() === 'set',
            profiles: runtime.list()?.profiles ?? [],
        });
        // Showing the picker needs nothing more: the switch loads in the
        // background (the picker loads it too), and a failure there must
        // not turn the picker into a silent Default.
        if (ask) {
            void loadProfileSwitch(injector).catch(() => undefined);
            return true;
        }
        // The restored profile's state loads before the first screen.
        const profileSwitch = await loadProfileSwitch(injector);
        // The workspace may have opened while this chunk was loading.
        // A late startup decision must not initiate another scope move.
        if (abandoned()) return null;
        await profileSwitch.apply(runtime.scope());
        return false;
    } catch {
        return null;
    }
}

/** `null` means no answer in time (or a failure): carry on as Default. */
function withTimeout(
    work: Promise<boolean | null>,
    ms: number
): Promise<boolean | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
    });
    return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}
