/**
 * The decoded query of a provider gateway request: Express's `req.query`, an
 * object built from `URLSearchParams`, or a client's own parameter map. A
 * repeated key may arrive as an array; values that are not strings are
 * ignored.
 */
export type ProviderQuery = Readonly<Record<string, unknown>>;

/**
 * The trimmed string value of `key`. An array contributes its first element;
 * a missing, empty or non-string value yields `undefined`.
 */
export function providerQueryValue(
    query: ProviderQuery,
    key: string
): string | undefined {
    return normalizeQueryValue(firstValue(query[key]));
}

/**
 * Every key outside `excludedKeys` whose value normalizes like
 * {@link providerQueryValue} to a non-empty string, in the query's key order.
 * The order is the provider-facing order of the forwarded parameters.
 */
export function providerQueryParams(
    query: ProviderQuery,
    excludedKeys: readonly string[]
): Record<string, string> {
    const params: Record<string, string> = {};
    for (const key of Object.keys(query)) {
        if (excludedKeys.includes(key)) {
            continue;
        }
        const value = normalizeQueryValue(firstValue(query[key]));
        if (value) {
            params[key] = value;
        }
    }
    return params;
}

function firstValue(value: unknown): unknown {
    return Array.isArray(value) ? value[0] : value;
}

function normalizeQueryValue(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }
    const normalized = value.trim();
    return normalized.length > 0 ? normalized : undefined;
}
