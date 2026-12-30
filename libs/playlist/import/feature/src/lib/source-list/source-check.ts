import { inject } from '@angular/core';
import { DataService } from '@iptvnator/services';
import { PortalStatusService } from '@iptvnator/services/portal-status';
import { XtreamConnectionTestService } from '@iptvnator/services/xtream-connection-test';
import {
    asStalkerPortalError,
    buildStalkerEndpointCandidates,
    legacyTransformStalkerPortalUrl,
    normalizeStalkerPortalIdentity,
    normalizeStalkerPortalInputUrl,
    parseStalkerDate,
    StalkerPortalDiscoveryService,
} from '@iptvnator/portal/stalker/data-access';
import {
    createRandomId,
    isFullStalkerPortalUrl,
    normalizeXtreamServerUrl,
    type Playlist,
    type ProviderImportCandidate,
    XTREAM_CONTENT_TYPES,
} from '@iptvnator/shared/interfaces';
import { applyPlaylistEpgImportPreference } from '@iptvnator/shared/m3u-utils';
import { importErrorKey } from '../add-playlist-dialog/url-playlist-import';
import {
    resolvedStalkerConnection,
    type StalkerImportConnection,
    stalkerImportFields,
} from '../stalker-portal-import/stalker-import-playlist';

/** What a check found out about one source of a pasted list. */
export interface SourceCheck {
    /** `warn`: the account answers but has run out. */
    verdict: 'ok' | 'warn' | 'fail';
    messageKey: string;
    params?: Record<string, unknown>;
    /** Shown in the user's locale as `{{date}}` / `{{count}}`. */
    dateSeconds?: number;
    count?: number;
    /** The source can be stored although it did not pass. */
    addable: boolean;
    /** Nobody answers at this address: its other accounts need no request. */
    silent?: boolean;
    /** The playlist or portal session the check already obtained. */
    found?: Partial<Playlist>;
}

export interface SourceCheckRun {
    result: Promise<SourceCheck>;
    /** Resolves once nothing of the check is left on the wire. */
    settled: Promise<unknown>;
}

const STATUS = 'HOME.SOURCE_LIST.STATUS.';
const XTREAM_BUDGET_MS = 10_000;
/** Portal discovery tries several addresses; a playlist may be large. */
const LONG_BUDGET_MS = 30_000;

const NO_ANSWER: SourceCheck = {
    verdict: 'fail',
    messageKey: STATUS + 'NO_ANSWER',
    addable: true,
};

/**
 * Checks sources of a pasted list and builds the playlists they are stored
 * as. It runs the services behind the single-source forms, so a source from a
 * list is judged and saved the way it would be on its own; there is no form
 * to mount here, because many sources are checked at once.
 */
