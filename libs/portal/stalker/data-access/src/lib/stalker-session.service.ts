import type { StalkerRequestOptions } from './stalker-request-options';
import { Injectable, Injector, inject } from '@angular/core';
import {
    isFullStalkerPortalPlaylist,
    isFullStalkerPortalUrl,
    Playlist,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { DataService, PlaylistsService } from '@iptvnator/services';
import { createLogger } from '@iptvnator/portal/shared/util';
import {
    getStalkerPortalIdentityFromPlaylist,
    LEGACY_DEFAULT_STALKER_SERIAL,
    normalizeStalkerPortalIdentity,
    stalkerIdentityFingerprint,
    type StalkerPortalIdentity,
} from './stalker-identity.utils';
import {
    StalkerAuthApi,
    type StalkerAuthenticateOptions,
    type StalkerHandshakeResponse,
    type StalkerPortalCredentials,
    type StalkerProfileResponse,
} from './stalker-auth.api';
import { StalkerAuthenticatedRequestClient } from './stalker-authenticated-request-client';
import { StalkerEditedSessionCoordinator } from './stalker-edited-session-coordinator';
import type { StalkerEditFence } from './stalker-edited-session-coordinator';
import {
    StalkerPortalRepairDiscoveryCoordinator,
    type StalkerPortalRepairDiscoveryFence,
} from './stalker-portal-repair-discovery-coordinator';
import { StalkerSessionStore } from './stalker-session-store';
import { StalkerStalePlaylistError } from './stalker-stale-playlist.error';
import {
    runtimeSessionFingerprint,
    stalkerPortalKey,
    StalkerTokenCache,
} from './stalker-token-cache';
import {
    StalkerWatchdogController,
    type StalkerWatchdogProfileTiming,
} from './stalker-watchdog.controller';

export {
    getStalkerPortalIdentityFromPlaylist,
    normalizeStalkerPortalIdentity,
    stalkerIdentityFingerprint,
};
export type { StalkerPortalIdentity };
export type { StalkerEditFence };
export type { StalkerPortalRepairDiscoveryFence };
export type {
    StalkerAuthenticateOptions,
    StalkerHandshakeResponse,
    StalkerPortalCredentials,
    StalkerProfileResponse,
};

export const STALKER_SERIAL_NUMBER = LEGACY_DEFAULT_STALKER_SERIAL;

/**
 * Service to manage Stalker portal session tokens.
 *
 * Handles handshake authentication for playlists in FULL portal mode. Mode is
 * a persisted, behavior-observed fact read through
 * `isFullStalkerPortalPlaylist()` — never a URL substring: since endpoint
 * discovery, a token-enforcing `portal.php` panel is a full portal and a
 * `server/load.php` endpoint that answers without a token is a simple one.
 *
 * Tokens are cached in-run and written back to the playlist row, so a session
 * survives a restart; both are tagged with the identity fingerprint they were
 * negotiated for. Re-authenticates on auth failures.
 */
@Injectable({
    providedIn: 'root',
})
export class StalkerSessionService {
    private dataService = inject(DataService);
    // Lazy: PlaylistsService drags the persistence stack and is only needed
    // when a session is resolved from (or written back to) the stored row.
    private readonly injector = inject(Injector);
    private readonly logger = createLogger('StalkerSession');
    private readonly authApi = new StalkerAuthApi(
        this.dataService,
        this.logger
    );
    readonly performHandshake = this.authApi.performHandshake.bind(
        this.authApi
    );
    readonly getProfile = this.authApi.getProfile.bind(this.authApi);
    readonly doAuth = this.authApi.doAuth.bind(this.authApi);
    readonly authenticate = this.authApi.authenticate.bind(this.authApi);
    private readonly sessionStore = new StalkerSessionStore(
        () => this.injector.get(PlaylistsService),
        this.logger
    );
    private readonly watchdog = new StalkerWatchdogController({
        sendRequest: (playlist, params) =>
            this.makeAuthenticatedRequest(playlist, params, false),
        readPersistedPlaylist: (playlistId) =>
            this.sessionStore.readRow(playlistId),
        logger: this.logger,
    });

    // Session state for this run, identity-tagged so an edited playlist can
    // inherit neither a cached token nor an in-flight authentication.
    private readonly tokens = new StalkerTokenCache();
    private readonly editedSessions = new StalkerEditedSessionCoordinator(
        this.tokens,
        this.watchdog,
        () => this.injector.get(PlaylistsService)
    );
    private readonly portalRepairDiscoveries =
        new StalkerPortalRepairDiscoveryCoordinator(this.tokens);
    private readonly requestClient = new StalkerAuthenticatedRequestClient(
        this.dataService,
        this.tokens,
        (playlist, options) => this.ensureToken(playlist, options),
        (playlist, sessionFingerprint) => {
            this.portalRepairDiscoveries.assertAvailable(playlist._id);
            this.editedSessions.assertCurrent(playlist, sessionFingerprint);
        }
    );

    /**
     * Checks if a URL looks like a full stalker portal URL (requires
     * handshake). Delegates to the shared predicate in
     * `@iptvnator/shared/interfaces` — the flag persisted by endpoint
     * discovery is authoritative; this URL rule is only the legacy fallback.
     */
    isFullStalkerPortal(url: string): boolean {
        return isFullStalkerPortalUrl(url);
    }

    /**
     * Gets the current token for the last session used by this playlist.
     */
    getCachedToken(playlistId: string): string | null {
        return this.tokens.getForPlaylist(playlistId);
    }

    /**
     * Caches a token together with the identity fingerprint of the playlist
     * the session was negotiated for.
     */
    setCachedToken(
        playlistId: string,
        token: string,
        identitySource: PlaylistMeta,
        timing?: StalkerWatchdogProfileTiming
    ): void {
        const portalKey = stalkerPortalKey(identitySource);
        const fingerprint = runtimeSessionFingerprint(identitySource);
        this.tokens.bind(playlistId, portalKey, fingerprint);
        this.tokens.set(portalKey, { token, timing }, fingerprint);
    }

    /**
     * Drops a playlist's lookup without evicting the portal's shared token.
     */
    clearCachedToken(playlistId: string): void {
        this.tokens.forgetPlaylist(playlistId);
    }

    /**
     * Lets the repair layer overlay its in-session override on the row a
     * watchdog ping resolves.
     */
    registerWatchdogPlaylistDecorator(
        decorator: (playlist: Playlist) => Playlist
    ): void {
        this.watchdog.registerPlaylistDecorator(decorator);
    }

    /**
     * Sets which playlist should receive periodic watchdog pings.
     * This keeps some Ministra/Stalker sessions alive for live playback.
     * The cadence comes from the portal's profile (`watchdog_timeout` +
     * `timeslot`), defaulting to the documented 120 s.
     */
    setActiveWatchdogPlaylist(playlist?: Playlist | null): void {
        this.watchdog.setActivePlaylist(playlist);
    }

    /**
     * Re-evaluates the watchdog for a playlist whose portal configuration
     * was just repaired. Only reacts when the playlist IS the active
     * watchdog target: a simple→full repair starts the required keepalive,
     * full→simple stops it, and an endpoint change repoints the pings —
     * without waiting for the next route activation.
     *
     * Delegation is the contract: `setActiveWatchdogPlaylist` owns the
     * start/stop/repoint logic, this only feeds it the fresh row.
     */
    refreshActiveWatchdogPlaylist(playlist: Playlist): void {
        if (!this.watchdog.isActivePlaylist(playlist._id)) {
            return;
        }

        this.setActiveWatchdogPlaylist(playlist);
    }

    /**
     * Adopts a session another layer already negotiated — today the endpoint
     * discovery run behind a lazy repair, whose classification handshake and
     * `get_profile` produced both a token and the portal's cadence.
     *
     * Caching the token alone (as the repair used to) leaves the retry
     * satisfied and no authentication path ever applies the profile outcome,
     * so a freshly repaired playlist would keep pinging on the default
     * cadence until the token failed or the app restarted.
     *
     * `identitySource` must describe the REPAIRED configuration: the session
     * belongs to the endpoint it was negotiated against.
     */
    adoptDiscoveredSession(
        playlistId: string,
        identitySource: Playlist,
        session: {
            token: string;
            watchdogTimeoutSeconds?: number;
            timeslotSeconds?: number;
        }
    ): void {
        const fingerprint =
            this.editedSessions.markAuthoritative(identitySource);
        const timing = this.sessionStore.applyAuthenticationOutcome(
            playlistId,
            {
                token: session.token,
                reusedStoredToken: false,
                watchdogTimeoutSeconds: session.watchdogTimeoutSeconds,
                timeslotSeconds: session.timeslotSeconds,
            },
            {
                token: identitySource.stalkerToken,
                identityFingerprint: identitySource.stalkerSessionIdentity,
                watchdogTimeoutSeconds: identitySource.stalkerWatchdogTimeout,
                timeslotSeconds: identitySource.stalkerTimeslot,
            },
            fingerprint,
            this.watchdog
        );
        this.setCachedToken(playlistId, session.token, identitySource, timing);
    }

    /** Retires a full-portal session after discovery proves a simple portal. */
    adoptDiscoveredSimplePortal(identitySource: Playlist): void {
        this.editedSessions.markAuthoritative(identitySource);
        this.tokens.clear(
            stalkerPortalKey(identitySource),
            runtimeSessionFingerprint(identitySource)
        );
        this.clearCachedToken(identitySource._id);
    }

    /**
     * Reserves the playlist for Edit and drains authentication that began
     * before discovery. The opaque fence keeps new authentication out until
     * the result is either cancelled or atomically persisted.
     */
    beginEditDiscovery(
        playlist: Playlist,
        sourcePlaylist: Playlist = playlist,
        beforeCrossContextReservation: Promise<void> = Promise.resolve()
    ): Promise<StalkerEditFence> {
        return this.editedSessions.beginEdit(
            playlist,
            sourcePlaylist,
            beforeCrossContextReservation
        );
    }

    /**
     * Blocks new runtime authentication while lazy repair probes this
     * playlist, and snapshots authentication that was already in flight so
     * repair can drain it before issuing its own profile request.
     */
    beginPortalRepairDiscovery(
        playlist: PlaylistMeta
    ): StalkerPortalRepairDiscoveryFence {
        return this.portalRepairDiscoveries.begin(playlist);
    }

    /** Releases the exact lazy-repair authentication owner. */
    completePortalRepairDiscovery(
        fence: StalkerPortalRepairDiscoveryFence
    ): void {
        this.portalRepairDiscoveries.complete(fence);
    }

    /** Releases a discovery reservation whose result will not be saved. */
    cancelEditDiscovery(fence: StalkerEditFence): void {
        this.editedSessions.cancelEdit(fence);
    }

    /**
     * Installs the session produced by explicit Edit discovery. The new
     * fingerprint becomes authoritative only after the atomic row write.
     */
    replaceSessionAfterEdit(
        playlist: Playlist,
        fence: StalkerEditFence,
        options: { preserveCurrentMetadata?: boolean } = {}
    ): Promise<Playlist> {
        return this.editedSessions.replace(playlist, fence, options);
    }

    /**
     * Ensures a valid token exists for a playlist, performing auth if needed.
     * A previously persisted token is re-presented in the handshake first —
     * while it is still the MAC's session token the portal returns it
     * unchanged and the `get_profile` round trip is skipped entirely.
     * Returns the token to use for requests, and the serial number to store.
     */
    async ensureToken(
        playlist: Playlist,
        options: StalkerRequestOptions = {}
    ): Promise<{ token: string | null; serialNumber?: string }> {
        const fingerprint = await this.editedSessions.guard(playlist);
        const fullPortal = isFullStalkerPortalPlaylist(playlist);
        // A token-free row waits for its own repair, but not for a sibling's
        // portal-wide authentication reservation.
        const pendingRepair =
            this.portalRepairDiscoveries.waitIfPlaylistPending(playlist._id) ??
            (fullPortal
                ? this.portalRepairDiscoveries.waitIfPending(playlist)
                : undefined);
        if (pendingRepair) {
            await pendingRepair;
            return this.ensureToken(playlist, options);
        }

        // If not a full stalker portal, no token needed
        if (!fullPortal) {
            this.clearCachedToken(playlist._id);
            return { token: null };
        }

        const identity = getStalkerPortalIdentityFromPlaylist(playlist);
        const portalKey = stalkerPortalKey(playlist);
        const runtimeFingerprint = runtimeSessionFingerprint(playlist);
        this.editedSessions.assertCurrent(playlist, fingerprint);
        this.tokens.bind(playlist._id, portalKey, runtimeFingerprint);
        const pendingEntry = this.tokens.getPending(portalKey);
        let session = this.tokens.get(portalKey, runtimeFingerprint);
        if (pendingEntry) {
            if (pendingEntry.identityFingerprint === runtimeFingerprint) {
                this.logger.debug('Waiting for pending authentication...');
                try {
                    session = await pendingEntry.promise;
                } catch (error) {
                    if (
                        pendingEntry.playlistId !== playlist._id &&
                        error instanceof StalkerStalePlaylistError
                    ) {
                        return this.ensureToken(playlist, options);
                    }
                    throw error;
                }
                this.portalRepairDiscoveries.assertAvailable(playlist._id);
                this.editedSessions.assertCurrent(playlist, fingerprint);
            } else {
                // A competing handshake could strand the in-flight session
                // with a dead token even though this identity can't reuse it.
                this.logger.debug(
                    'Waiting out an authentication for a different identity...'
                );
                await pendingEntry.promise.catch(() => undefined);
                return this.ensureToken(playlist, options);
            }
        }

        if (session) {
            if (session.timing) {
                this.watchdog.applyProfileTiming(playlist._id, session.timing);
            }
            return {
                token: session.token,
                serialNumber: identity.serialNumber,
            };
        }

        if (!playlist.portalUrl || !playlist.macAddress) {
            this.logger.error('Missing portal URL or MAC address');
            throw new Error('Portal URL and MAC address are required');
        }
        const portalUrl = playlist.portalUrl;
        const macAddress = playlist.macAddress;

        const { token } = await this.tokens.authenticate(
            portalKey,
            playlist._id,
            runtimeFingerprint,
            async () => {
                // The PERSISTED session is bound to the endpoint too: a
                // playlist repointed at another host must not re-present the
                // previous portal's token to it.
                const stored = await this.sessionStore.read(
                    playlist,
                    fingerprint
                );
                // Repair may have claimed the playlist while the persisted
                // session read yielded. Its fence will drain this published
                // slot; abort before putting another get_profile on the wire.
                this.portalRepairDiscoveries.assertAvailable(playlist._id);
                const result = await this.authenticate(
                    portalUrl,
                    macAddress,
                    identity,
                    {
                        ...(options.silent ? { silent: true } : {}),
                        storedToken: stored.token,
                        credentials: {
                            username: playlist.username,
                            password: playlist.password,
                        },
                        // Only skip the profile once the cadence is known. A
                        // playlist stored before the cadence was persisted
                        // has a reusable token and no cadence, and skipping
                        // would strand it on the 120 s default forever — the
                        // profile is the only thing that could teach it. One
                        // request, once; every later start skips.
                        skipProfileWhenReused:
                            stored.watchdogTimeoutSeconds !== undefined,
                    }
                );
                this.portalRepairDiscoveries.assertAvailable(playlist._id);
                this.editedSessions.assertCurrent(playlist, fingerprint);
                const timing = this.sessionStore.applyAuthenticationOutcome(
                    playlist._id,
                    result,
                    stored,
                    fingerprint,
                    this.watchdog
                );
                return this.tokens.set(
                    portalKey,
                    { token: result.token, timing },
                    runtimeFingerprint
                );
            }
        );
        return { token, serialNumber: identity.serialNumber };
    }

    /**
     * Re-runs handshake + get_profile to read the portal's current account
     * block, sharing `ensureToken()`'s per-portal serialization.
     *
     * A handshake invalidates the previous token on strict portals, so two
     * overlapping ones leave whichever finishes first holding a dead token.
     * Waiting for any in-flight authentication (and registering this one so
     * later callers wait for it) keeps handshakes sequential; the resulting
     * token replaces the cached one, so catalog and playback requests keep
     * working afterwards.
     */
    async refreshAccountProfile(
        playlist: Playlist
    ): Promise<StalkerProfileResponse['js']['account_info']> {
        if (!playlist.portalUrl || !playlist.macAddress) {
            throw new Error('Portal URL and MAC address are required');
        }

        const portalUrl = playlist.portalUrl;
        const macAddress = playlist.macAddress;
        const identity = getStalkerPortalIdentityFromPlaylist(playlist);
        const portalKey = stalkerPortalKey(playlist);
        const fingerprint = await this.editedSessions.guard(playlist);

        // Claim the portal slot. Re-check after every await: one
        // settled promise releases every waiter at once, so a single
        // pre-check would let them all start competing handshakes.
        for (
            let inFlight = this.portalRepairDiscoveries.authenticationBlocker(
                playlist,
                portalKey
            );
            inFlight;
            inFlight = this.portalRepairDiscoveries.authenticationBlocker(
                playlist,
                portalKey
            )
        ) {
            this.logger.debug('Waiting for pending authentication...');
            // A failed pending auth must not abort the refresh; this call
            // performs its own handshake either way.
            await inFlight.catch(() => undefined);
        }
        this.portalRepairDiscoveries.assertAvailable(playlist._id);
        this.editedSessions.assertCurrent(playlist, fingerprint);

        const runtimeFingerprint = runtimeSessionFingerprint(playlist);
        this.tokens.bind(playlist._id, portalKey, runtimeFingerprint);
        const session = await this.tokens.authenticate(
            portalKey,
            playlist._id,
            runtimeFingerprint,
            async () => {
                const result = await this.authenticate(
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
                this.portalRepairDiscoveries.assertAvailable(playlist._id);
                this.editedSessions.assertCurrent(playlist, fingerprint);
                // This path always ran a real get_profile, so the decoded cadence
                // is authoritative; the previous values are only the write-back
                // comparison baseline.
                const timing = this.sessionStore.applyAuthenticationOutcome(
                    playlist._id,
                    result,
                    {
                        token: playlist.stalkerToken,
                        identityFingerprint: playlist.stalkerSessionIdentity,
                        watchdogTimeoutSeconds: playlist.stalkerWatchdogTimeout,
                        timeslotSeconds: playlist.stalkerTimeslot,
                    },
                    fingerprint,
                    this.watchdog
                );
                this.tokens.set(
                    portalKey,
                    { token: result.token, timing },
                    runtimeFingerprint
                );
                return {
                    token: result.token,
                    timing,
                    accountInfo: result.accountInfo,
                };
            }
        );
        return session.accountInfo;
    }

    /**
     * Wrapper for making stalker requests with automatic token handling and retry on auth failure
     * This should be used by all stalker API calls to ensure proper auth handling
     */
    async makeAuthenticatedRequest<T>(
        playlist: Playlist,
        params: Record<string, string | number>,
        retryOnAuthFailure = true,
        options: StalkerRequestOptions = {}
    ): Promise<T> {
        return this.requestClient.request<T>(
            playlist,
            params,
            retryOnAuthFailure,
            options
        );
    }
}
