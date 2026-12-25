import { join } from 'node:path';
import {
    expect,
    type ElectronApplication,
    type Locator,
    type Page,
} from '@playwright/test';
import { workspaceRoot } from '../electron-test-fixtures';
import { installM3uFavoriteRendererProbe } from './m3u-favorites-renderer-probe';
import { m3uFavoriteMeasurement } from './m3u-favorites-journey-record';
export const capturePath = join(
    workspaceRoot,
    'apps/electron-backend-e2e/src/performance/m3u-favorites-capture.cjs'
);
const databaseHelper = join(
    workspaceRoot,
    'apps/electron-backend-e2e/src/performance/m3u-favorites-database.cjs'
);
export interface Capture {
    calls: {
        channel: string;
        start: number;
        end: number;
        playlistId: string;
    }[];
    transfers: { id: string; items: number; direction: string }[];
    errors: string[];
    ack: number | null;
    cpu: { user: number; system: number };
    rssBefore: number;
    rssAfterCommit: number;
    sampledPeakRss: number;
    maxTimerDelayMs: number;
}
interface CaptureApi {
    idle(): boolean;
    arm(): void;
    read(): Capture;
    stop(): Capture;
}
export function control(
    app: ElectronApplication,
    action: 'arm' | 'read' | 'stop' | 'idle'
) {
    return app.evaluate((_electron, command) => {
        const api = (
            globalThis as typeof globalThis & {
                __m3uFavoritesCapture: CaptureApi;
            }
        ).__m3uFavoritesCapture;
        // The answer leaves from a task of its own. A value returned at once
        // reaches the test through a promise nothing else refers to, and a
        // major collection in the main process before that promise reports
        // loses it ("Resulting promise was garbage collected"). After a
        // 100,000-channel import the main process collects the texts it
        // handed on at about the time the first poll arrives.
        return new Promise<ReturnType<CaptureApi[typeof command]>>(
            (resolve, reject) =>
                setImmediate(() => {
                    try {
                        resolve(api[command]());
                    } catch (error) {
                        reject(error);
                    }
                })
        );
    }, action);
}
export interface DatabaseSnapshot {
    id: string;
    favorites: string[];
    itemCount: number;
    itemsHash: string;
    history: string | null;
    payloadBytes: number;
    sqlite: string;
    walAllocatedBytes: number;
}
export async function database(
    app: ElectronApplication,
    path: string
): Promise<DatabaseSnapshot> {
    return app.evaluate(
        (_electron, input) => {
            const load = process
                .getBuiltinModule('node:module')
                .createRequire(input.helper);
            return load(input.helper).snapshot(input.path);
        },
        { helper: databaseHelper, path }
    );
}
export async function walDiagnostic(
    app: ElectronApplication,
    source: string,
    copy: string
): Promise<unknown> {
    return app.evaluate(
        (_electron, input) => {
            const load = process
                .getBuiltinModule('node:module')
                .createRequire(input.helper);
            return load(input.helper).walDiagnostic(input.source, input.copy);
        },
        { helper: databaseHelper, source, copy }
    );
}
export async function measureMutation(
    app: ElectronApplication,
    page: Page,
    button: Locator,
    playlistId: string,
    action: 'add' | 'remove'
) {
    await expect
        .poll(() => control(app, 'idle'), { timeout: 30000 })
        .toBe(true);
    await button.evaluate(
        installM3uFavoriteRendererProbe,
        action === 'add' ? 'favorite' : 'favorite_border'
    );
    await control(app, 'arm');
    await button.click();
    await expect
        .poll(
            async () => {
                const state = (await control(app, 'read')) as Capture;
                if (state.errors.length)
                    throw new Error('favorite-write-failed');
                return state.ack !== null;
            },
            { timeout: 30000, intervals: [20, 50, 100] }
        )
        .toBe(true);
    await expect(button.locator('mat-icon')).toHaveText(
        action === 'add' ? 'favorite' : 'favorite_border'
    );
    const renderer = await page.evaluate(() => {
        const probe = window.__m3uFavoriteProbe!;
        probe.stop();
        return {
            click: probe.click,
            icon: probe.icon,
            maxTimerDelayMs: probe.maxTimerDelayMs,
        };
    });
    await expect
        .poll(() => control(app, 'idle'), { timeout: 30000 })
        .toBe(true);
    const capture = (await control(app, 'stop')) as Capture;
    return m3uFavoriteMeasurement(capture, renderer, playlistId);
}
