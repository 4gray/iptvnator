import {
    activePersonalScope,
    capturePersonalScopeGuard,
} from '@iptvnator/services/profiles/active-scope';
import { ActivitySupersededError } from '@iptvnator/services/activity-sync';
import type { IXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import { ActivityPositionAdapter } from './activity-position-adapter';
import { activityEnabled } from './activity-consent';
import { readActivityConsent } from './activity-consent-state';
import { ProfileStateUnavailableError } from '@iptvnator/services/profiles/active-scope';

const READ_EMPTY: Readonly<Record<string, unknown>> = {
    getPlaybackPosition: null,
    getSeriesPlaybackPositions: [],
    getAllPlaybackPositions: [],
    getRecentPlaybackPositions: [],
};

/** Reads are empty and writes refused: a profile's progress needs its own activity sync. */
export function personalPositionsUnavailable(method: string): unknown {
    if (method in READ_EMPTY) return READ_EMPTY[method];
    throw new ProfileStateUnavailableError();
}

/** Keep disabled named-profile reads on their local projection; never use household fallbacks. */
export async function invokeActivityPositions(
    raw: IXtreamDataSource,
    method: string,
    args: unknown[],
    owner: {
        foreign: boolean;
        supportsStorage: boolean;
        adapter(): ActivityPositionAdapter;
        supersede(): void;
        localOnly: boolean;
        failed(): void;
    }
): Promise<unknown> {
    if (owner.foreign)
        throw new ActivitySupersededError('The profile has changed');
    if (
        !activityEnabled() &&
        ActivityPositionAdapter.handles(method) &&
        activePersonalScope() !== 'shared'
    ) {
        if (
            method.startsWith('get') &&
            readActivityConsent() &&
            owner.supportsStorage
        ) {
            const requireProfile = capturePersonalScopeGuard();
            const positions = await owner
                .adapter()
                .invoke(raw, method, args, true);
            requireProfile();
            return positions;
        }
        return personalPositionsUnavailable(method);
    }
    if (!activityEnabled() || !ActivityPositionAdapter.handles(method)) {
        owner.supersede();
        return Reflect.get(raw, method).apply(raw, args);
    }
    try {
        return await owner.adapter().invoke(raw, method, args, owner.localOnly);
    } catch (error) {
        if (!(error instanceof ActivitySupersededError)) owner.failed();
        throw error;
    }
}
