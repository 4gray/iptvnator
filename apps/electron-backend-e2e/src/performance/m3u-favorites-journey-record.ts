import { createRequire } from 'node:module';
import type { Capture } from './m3u-favorites-probe';
import type { RendererProbe } from './m3u-favorites-renderer-probe';
const { validateCapture } = createRequire(__filename)(
    './m3u-favorites-capture.cjs'
);
export function m3uFavoriteMeasurement(
    capture: Capture,
    renderer: Omit<RendererProbe, 'stop'>,
    playlistId: string
) {
    const transfers = validateCapture(
        capture,
        playlistId
    ) as Capture['transfers'];
    if (!renderer) throw new Error('favorite-renderer-signals-missing');
    if (!renderer.click || !renderer.icon || !capture.ack)
        throw new Error('favorite-renderer-signals-missing');
    if (capture.calls.some((call) => call.start < renderer.click!))
        throw new Error('favorite-background-request');
    const write = capture.calls.find(
        (call) => call.channel === 'DB_UPSERT_APP_PLAYLIST'
    )!;
    if (
        write.end < renderer.click ||
        capture.ack < renderer.click ||
        renderer.icon < renderer.click
    )
        throw new Error('favorite-clock-order');
    return {
        counters: {
            'renderer.fullPlaylistTransfersPerMutation': transfers.length,
            'renderer.fullPlaylistItemsTransferred': transfers.reduce(
                (sum, item) => sum + item.items,
                0
            ),
            'main.databaseCalls': capture.calls.length,
        },
        wallClock: {
            clickToIconMs: renderer.icon - renderer.click,
            clickToDatabaseWorkEndMs:
                Math.max(...capture.calls.map((call) => call.end)) -
                renderer.click,
            clickToCommitMs: write.end - renderer.click,
            clickToAckObservedMs: capture.ack - renderer.click,
            mainWriteHandlerMs: write.end - write.start,
        },
        evidence: {
            capture,
            renderer,
            mainCpuMs: (capture.cpu.user + capture.cpu.system) / 1000,
        },
    };
}
