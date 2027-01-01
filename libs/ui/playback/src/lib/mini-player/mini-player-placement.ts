const STORAGE_KEY = 'mini-player:placement';

/** Where the user left the window: relative point and width in pixels. */
export interface MiniPlayerPlacement {
    readonly point: { x: number; y: number };
    readonly width: number;
}

export function readMiniPlayerPlacement(): MiniPlayerPlacement | null {
    try {
        const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
        const { point, width } = stored ?? {};
        const unit = (value: unknown): value is number =>
            typeof value === 'number' && value >= 0 && value <= 1;
        return unit(point?.x) &&
            unit(point?.y) &&
            typeof width === 'number' &&
            width > 0
            ? { point: { x: point.x, y: point.y }, width }
            : null;
    } catch {
        return null;
    }
}

export function writeMiniPlayerPlacement(placement: MiniPlayerPlacement): void {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(placement));
    } catch {
        // Private mode or a full quota: the window opens in its corner again.
    }
}
