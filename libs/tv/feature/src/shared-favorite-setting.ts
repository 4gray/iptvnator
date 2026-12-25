import { createRandomId } from '@iptvnator/shared/interfaces';
import { clearFavoriteIntents } from '@iptvnator/tv/data-access';
import type { UserData } from '@iptvnator/tv/util';

export function sharedFavoriteSetting(options: {
    owns: () => boolean;
    named: boolean;
    current: () => UserData;
    update: (change: (data: UserData) => UserData) => Promise<void>;
    cancel: () => void;
    upload: () => Promise<number>;
    sync: () => Promise<void>;
    error: (message: string) => void;
    status: (message: string) => void;
}) {
    return async (shared: boolean, upload = false) => {
        if (!options.owns()) return;
        try {
            if (!shared) {
                options.cancel();
                await options.update((d) => ({
                    ...d,
                    favoritesMode: 'local',
                    favoritesConsent: '',
                    sharedFavorites: clearFavoriteIntents(d),
                }));
                if (options.owns()) {
                    options.error('');
                    options.status('Favorites stay on this TV.');
                }
                return;
            }
            if (!options.current().library) {
                options.error(
                    'Connect the server library before sharing favorites.'
                );
                return;
            }
            // The device identity is global; named consent is a separate atomic record.
            if (options.named && !options.current().favoritesDeviceId) {
                await options.update((d) => ({
                    ...d,
                    favoritesDeviceId: d.favoritesDeviceId || createRandomId(),
                }));
                if (!options.owns()) return;
            }
            await options.update((d) => ({
                ...d,
                sharedFavorites: clearFavoriteIntents(d),
                favoritesMode: 'shared',
                favoritesConsent: createRandomId(),
                favoritesDeviceId: d.favoritesDeviceId || createRandomId(),
            }));
            if (!options.owns()) return;
            if (upload) await options.upload();
            else await options.sync();
        } catch {
            if (options.owns())
                options.error('Shared favorite settings could not be saved.');
        }
    };
}
