import type { AppDatabase } from './database.types';

// A catalogue handle selected just before activation can see the emptied
// tables halfway through a lookup. Retry the whole read once on the new file.
export async function readAcrossGuideMove<T>(
    current: () => Promise<AppDatabase>,
    read: () => Promise<T>
): Promise<T> {
    const before = await current();
    const result = await read();
    return before === (await current()) ? result : read();
}
