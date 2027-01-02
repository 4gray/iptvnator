import { useEffect, useRef } from 'preact/hooks';
import {
    ActivityResumeLibrary,
    ResumeSourceWarmup,
    warmableResumeSource,
    activityReadEnabled,
    activitySourceSetKey,
    libraryCredentialKey,
    validResumePrefetchGrant,
} from '@iptvnator/tv/data-access';
import type { UserData } from '@iptvnator/tv/util';

/** Move the ordinary native nonpersonal playlist GET into cold profile discovery.
 * The profile picker never waits for it, and it contains no activity or consent data. */
export function useResumeSourceWarmup(
    data: UserData,
    storageReady: boolean,
    discovering: boolean,
    selectedReady: boolean
) {
    const warm = useRef<ResumeSourceWarmup>();
    const initialDiscovery = useRef(discovering);
    initialDiscovery.current = discovering;
    const source = warmableResumeSource(data);
    const grant = validResumePrefetchGrant(data.library);
    useEffect(() => {
        if (
            !storageReady ||
            !initialDiscovery.current ||
            !source ||
            !data.library
        )
            return;
        const library = data.library;
        const client = new ActivityResumeLibrary(
            library.url,
            library.token,
            library.instanceId,
            library.access
        );
        // The old native transport always performs the current identity check.
        // Browser routes do not use this early metadata path.
        if (!client.canReuseNativeMetadata()) return;
        const owner = new ResumeSourceWarmup(data, source, client);
        warm.current = owner;
        return () => {
            owner.discard();
            if (warm.current === owner) warm.current = undefined;
        };
    }, [
        storageReady,
        data.library?.url,
        data.library?.instanceId,
        libraryCredentialKey(data.library),
        grant?.generation,
        activitySourceSetKey(source ? [source] : []),
    ]);
    useEffect(() => {
        if (selectedReady && !activityReadEnabled(data)) {
            warm.current?.discard();
            warm.current = undefined;
        }
    }, [selectedReady, data.activityReadConsent?.generation]);
    return warm;
}
