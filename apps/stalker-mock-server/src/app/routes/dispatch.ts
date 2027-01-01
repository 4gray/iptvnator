import { Request, Response } from 'express';
import { handleIssue1844 } from '../handlers/issue1844.fixture.js';
import { handleIssue1844Pagination } from '../handlers/issue1844-pagination.fixture.js';
import { handleFlatSeriesRange } from '../handlers/flat-series-range.fixture.js';
import { checkRequestAuthorization } from '../auth-store.js';
import { extractMac } from '../request-mac.js';
import { getScenario } from '../scenarios.js';
import { handleHandshake } from '../handlers/handshake.handler.js';
import { handleDoAuth } from '../handlers/do-auth.handler.js';
import { handleGetEvents } from '../handlers/get-events.handler.js';
import { handleGetProfile } from '../handlers/get-profile.handler.js';
import { handleGetAllChannels } from '../handlers/get-all-channels.handler.js';
import { handleGetCategories } from '../handlers/get-categories.handler.js';
import { handleGetOrderedList } from '../handlers/get-ordered-list.handler.js';
import { handleGetSeasons } from '../handlers/get-seasons.handler.js';
import { handleCreateLink } from '../handlers/create-link.handler.js';
import { handleFavorites } from '../handlers/favorites.handler.js';
import { handleGetEpgInfo } from '../handlers/get-epg-info.handler.js';
import { handleGetShortEpg } from '../handlers/get-short-epg.handler.js';
import { handleGetGenres } from '../handlers/get-genres.handler.js';
import { handleGetMainInfo } from '../handlers/get-main-info.handler.js';

export interface DispatchOptions {
    /**
     * Whether the endpoint enforces the Bearer token. The canonical
     * `/stalker_portal/server/load.php` path does (like a real portal); the
     * reseller-style `/portal.php` alias does not, which is what most panels in
     * the wild behave like and what the existing e2e suite relies on.
     */
    enforceAuth?: boolean;
}

/**
 * Answers a request that lacks a valid token, as the real middleware does:
 * HTTP 200 with a plain-text body (never 401/403), because it exits before the
 * JSON envelope is built. `emptyAuthFailure` scenarios always enforce the
 * token and send an empty body, like some reseller panels.
 */
function sentAuthFailure(
    req: Request,
    res: Response,
    enforceAuth: boolean
): boolean {
    const { emptyAuthFailure } = getScenario(extractMac(req));
    const authFailure = checkRequestAuthorization(
        req,
        enforceAuth || Boolean(emptyAuthFailure)
    );
    if (!authFailure) return false;
    res.status(200)
        .type('html')
        .send(emptyAuthFailure ? '' : authFailure);
    return true;
}

/**
 * Shared Stalker action dispatcher.
 * Used by the direct portal routes and the /stalker CORS proxy route.
 */
export default function dispatchPortalAction(
    req: Request,
    res: Response,
    options: DispatchOptions = {}
): void {
    const action = req.query['action'] as string;

    if (sentAuthFailure(req, res, options.enforceAuth ?? false)) return;

    if (handleIssue1844(req, res)) return;
    if (handleIssue1844Pagination(req, res)) return;
    if (handleFlatSeriesRange(req, res)) return;

    switch (action) {
        case 'handshake':
            handleHandshake(req, res);
            break;
        case 'get_profile':
            handleGetProfile(req, res, {
                // A real portal validates the MAC format by default; the
                // tolerant reseller alias does not.
                enforceMacFormat: options.enforceAuth ?? false,
            });
            break;
        case 'get_events':
            handleGetEvents(req, res);
            break;
        case 'do_auth':
            handleDoAuth(req, res);
            break;
        case 'get_main_info':
            handleGetMainInfo(req, res);
            break;
        case 'get_categories':
        case 'get_genres_vod':
        case 'get_genres_itv':
            handleGetCategories(req, res);
            break;
        case 'get_genres':
            handleGetGenres(req, res);
            break;
        case 'get_ordered_list':
            if (req.query['movie_id']) {
                handleGetSeasons(req, res);
            } else {
                handleGetOrderedList(req, res);
            }
            break;
        case 'get_all_channels':
            handleGetAllChannels(req, res);
            break;
        case 'create_link':
            handleCreateLink(req, res);
            break;
        case 'favorites':
            handleFavorites(req, res);
            break;
        case 'get_short_epg':
            handleGetShortEpg(req, res);
            break;
        case 'get_epg_info':
            handleGetEpgInfo(req, res);
            break;
        default:
            console.warn(`[portal] Unknown action: ${action}`);
            res.json({ js: { error: `Unknown action: ${action}` } });
    }
}
