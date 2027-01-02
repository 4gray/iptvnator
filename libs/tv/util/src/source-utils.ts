import type { Kind, Source } from './models';

export const identity = (source: Source, kind: Kind, id: unknown) =>
    JSON.stringify([source.id, source.provider, kind, String(id)]);

export function httpUrl(value: string): string {
    const url = new URL(value.trim());
    if (!/^https?:$/.test(url.protocol) || url.username || url.password)
        throw new Error(
            'Enter an HTTP or HTTPS URL without embedded login credentials.'
        );
    return url.href;
}

export function artwork(value: unknown): string | undefined {
    try {
        return typeof value === 'string' ? httpUrl(value) : undefined;
    } catch {
        return undefined;
    }
}
