import { useEffect, useRef, useState } from 'preact/hooks';
import { BackendUnavailableMonitor } from '@iptvnator/tv/util';

export function useBackendUnavailable(options: {
    enabled: boolean;
    connecting: boolean;
    backendConnected: boolean;
    providerReady: boolean;
    server: string;
    retry: () => void;
}) {
    const [, publish] = useState(0);
    const retry = useRef(options.retry);
    retry.current = options.retry;
    const monitor = useRef<BackendUnavailableMonitor>();
    if (!monitor.current)
        monitor.current = new BackendUnavailableMonitor({
            publish: () => publish((n) => n + 1),
            retry: () => retry.current(),
        });
    useEffect(() => {
        monitor.current!.update({
            enabled: options.enabled,
            connecting: options.connecting,
            backendConnected: options.backendConnected,
            providerReady: options.providerReady,
            server: options.server,
        });
    }, [
        options.enabled,
        options.connecting,
        options.backendConnected,
        options.providerReady,
        options.server,
    ]);
    useEffect(() => () => monitor.current!.dispose(), []);
    return {
        error: monitor.current.error,
        tryAgain: () => monitor.current!.tryAgain(),
    };
}
