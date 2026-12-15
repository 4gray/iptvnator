import { PROVIDER_GATEWAY_TOKEN_REJECTED } from '@iptvnator/shared/interfaces/provider-gateway';
import { scrubLogText } from '@iptvnator/tv/util';
import { relocatable, type DeviceService } from './device-service';
import { ProviderRequestError } from './gateway';
import { deviceServiceLocator } from './provider-gateway';
import { isTvLogEntry, type TvLogEntry } from './tv-log';

async function serviceLog(
    service: DeviceService,
    signal: AbortSignal
): Promise<TvLogEntry[]> {
    const response = await fetch(`${service.url}/log`, {
        headers: { Authorization: `Bearer ${service.token}` },
        redirect: 'error',
        signal,
    });
    if (!response.ok) {
        const body =
            response.status === 401
                ? await response.json().catch(() => null)
                : null;
        throw new ProviderRequestError(
            response.status,
            false,
            false,
            body?.code === PROVIDER_GATEWAY_TOKEN_REJECTED.code
        );
    }
    const body = (await response.json()) as { entries?: unknown } | null;
    return (Array.isArray(body?.entries) ? body.entries : [])
        .map((entry: unknown) => ({
            ...(entry as TvLogEntry),
            area: 'service',
        }))
        .filter(isTvLogEntry)
        .map((entry) => ({ ...entry, text: scrubLogText(entry.text) }));
}

/** The TV service's recent events, for Diagnostics; empty where no service exists. */
export async function readDeviceServiceLog(
    signal: AbortSignal
): Promise<TvLogEntry[]> {
    const locator = deviceServiceLocator();
    if (!locator) return [];
    const service = await locator.locate(signal);
    try {
        return await serviceLog(service, signal);
    } catch (error) {
        // A service that stopped answering is located once more, as for
        // provider requests, so Refresh reads the service that replaced it.
        if (signal.aborted || !relocatable(error)) throw error;
        locator.invalidate(service);
        return serviceLog(await locator.locate(signal), signal);
    }
}
