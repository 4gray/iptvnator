import { useEffect, useRef } from 'preact/hooks';
import {
    activitySourceSetKey,
    libraryCredentialKey,
} from '@iptvnator/tv/data-access';
import type { LatestRequest } from '@iptvnator/tv/util';
import type { useUserData } from './user-data';

export function useActivityRefresh(
    user: ReturnType<typeof useUserData>,
    enabled: boolean,
    playing: boolean,
    lane: LatestRequest,
    setBusy: (busy: boolean) => void,
    refresh: (automatic?: boolean) => Promise<void>
) {
    const latest = useRef(refresh);
    latest.current = refresh;
    useEffect(() => {
        if (!user.storageReady || !enabled || playing) return;
        void latest.current(true);
        const visible = () => {
            if (document.visibilityState !== 'hidden')
                void latest.current(true);
        };
        const timer = setInterval(visible, 60000);
        document.addEventListener('visibilitychange', visible);
        const retire = () => {
            lane.cancel();
            setBusy(false);
        };
        user.viewSignal.addEventListener('abort', retire);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', visible);
            user.viewSignal.removeEventListener('abort', retire);
            lane.cancel();
            setBusy(false);
        };
    }, [
        user.storageReady,
        enabled,
        user.data.activityReadConsent?.generation,
        user.data.library?.url,
        user.data.library?.instanceId,
        libraryCredentialKey(user.data.library),
        activitySourceSetKey(user.data.sources),
        playing,
    ]);
}
