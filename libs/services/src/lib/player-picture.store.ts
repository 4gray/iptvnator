import { Injectable, signal } from '@angular/core';
import {
    DEFAULT_PICTURE_ADJUSTMENTS,
    type PlayerPictureAdjustments,
    isDefaultPictureAdjustments,
    normalizePictureAdjustments,
    readPictureAdjustmentsFromExtraOptions,
} from '@iptvnator/shared/interfaces';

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

    /** Live values, including an uncommitted drag. */
    readonly values = this.current.asReadonly();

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
