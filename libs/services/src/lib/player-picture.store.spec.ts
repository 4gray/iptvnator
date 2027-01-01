import { TestBed } from '@angular/core/testing';
import {
    PLAYER_PICTURE_MIGRATED_KEY,
    PLAYER_PICTURE_STORAGE_KEY,
    PlayerPictureStore,
} from './player-picture.store';
import { SettingsStore } from './settings-store.service';

describe('PlayerPictureStore', () => {
    let extraOptions: string | undefined;
    let storageFailure: 'load' | null;

    function create(): PlayerPictureStore {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: {
                        loadSettings: () => Promise.resolve(),
                        storageFailure: () => storageFailure,
                        getSettings: () => ({
                            embeddedMpvExtraOptions: extraOptions,
                        }),
                    },
                },
            ],
        });
        return TestBed.inject(PlayerPictureStore);
    }

    beforeEach(() => {
        localStorage.clear();
        extraOptions = undefined;
        storageFailure = null;
    });
    afterEach(() => localStorage.clear());

    it('starts from the stored value and ignores invalid storage', () => {
        localStorage.setItem(
            PLAYER_PICTURE_STORAGE_KEY,
            JSON.stringify({ brightness: 12, hue: 500 })
        );
        expect(create().values()).toEqual({
            brightness: 12,
            contrast: 0,
            saturation: 0,
            gamma: 0,
            hue: 100,
        });

        localStorage.setItem(PLAYER_PICTURE_STORAGE_KEY, '{not json');
        expect(create().values().brightness).toBe(0);
    });

    it('changes live values on set and persists only on commit', () => {
        const store = create();
        store.set({ contrast: 20 });
        expect(store.values().contrast).toBe(20);
        expect(localStorage.getItem(PLAYER_PICTURE_STORAGE_KEY)).toBeNull();

        store.commit({ gamma: -10 });
        expect(
            JSON.parse(localStorage.getItem(PLAYER_PICTURE_STORAGE_KEY) ?? '{}')
        ).toEqual({
            brightness: 0,
            contrast: 20,
            saturation: 0,
            gamma: -10,
            hue: 0,
        });

        store.reset();
        expect(store.values().contrast).toBe(0);
        expect(localStorage.getItem(PLAYER_PICTURE_STORAGE_KEY)).toBeNull();
    });

    it('moves picture lines from the saved extra MPV options when first created', async () => {
        extraOptions = 'network-timeout=15\ncontrast=10';
        const store = create();
        await new Promise((resolve) => setTimeout(resolve));
        expect(store.values().contrast).toBe(10);
        expect(localStorage.getItem(PLAYER_PICTURE_MIGRATED_KEY)).toBe('1');
    });

    it('retries the move on a later start when the settings read failed', async () => {
        extraOptions = 'contrast=10';
        storageFailure = 'load';
        const store = create();
        await new Promise((resolve) => setTimeout(resolve));
        expect(store.values().contrast).toBe(0);
        expect(localStorage.getItem(PLAYER_PICTURE_MIGRATED_KEY)).toBeNull();
    });

    it('adopts extra-options picture lines once', () => {
        const store = create();
        store.adoptExtraOptions('network-timeout=15\ncontrast=10');
        expect(store.values().contrast).toBe(10);
        expect(localStorage.getItem(PLAYER_PICTURE_MIGRATED_KEY)).toBe('1');

        store.reset();
        store.adoptExtraOptions('contrast=10');
        expect(store.values().contrast).toBe(0);
    });

    it('never overrides values the sliders already set', () => {
        const store = create();
        store.commit({ brightness: 5 });
        store.adoptExtraOptions('contrast=10');
        expect(store.values()).toMatchObject({ brightness: 5, contrast: 0 });
        expect(localStorage.getItem(PLAYER_PICTURE_MIGRATED_KEY)).toBe('1');
    });
});
