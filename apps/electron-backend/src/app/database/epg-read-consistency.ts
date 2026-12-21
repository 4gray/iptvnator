import type { AppDatabase } from './database.types';

// A catalogue handle selected just before activation can see the emptied
// tables halfway through a lookup. Retry the whole read once on the new file.
export async function readAcrossGuideMove<T>(
    current: () => Promise<AppDatabase>,
    read: () => Promise<T>,
    rejectOnError = false
): Promise<T> {
    // Let each query keep its own fallback or strict error policy.
    const before = await current().catch(() => undefined);
    const result = await read();
    if (!before) return result;
    // An unverified empty result must not hide channels in the coverage filter.
    const after = await current().catch((error) => {
        if (rejectOnError) throw error;
        return before;
    });
    return before === after ? result : read();
}
