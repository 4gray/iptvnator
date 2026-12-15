import { Injectable, inject } from '@angular/core';
import { DataService, withSourceProbe } from '@iptvnator/services';
import {
    accountHealth,
    isFullStalkerPortalPlaylist,
    PlaylistMeta,
    SourceHealthResult,
    SourceProbeContext,
    sourceHealthError,
    sourceHealthUnknown,
    isStalkerAuthFailureResponse,
} from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/portal/shared/util';
import {
    StalkerSessionService,
    getStalkerPortalIdentityFromPlaylist,
} from './stalker-session.service';
import { StalkerAuthApi } from './stalker-auth.api';
import { StalkerPortalRepairService } from './stalker-portal-repair.service';
import { parseStalkerDate } from './stalker-account-info.service';
import {
    executeStalkerRequest,
    toStalkerSessionPlaylist,
} from './stores/utils/stalker-request.utils';
import { classifyStalkerProbeResponse } from './stalker-portal-discovery.utils';

@Injectable({ providedIn: 'root' })
export class StalkerSourceHealthService {
    private readonly data = inject(DataService);
    private readonly session = inject(StalkerSessionService);
    private readonly portalRepair = inject(StalkerPortalRepairService);

    async check(
        source: PlaylistMeta,
        probe: SourceProbeContext,
        signal?: AbortSignal
    ): Promise<SourceHealthResult> {
        // Never starts a repair, but checks the mode a catalog repair proved:
        // the inventory can still hold the pre-repair row.
        const playlist = this.portalRepair.applyOverride(source);
        const dataService = withSourceProbe(this.data, probe, signal);
        const fullPortal = isFullStalkerPortalPlaylist(playlist);
        let response: { js?: Record<string, unknown> };
        if (fullPortal) {
            // Authentication is shared with playback. UI cancellation must not
            // abort or shorten its slot. Only this health consumer stops waiting.
            const session = await waitForSession(
                this.session.ensureToken(toStalkerSessionPlaylist(playlist)),
                probe.deadlineAt
            );
            if (Date.now() >= probe.deadlineAt)
                return sourceHealthUnknown('timeout');
            response = await new StalkerAuthApi(
                dataService,
                createLogger('SourceHealth')
            ).getProfile(
                playlist.portalUrl!,
                playlist.macAddress!,
                session.token!,
                getStalkerPortalIdentityFromPlaylist(playlist),
                ''
            );
            // Bare profile status is a protocol challenge, not account status.
            if (!response.js?.['id'] && !response.js?.['account_info'])
                return sourceHealthUnknown('auth');
        } else {
            try {
                response = await executeStalkerRequest(
                    { dataService, stalkerSession: this.session },
                    playlist,
                    {
                        type: 'account_info',
                        action: 'get_main_info',
                        JsHttpRequest: '1-xml',
                    }
                );
            } catch (error) {
                const failure = sourceHealthError(error);
                if (failure.state === 'inactive') return failure;
                if (failure.reason !== 'http') throw error;
                return this.checkCatalogReachability(playlist, dataService);
            }
        }
        if (isStalkerAuthFailureResponse(response))
            return { ...sourceHealthUnknown('auth'), state: 'inactive' };
        if (!response?.js || typeof response.js !== 'object')
            return fullPortal
                ? sourceHealthUnknown('invalid')
                : this.checkCatalogReachability(playlist, dataService);
        const nested = response.js['account_info'];
        const info =
            nested && typeof nested === 'object'
                ? (nested as Record<string, unknown>)
                : fullPortal
                  ? {}
                  : response.js;
        const expiry = parseStalkerDate(
            (info['expire_date'] ??
                info['end_date'] ??
                info['expire_billing_date']) as string | number | undefined
        );
        const status = info['status'];
        const health = accountHealth(
            status === 0 || status === '0'
                ? 'disabled'
                : status === 1 || status === '1'
                  ? 'active'
                  : status,
            expiry,
            Object.keys(info).length > 0 || Boolean(response.js['id'])
        );
        return !fullPortal && health.state === 'unavailable'
            ? this.checkCatalogReachability(playlist, dataService)
            : health;
    }

    private async checkCatalogReachability(
        playlist: PlaylistMeta,
        dataService: DataService
    ): Promise<SourceHealthResult> {
        const response = await executeStalkerRequest<unknown>(
            { dataService, stalkerSession: this.session },
            playlist,
            {
                type: 'itv',
                action: 'get_genres',
                JsHttpRequest: '1-xml',
            }
        );
        if (isStalkerAuthFailureResponse(response))
            return { ...sourceHealthUnknown('auth'), state: 'inactive' };
        switch (classifyStalkerProbeResponse(response)) {
            case 'data':
                return accountHealth('active');
            case 'auth-required':
                return sourceHealthUnknown('auth');
            default:
                return sourceHealthUnknown('invalid');
        }
    }
}

async function waitForSession<T>(
    request: Promise<T>,
    deadlineAt: number
): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            request,
            new Promise<never>((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error('Source probe timeout')),
                    Math.max(0, deadlineAt - Date.now())
                );
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}
