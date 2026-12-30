import {
    STALKER_WATCHDOG_DEFAULT_PERIOD_SECONDS,
    type StalkerPortalDiscoveryOutcome,
    stalkerSessionFingerprint,
} from '@iptvnator/portal/stalker/data-access';
import type {
    Playlist,
    StalkerPortalIdentity,
} from '@iptvnator/shared/interfaces';
import { toStalkerPlaylistIdentityFields } from './stalker-import-identity';

/** What an import learned about a portal, in the playlist's own fields. */
export type StalkerImportConnection = Pick<
    Playlist,
    | 'portalUrl'
    | 'isFullStalkerPortal'
    | 'stalkerToken'
    | 'stalkerAccountInfo'
    | 'stalkerWatchdogTimeout'
    | 'stalkerTimeslot'
>;

/** Reads the connection a successful portal discovery established. */
export function resolvedStalkerConnection(
    discovery: Extract<StalkerPortalDiscoveryOutcome, { status: 'resolved' }>
): StalkerImportConnection {
    const { token, accountInfo } = discovery;
    return {
        portalUrl: discovery.portalUrl,
        isFullStalkerPortal: discovery.isFullStalkerPortal,
        stalkerToken: token,
        // The import profile is the only get_profile some portals ever
        // see: later starts reuse the token and skip it, so the cadence
        // it advertises has to be persisted here or the watchdog would
        // stay on the 120 s default forever. Effective values, so stored
        // absence keeps meaning "never profiled".
        ...(token
            ? {
                  stalkerWatchdogTimeout:
                      discovery.watchdogTimeoutSeconds ??
                      STALKER_WATCHDOG_DEFAULT_PERIOD_SECONDS,
                  stalkerTimeslot: discovery.timeslotSeconds ?? 0,
              }
            : {}),
        ...(accountInfo
            ? {
                  stalkerAccountInfo: {
                      login: accountInfo.login,
                      expireDate: accountInfo.expire_date,
                      tariffPlanName: accountInfo.tariff_plan_name,
                      status: accountInfo.status,
                  },
              }
            : {}),
    };
}

/** The portal, device and session fields of an imported Stalker source. */
export function stalkerImportFields(
    connection: StalkerImportConnection,
    identity: StalkerPortalIdentity,
    account: { macAddress: string; username: string; password: string }
): Partial<Playlist> {
    const identityFields = toStalkerPlaylistIdentityFields(identity);
    return {
        ...account,
        ...connection,
        // What this token was negotiated for: endpoint, identity AND
        // credentials. Reuse is refused when any of them no longer
        // matches — and the credentials must be included here, or the
        // first runtime `ensureToken()` would compute a fingerprint
        // WITH them, mismatch this one, and throw away the session
        // the import just established.
        ...(connection.stalkerToken
            ? {
                  stalkerSessionIdentity: stalkerSessionFingerprint({
                      portalUrl: connection.portalUrl,
                      ...account,
                      ...identityFields,
                  } as Playlist),
              }
            : {}),
        ...identityFields,
    };
}
