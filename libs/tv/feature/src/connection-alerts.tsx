export function ConnectionAlerts({
    backendError,
    retryBackend,
    openBackendSources,
    error,
    retryError,
    retryErrorLabel,
    dismissError,
    editSources,
}: {
    backendError: string;
    retryBackend: () => void;
    openBackendSources: () => void;
    error: string;
    retryError?: () => void;
    retryErrorLabel?: string;
    dismissError: () => void;
    editSources: () => void;
}) {
    return (
        <>
            {error ? (
                <div role="alert" class="error">
                    <span>{error}</span>
                    {retryError ? (
                        <button onClick={retryError}>{retryErrorLabel}</button>
                    ) : null}
                    <button onClick={dismissError}>Dismiss</button>
                    <button onClick={editSources}>Edit sources</button>
                </div>
            ) : null}
            {backendError ? (
                <div role="alert" class="error">
                    <span>{backendError}</span>
                    <button onClick={retryBackend}>Try again</button>
                    <button onClick={openBackendSources}>
                        Sources / Settings
                    </button>
                </div>
            ) : null}
        </>
    );
}
