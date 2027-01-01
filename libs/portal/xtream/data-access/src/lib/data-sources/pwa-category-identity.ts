import type { CategoryType, StreamType } from '../services/xtream-api.service';
import type { DbCategoryType } from './xtream-data-source.interface';
export function dbCategoryType(
    type: CategoryType | StreamType
): DbCategoryType {
    return type === 'vod' || type === 'movie' ? 'movies' : type;
}

/**
 * The lock store keys provider category ids as numbers (the lock editor
 * converts with `Number`), so a noncanonical provider id such as `"001"`
 * must be compared as `"1"`. Non-numeric and empty ids stay as they are.
 */
export function canonicalCategoryId(
    id: string | number | null | undefined
): string {
    const raw = String(id ?? '').trim();
    const numeric = Number(raw);
    return raw !== '' && Number.isFinite(numeric) ? String(numeric) : raw;
}
