import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { installImeGuard, installRemote, restoreFocus } from '@iptvnator/tv/ui';
import { TvApp as TvSessionApp } from './app';
import type { TvBuildInfo } from './about';
import { useProfileSession } from './profile-session';
import { ProfilePicker } from './profile-picker';
import { CloudflarePairingDialog } from './cloudflare-pairing-dialog';
import type { TvAccessSession } from '@iptvnator/tv/util';

/** The active TV view is keyed by scope; the persisted repository never remounts. */
export function TvApp({
    buildInfo,
    onStartupReady,
}: {
    buildInfo: TvBuildInfo;
    onStartupReady?: () => void;
}) {
    const session = useProfileSession(
        buildInfo.serverClient ? buildInfo.appId : undefined
    );
    const [recovery, setRecovery] = useState<TvAccessSession>();
    const recoveryReady = !!(
        session.storageError ||
        session.listFailed ||
        recovery
    );
    const startupReady =
        session.renderView ||
        recoveryReady ||
        (session.startupLocked && (!session.listing || !!session.profiles));
    useLayoutEffect(() => {
        if (session.renderView) return;
        const removeIme = installImeGuard();
        const removeRemote = installRemote(
            session.closePicker,
            () => false,
            () => undefined
        );
        return () => {
            removeIme();
            removeRemote();
        };
    }, [session.renderView]);
    useLayoutEffect(() => {
        if (startupReady) onStartupReady?.();
    }, [startupReady, onStartupReady]);
    useEffect(() => {
        if (session.startupLocked && !session.pickerOpen)
            restoreFocus('profile:open');
    }, [session.startupLocked, session.pickerOpen]);
    return (
        <>
            {session.renderView ? (
                <TvSessionApp
                    key={session.viewKey}
                    buildInfo={buildInfo}
                    session={session}
                />
            ) : (
                <div class={`tv-app profile-landing ${session.data.layout}`}>
                    <section
                        class="source-form storage-recovery"
                        aria-label="Saved TV data"
                    >
                        <h1>IPTVnator TV</h1>
                        {session.storageError ? (
                            <>
                                <p role="alert">{session.storageError}</p>
                                <button
                                    autoFocus
                                    onClick={() => void session.retryStorage()}
                                >
                                    Retry reading saved data
                                </button>
                            </>
                        ) : session.startupLocked &&
                          !session.prefetchPreparing ? (
                            <button
                                data-focus="profile:open"
                                onClick={session.openPicker}
                            >
                                Choose profile
                            </button>
                        ) : (
                            <p role="status">
                                {session.storageReady
                                    ? 'Checking saved TV library.'
                                    : 'Loading saved TV data.'}
                            </p>
                        )}
                    </section>
                </div>
            )}
            {recovery ? (
                <CloudflarePairingDialog
                    url={recovery.origin}
                    previous={recovery}
                    close={() => setRecovery(undefined)}
                    connect={(next, signal) =>
                        session.reauthorize(recovery, next, signal)
                    }
                />
            ) : session.pickerOpen && !session.prefetchPreparing ? (
                <ProfilePicker
                    session={session}
                    recover={
                        session.reauthorizationRequired &&
                        session.data.library?.access
                            ? () => setRecovery(session.data.library!.access!)
                            : undefined
                    }
                />
            ) : null}
        </>
    );
}
