import {
    favoriteSourceContext,
    identity,
    type Media,
    type UserData,
} from './index';
import { isStalkerRadioItem } from '@iptvnator/shared/interfaces';

export function availableChannel(item: Media, data: UserData) {
    return item.kind === 'live'
        ? data.sources.find(
              (source) =>
                  source.id === item.sourceId &&
                  (!source.libraryId ||
                      typeof item.raw.sharedFavoriteIncarnation !== 'string' ||
                      favoriteSourceContext(data, source.libraryId)
                          ?.sourceIncarnation ===
                          item.raw.sharedFavoriteIncarnation) &&
                  (item.viewingBaseId ?? item.id) ===
                      identity(
                          source,
                          'live',
                          source.provider === 'stalker'
                              ? `${isStalkerRadioItem(item.raw) ? 'radio' : 'live'}:${item.providerId}`
                              : item.providerId
                      )
          )
        : undefined;
}

/** History is already confirmed by the player; deriving this rail never writes it. */
export function recentChannels(data: UserData): Media[] {
    const seen = new Set<string>();
    return data.history
        .map((progress, ordinal) => ({ progress, ordinal }))
        .filter(({ progress }) => availableChannel(progress.item, data))
        .sort(
            (a, b) =>
                b.progress.updated - a.progress.updated || a.ordinal - b.ordinal
        )
        .filter(({ progress }) => {
            if (seen.has(progress.item.id)) return false;
            seen.add(progress.item.id);
            return true;
        })
        .slice(0, 12)
        .map(({ progress }) => progress.item);
}
