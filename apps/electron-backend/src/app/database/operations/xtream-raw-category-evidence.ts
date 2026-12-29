/** Numeric storage is legacy compatibility only; never infer a raw identity from it. */
export function rawCategoryEvidence(value: unknown): string | null {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const raw = String(value);
    return /^\d{1,128}$/.test(raw) && Number.isSafeInteger(Number(raw))
        ? raw
        : null;
}
