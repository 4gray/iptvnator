import {
    DestroyRef,
    Injectable,
    Injector,
    inject,
    signal,
} from '@angular/core';
import { type PlayerPictureAdjustments } from '@iptvnator/shared/interfaces';
import {
    DEFAULT_PICTURE_ADJUSTMENTS,
    isDefaultPictureAdjustments,
    normalizePictureAdjustments,
    readPictureAdjustmentsFromExtraOptions,
} from '@iptvnator/shared/interfaces/picture-adjustments';

export const PLAYER_PICTURE_STORAGE_KEY = 'playerPicture';
export const PLAYER_PICTURE_MIGRATED_KEY = 'playerPictureExtraOptionsMoved';

/**
 * The app-wide picture adjustments (brightness, contrast, saturation, gamma,
 * hue). One global value: every player engine and every multiview window
 * reads this store and applies it to its own surface, so a change made in
 * one player shows in all of them.
 *
 * Persisted like the subtitle style and volume: one localStorage key, removed
 * again while everything is at 0. `set` changes the live value only;
 * `commit` also writes it, so a slider drag does not write on every step.
 */
@Injectable({ providedIn: 'root' })
export class PlayerPictureStore {
    private readonly current = signal<PlayerPictureAdjustments>(readStored());
    private readonly injector = inject(Injector);
    private destroyed = false;

    /** Live values, including an uncommitted drag. */
    readonly values = this.current.asReadonly();

    constructor() {
        inject(DestroyRef).onDestroy(() => (this.destroyed = true));
        // The migration runs here, when a player or the playback settings
        // first need the store, so it stays out of the startup bundle.
        if (!readFlag()) {
            void this.adoptFromSettings();
        }
    }

    set(partial: Partial<PlayerPictureAdjustments>): void {
        this.current.set(
            normalizePictureAdjustments({ ...this.current(), ...partial })
        );
    }

    /** Sets (optionally) and persists the current values. */
    commit(partial: Partial<PlayerPictureAdjustments> = {}): void {
        this.set(partial);
        persist(this.current());
    }

    reset(): void {
        this.commit({ ...DEFAULT_PICTURE_ADJUSTMENTS });
    }

    /**
     * One-time move of `brightness=`/`contrast=`/... lines from "Extra
     * embedded MPV options" into the sliders, so people who used that
     * workaround keep their picture after the sliders take over. Runs once
     * per installation; it never overrides values already set here and never
     * edits the extra-options text.
     */
    adoptExtraOptions(extraOptions: string | null | undefined): void {
        if (readFlag()) {
            return;
        }
        writeFlag();
        const found = readPictureAdjustmentsFromExtraOptions(extraOptions);
        if (
            found &&
            !isDefaultPictureAdjustments(found) &&
            isDefaultPictureAdjustments(this.current())
        ) {
            this.commit(found);
        }
    }

    private async adoptFromSettings(): Promise<void> {
        // Loaded on demand so this entry point adds no static edge to the
        // startup graph (the settings store is already loaded by then).
        const { SettingsStore } = await import('./settings-store.service');
        // The app (or a test) may have been torn down during the import.
        if (this.destroyed) {
            return;
        }
        const settings = this.injector.get(SettingsStore, null);
        if (!settings) {
            return;
        }
        try {
            await settings.loadSettings();
        } catch {
            return; // Not marked as done: the next app start tries again.
        }
        // A failed read resolves with defaults; adopting those would mark
        // the move done and lose the saved lines for good.
        if (settings.storageFailure() === 'load') {
            return;
        }
        this.adoptExtraOptions(settings.getSettings().embeddedMpvExtraOptions);
    }
}

function readStored(): PlayerPictureAdjustments {
    try {
        const raw = globalThis.localStorage?.getItem(
            PLAYER_PICTURE_STORAGE_KEY
        );
        return raw
            ? normalizePictureAdjustments(JSON.parse(raw))
            : { ...DEFAULT_PICTURE_ADJUSTMENTS };
    } catch {
        return { ...DEFAULT_PICTURE_ADJUSTMENTS };
    }
}

function persist(value: PlayerPictureAdjustments): void {
    try {
        if (isDefaultPictureAdjustments(value)) {
            globalThis.localStorage?.removeItem(PLAYER_PICTURE_STORAGE_KEY);
        } else {
            globalThis.localStorage?.setItem(
                PLAYER_PICTURE_STORAGE_KEY,
                JSON.stringify(value)
            );
        }
    } catch {
        // Storage unavailable (private mode): the value stays session-local.
    }
}

function readFlag(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(PLAYER_PICTURE_MIGRATED_KEY) ===
            '1'
        );
    } catch {
        return true;
    }
}

function writeFlag(): void {
    try {
        globalThis.localStorage?.setItem(PLAYER_PICTURE_MIGRATED_KEY, '1');
    } catch {
        // See persist().
    }
}
