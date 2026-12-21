import type { AppDatabase } from './database.types';

// A catalogue handle selected just before activation can see the emptied
// tables halfway through a lookup. Retry the whole read once on the new file.
export async function readAcrossGuideMove<T>(
    current: () => Promise<AppDatabase>,
    read: () => Promise<T>
): Promise<T> {
    // Let each query keep its own fallback or strict error policy.
    const probe = () => current().catch(() => undefined);
    const before = await probe();
    const result = await read();
    const after = before && (await probe());
    return after && before !== after ? read() : result;
}
