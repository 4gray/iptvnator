/** Numeric storage is legacy compatibility only; never infer a raw identity from it. */
export function rawCategoryEvidence(value: unknown): string | null {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const raw = String(value);
    return /^\d{1,128}$/.test(raw) && Number.isSafeInteger(Number(raw))
        ? raw
        : null;
}

export function uniqueRawCategoryEvidence(
    categories: readonly { category_id: string | number }[]
): Map<number, string | null> {
    const ids = new Map<number, string | null>();
    for (const category of categories) {
        const numeric = Number.parseInt(String(category.category_id), 10);
        if (Number.isNaN(numeric)) continue;
        const raw = rawCategoryEvidence(category.category_id);
        if (!ids.has(numeric)) ids.set(numeric, raw);
        else if (ids.get(numeric) !== raw) ids.set(numeric, null);
    }
    return ids;
}
