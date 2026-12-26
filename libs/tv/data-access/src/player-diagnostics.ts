/** The stream's file type from its path, never the address itself. */
export function mediaType(url: string) {
    try {
        return (
            /\.([a-z0-9]{2,5})$/i
                .exec(new URL(url).pathname)?.[1]
                .toLowerCase() ?? 'no file type'
        );
    } catch {
        return 'unreadable address';
    }
}
/** Report a known media error name, never a provider-controlled error string. */
export function nativePlayErrorName(error: unknown) {
    const name = (error as { name?: unknown } | null)?.name;
    switch (name) {
        case 'AbortError':
        case 'NotAllowedError':
        case 'NotSupportedError':
        case 'SecurityError':
        case 'InvalidStateError':
        case 'NetworkError':
            return name;
        default:
            return 'MediaError';
    }
}
