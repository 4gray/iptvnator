import { signal } from '@angular/core';
import type { MultiviewSlot } from './second-stream-open-stream';

const FLASH_MS = 700;

/** The window that briefly outlines itself after being chosen as active. */
export class SecondStreamFlash {
    readonly slot = signal<MultiviewSlot | null>(null);
    private timer?: ReturnType<typeof setTimeout>;

    show(slot: MultiviewSlot): void {
        clearTimeout(this.timer);
        this.slot.set(slot);
        this.timer = setTimeout(() => this.slot.set(null), FLASH_MS);
    }

    dispose(): void {
        clearTimeout(this.timer);
    }
}
