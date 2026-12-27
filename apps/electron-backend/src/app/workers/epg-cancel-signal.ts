export const EPG_CANCEL_SIGNAL_STATES = {
    Running: 0,
    CancelRequested: 1,
    Committing: 2,
} as const;

export function createEpgCancelSignal(): SharedArrayBuffer {
    return new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
}

export function getEpgCancelSignalView(
    workerData: unknown
): Int32Array | undefined {
    const signal = (workerData as { cancelSignal?: unknown } | undefined)
        ?.cancelSignal;
    return signal instanceof SharedArrayBuffer
        ? new Int32Array(signal)
        : undefined;
}
