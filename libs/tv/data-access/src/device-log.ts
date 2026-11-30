import { scrubLogText } from '@iptvnator/tv/util';
import { ProviderRequestError } from './gateway';
import { deviceServiceLocator } from './provider-gateway';
import { isTvLogEntry, type TvLogEntry } from './tv-log';

/** The TV service's recent events, for Diagnostics; empty where no service exists. */
export async function readDeviceServiceLog(
    signal: AbortSignal
): Promise<TvLogEntry[]> {
    const locator = deviceServiceLocator();
    if (!locator) return [];
    const service = await locator.locate(signal);
    const response = await fetch(`${service.url}/log`, {
        headers: { Authorization: `Bearer ${service.token}` },
        redirect: 'error',
        signal,
    });
    if (!response.ok) throw new ProviderRequestError(response.status);
    const body = (await response.json()) as { entries?: unknown } | null;
    return (Array.isArray(body?.entries) ? body.entries : [])
        .map((entry: unknown) => ({
            ...(entry as TvLogEntry),
            area: 'service',
        }))
        .filter(isTvLogEntry)
        .map((entry) => ({ ...entry, text: scrubLogText(entry.text) }));
}
