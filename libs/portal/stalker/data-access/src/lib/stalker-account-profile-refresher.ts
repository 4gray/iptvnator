import type { Playlist } from '@iptvnator/shared/interfaces';
import type { Logger } from '@iptvnator/shared/logging';
import type {
    StalkerAuthApi,
    StalkerProfileResponse,
} from '@iptvnator/portal/stalker/client';
import type { StalkerEditedSessionCoordinator } from './stalker-edited-session-coordinator';
import { getStalkerPortalIdentityFromPlaylist } from './stalker-identity.utils';
import type { StalkerPortalRepairDiscoveryCoordinator } from './stalker-portal-repair-discovery-coordinator';
import {
    stalkerConfigurationFingerprint,
    type StalkerSessionStore,
} from './stalker-session-store';
import { StalkerStalePlaylistError } from './stalker-stale-playlist.error';
import {
    runtimeSessionFingerprint,
    stalkerPortalKey,
    type StalkerTokenCache,
} from './stalker-token-cache';
import type { StalkerWatchdogController } from './stalker-watchdog.controller';

interface StalkerAccountProfileRefresherDeps {
    readonly authenticate: StalkerAuthApi['authenticate'];
    readonly editedSessions: StalkerEditedSessionCoordinator;
    readonly portalRepairDiscoveries: StalkerPortalRepairDiscoveryCoordinator;
    readonly tokens: StalkerTokenCache;
    readonly sessionStore: StalkerSessionStore;
    readonly watchdog: StalkerWatchdogController;
    readonly logger: Logger;
}

/** Serialized account-profile refresh for one Stalker session owner. */
export class StalkerAccountProfileRefresher {
    constructor(private readonly deps: StalkerAccountProfileRefresherDeps) {}

    async refresh(
        playlist: Playlist
    ): Promise<StalkerProfileResponse['js']['account_info']> {
        if (!playlist.portalUrl || !playlist.macAddress) {
            throw new Error('Portal URL and MAC address are required');
        }

        const portalUrl = playlist.portalUrl;
        const macAddress = playlist.macAddress;
        const identity = getStalkerPortalIdentityFromPlaylist(playlist);
        const portalKey = stalkerPortalKey(playlist);
        const {
            authenticate,
            editedSessions,
            portalRepairDiscoveries,
            tokens,
            sessionStore,
            watchdog,
            logger,
        } = this.deps;
        const fingerprint = await editedSessions.guard(playlist);

        // Claim the portal slot. Re-check after every await: one
        // settled promise releases every waiter at once, so a single
        // pre-check would let them all start competing handshakes.
        for (
            let inFlight =
                editedSessions.waitIfPortalEditPending(playlist) ??
                portalRepairDiscoveries.authenticationBlocker(
                    playlist,
                    portalKey
                );
            inFlight;
            inFlight =
                editedSessions.waitIfPortalEditPending(playlist) ??
                portalRepairDiscoveries.authenticationBlocker(
                    playlist,
                    portalKey
                )
        ) {
            logger.debug('Waiting for pending authentication...');
            // A failed pending auth must not abort the refresh; this call
            // performs its own handshake either way.
            await inFlight.catch(() => undefined);
        }
        portalRepairDiscoveries.assertAvailable(playlist._id);
        editedSessions.assertCurrent(playlist, fingerprint);

        const runtimeFingerprint = runtimeSessionFingerprint(playlist);
        const configurationFingerprint = stalkerConfigurationFingerprint(
            playlist,
            fingerprint
        );
        tokens.bind(playlist._id, portalKey, runtimeFingerprint);
        const session = await tokens.authenticate(
            portalKey,
            playlist._id,
            runtimeFingerprint,
            async () => {
                const result = await authenticate(
                    portalUrl,
                    macAddress,
                    identity,
                    {
                        credentials: {
                            username: playlist.username,
                            password: playlist.password,
                        },
                    }
                );
                portalRepairDiscoveries.assertAvailable(playlist._id);
                editedSessions.assertCurrent(playlist, fingerprint);
                if (
                    !tokens.isAuthenticationCurrent(
                        playlist._id,
                        configurationFingerprint
                    )
                ) {
                    throw new StalkerStalePlaylistError();
                }
                // This path always ran a real get_profile, so the decoded cadence
                // is authoritative; the previous values are only the write-back
                // comparison baseline.
                const timing = sessionStore.applyAuthenticationOutcome(
                    playlist._id,
                    result,
                    {
                        token: playlist.stalkerToken,
                        identityFingerprint: playlist.stalkerSessionIdentity,
                        watchdogTimeoutSeconds: playlist.stalkerWatchdogTimeout,
                        timeslotSeconds: playlist.stalkerTimeslot,
                    },
                    fingerprint,
                    watchdog
                );
                tokens.set(
                    portalKey,
                    { token: result.token, timing },
                    runtimeFingerprint
                );
                return {
                    token: result.token,
                    timing,
                    accountInfo: result.accountInfo,
                };
            },
            configurationFingerprint
        );
        return session.accountInfo;
    }
}