export function createSourceChecks() {
    const xtreamTest = inject(XtreamConnectionTestService);
    const portalStatus = inject(PortalStatusService);
    const discovery = inject(StalkerPortalDiscoveryService);
    const data = inject(DataService);

    async function checkXtream(
        candidate: ProviderImportCandidate,
        signal: AbortSignal
    ): Promise<SourceCheck> {
        const { serverUrl = '', username = '', password = '' } = candidate;
        // Same rule as the paste view: no silent downgrade to HTTP.
        const { status, failure } = await xtreamTest.test(
            { serverUrl, username, password },
            () => !signal.aborted,
            false
        );
        const fail = (key: string, more?: Partial<SourceCheck>) => ({
            verdict: 'fail' as const,
            messageKey: STATUS + key,
            addable: true,
            ...more,
        });
        if (status === 'inactive') return fail('LOGIN_REJECTED');
        if (status === 'unavailable') {
            switch (failure?.kind) {
                case 'connection':
                    return { ...NO_ANSWER, silent: true };
                case 'tls':
                    return fail('TLS');
                case 'http':
                    return failure.status === 401 || failure.status === 403
                        ? fail('LOGIN_REJECTED')
                        : fail('HTTP', { params: { status: failure.status } });
                default:
                    return fail('NO_ACCOUNT');
            }
        }
        // The test has just filled this cache, so no request goes out.
        const { expiresAtSeconds } =
            await portalStatus.checkPortalStatusDetails(
                serverUrl,
                username,
                password
            );
        return accountCheck(status === 'expired', expiresAtSeconds, 'ACTIVE');
    }

    async function checkStalker(
        candidate: ProviderImportCandidate,
        signal: AbortSignal
    ): Promise<{ check: SourceCheck; settled?: Promise<void> }> {
        const outcome = await discovery.discover(
            candidate.portalUrl ?? '',
            candidate.macAddress ?? '',
            identityOf(candidate),
            {
                signal,
                credentials: {
                    username: candidate.username ?? '',
                    password: candidate.password ?? '',
                },
            }
        );
        if (outcome.status === 'unreachable')
            return { check: { ...NO_ANSWER, silent: true } };
        if (outcome.status === 'auth-rejected') {
            const kind = asStalkerPortalError(outcome.error)?.kind;
            return {
                check: {
                    verdict: 'fail',
                    messageKey:
                        STATUS +
                        (kind === 'login-required'
                            ? 'LOGIN_NEEDED'
                            : kind === 'login-rejected'
                              ? 'LOGIN_REJECTED'
                              : 'MAC_REJECTED'),
                    // Discovery's contract: a refusal is never stored.
                    addable: false,
                },
                settled: outcome.abandonedInFlight
                    ? (outcome.abandonedAuthenticationSettled ??
                      new Promise<void>(() => undefined))
                    : undefined,
            };
        }
        const connection = resolvedStalkerConnection(outcome);
        const expiresAt = parseStalkerDate(
            connection.stalkerAccountInfo?.expireDate
        );
        return {
            check: {
                ...accountCheck(
                    !!expiresAt && expiresAt * 1000 < Date.now(),
                    expiresAt ?? null,
                    'PORTAL_OK'
                ),
                found: stalkerFields(candidate, connection),
            },
        };
    }

    async function checkM3u(
        candidate: ProviderImportCandidate,
        signal: AbortSignal
    ): Promise<SourceCheck> {
        // Without its content there is no playlist to store.
        const fail = (messageKey: string): SourceCheck => ({
            verdict: 'fail',
            messageKey,
            addable: false,
        });
        try {
            const found = await data.fetchPlaylistDefinition(
                candidate.url ?? '',
                undefined,
                { signal }
            );
            const count = found.count ?? 0;
            if (count === 0) return fail(STATUS + 'NO_CHANNELS');
            return {
                verdict: 'ok',
                messageKey:
                    count === 1
                        ? 'WORKSPACE.SOURCES.ROW.CHANNELS_ONE'
                        : 'HOME.PLAYLISTS.CHANNELS_COUNT',
                count,
                addable: true,
                found,
            };
        } catch (error) {
            const status = /ERROR_(\d{3})$/.exec(importErrorKey(error))?.[1];
            return status
                ? { ...fail(STATUS + 'HTTP'), params: { status } }
                : fail(STATUS + 'NO_ANSWER');
        }
    }

    /** Runs one check within its time budget; `signal` stops it early. */
    function check(
        candidate: ProviderImportCandidate,
        signal: AbortSignal
    ): SourceCheckRun {
        const budget = new AbortController();
        const stop = () => budget.abort();
        signal.addEventListener('abort', stop, { once: true });
        const addable = candidate.kind !== 'm3u-url';
        const work = (async () => {
            switch (candidate.kind) {
                case 'xtream':
                    return {
                        check: await checkXtream(candidate, budget.signal),
                    };
                case 'stalker':
                    return checkStalker(candidate, budget.signal);
                default:
                    return { check: await checkM3u(candidate, budget.signal) };
            }
        })().catch(() => ({
            check: { ...NO_ANSWER, addable },
            settled: undefined,
        }));

        let timer: ReturnType<typeof setTimeout>;
        const timeout = new Promise<SourceCheck>((resolve) => {
            timer = setTimeout(
                () => {
                    budget.abort();
                    resolve({
                        ...NO_ANSWER,
                        addable,
                        silent: candidate.kind !== 'm3u-url',
                    });
                },
                candidate.kind === 'xtream' ? XTREAM_BUDGET_MS : LONG_BUDGET_MS
            );
        });
        const result = Promise.race([
            work.then((done) => done.check),
            timeout,
        ]).finally(() => {
            clearTimeout(timer);
            signal.removeEventListener('abort', stop);
        });
        return { result, settled: work.then((done) => done.settled) };
    }

    /** Null when the source cannot be stored on what is known about it. */
    function playlistFor(
        candidate: ProviderImportCandidate,
        found: Partial<Playlist> | undefined,
        autoImportEpg: boolean
    ): Playlist | null {
        const title = candidate.suggestedTitle ?? '';
        const base = {
            _id: createRandomId(),
            title,
            importDate: new Date().toISOString(),
        };
        switch (candidate.kind) {
            case 'xtream':
                return {
                    ...base,
                    serverUrl: normalizeXtreamServerUrl(
                        candidate.serverUrl ?? ''
                    ),
                    username: candidate.username,
                    password: candidate.password,
                    xtreamContentTypes: [...XTREAM_CONTENT_TYPES],
                } as Playlist;
            case 'stalker':
                return {
                    ...base,
                    ...(found ??
                        stalkerFields(
                            candidate,
                            unverifiedStalkerConnection(candidate)
                        )),
                } as Playlist;
            case 'm3u-url':
                return found
                    ? ({
                          ...applyPlaylistEpgImportPreference(
                              found as Playlist,
                              autoImportEpg
                          ),
                          title,
                          filename: title,
                      } as Playlist)
                    : null;
            default:
                return null;
        }
    }

    return { check, playlistFor };
}

