/** Retires queued imports as well as workers already parsing a removed URL. */
let nextGeneration = 0;
let globalGeneration = 0;
let globalClearGeneration = 0;
const generations = new Map<string, number>();
const clearGenerations = new Map<string, number>();
const requestedGenerations = new Map<string, number>();
const requests = new Map<string, symbol>();
export function epgSourceGeneration(url: string): number {
    return Math.max(globalGeneration, generations.get(url.trim()) ?? 0);
}
export function epgSourceClearGeneration(url: string): number {
    return Math.max(
        globalClearGeneration,
        clearGenerations.get(url.trim()) ?? 0
    );
}
export function epgSourceRequestedGeneration(url: string): number {
    return requestedGenerations.get(url.trim()) ?? 0;
}
export function requestEpgSource(url: string): number {
    const normalized = url.trim();
    const generation = epgSourceGeneration(normalized);
    requests.set(normalized, Symbol());
    requestedGenerations.set(normalized, generation);
    return generation;
}
export function retireEpgSource(
    url: string,
    options?: { cancelOnly?: boolean }
): void {
    const normalized = url.trim();
    const generation = ++nextGeneration;
    generations.set(normalized, generation);
    if (!options?.cancelOnly) {
        clearGenerations.set(normalized, generation);
    }
}
export function requestedEpgSources(): Map<string, symbol> {
    return new Map(requests);
}
export function forgetEpgSourceRequest(
    url: string,
    request: symbol | undefined
): void {
    // A request received during cleanup still needs reconciliation next time.
    if (requests.get(url.trim()) === request) requests.delete(url.trim());
}

/** Also fences freshness reads and batches that have not started a worker. */
export function retireAllEpgSources(): void {
    const generation = ++nextGeneration;
    globalGeneration = generation;
    globalClearGeneration = generation;
}