function accountCheck(
    expired: boolean,
    expiresAt: number | null,
    openEnded: 'ACTIVE' | 'PORTAL_OK'
): SourceCheck {
    const dated = expiresAt ? { dateSeconds: expiresAt } : {};
    if (expired)
        return {
            verdict: 'warn',
            messageKey: expiresAt
                ? STATUS + 'EXPIRED_ON'
                : 'WORKSPACE.SOURCES.ROW.EXPIRED',
            addable: true,
            ...dated,
        };
    // The server's word counts, not a date it has left in the past.
    const until = expiresAt && expiresAt * 1000 > Date.now() ? dated : null;
    return {
        verdict: 'ok',
        messageKey: STATUS + (until ? 'ACTIVE_UNTIL' : openEnded),
        addable: true,
        ...until,
    };
}

function identityOf(candidate: ProviderImportCandidate) {
    return normalizeStalkerPortalIdentity({
        serialNumber: candidate.serialNumber,
        deviceId1: candidate.deviceId1,
        deviceId2: candidate.deviceId2,
        signature1: candidate.signature1,
        signature2: candidate.signature2,
    });
}

function stalkerFields(
    candidate: ProviderImportCandidate,
    connection: StalkerImportConnection
): Partial<Playlist> {
    return stalkerImportFields(connection, identityOf(candidate), {
        macAddress: candidate.macAddress ?? '',
        username: candidate.username ?? '',
        password: candidate.password ?? '',
    });
}

/**
 * The endpoint a portal most likely has, by the shape of its address: the
 * official one keeps `server/load.php`, a panel gets the legacy rewrite. The
 * portal repair probes again on the first real failure.
 */
function unverifiedStalkerConnection(
    candidate: ProviderImportCandidate
): StalkerImportConnection {
    const pasted = candidate.portalUrl ?? '';
    const url = normalizeStalkerPortalInputUrl(pasted) ?? pasted;
    if (!isFullStalkerPortalUrl(url))
        return {
            portalUrl: legacyTransformStalkerPortalUrl(url),
            isFullStalkerPortal: false,
        };
    return {
        portalUrl:
            buildStalkerEndpointCandidates(url).find((endpoint) =>
                endpoint.endsWith('/server/load.php')
            ) ?? url,
        isFullStalkerPortal: true,
    };
}
