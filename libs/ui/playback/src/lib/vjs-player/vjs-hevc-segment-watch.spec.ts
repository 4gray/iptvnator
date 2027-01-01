import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { watchVjsHevcSegments } from './vjs-hevc-segment-watch';
import type { VhsResponseHook, VideoJsPlayer } from './vjs-player.types';

function segment(name: 'hevc.mpegts' | 'live.mpegts'): ArrayBuffer {
    const path = `apps/xtream-mock-server/src/fixtures/${name}`;
    // Copied, so the buffer belongs to this realm like an XHR response does.
    return new Uint8Array(readFileSync(join(process.cwd(), path))).buffer;
}

describe('watchVjsHevcSegments', () => {
    let hooks: Set<VhsResponseHook>;
    let startSource: () => Promise<void>;
    let onHevc: ReturnType<typeof vi.fn<() => void>>;
    const respond = (response: unknown) =>
        [...hooks].forEach((hook) => hook({ response }));

    beforeEach(async () => {
        const listeners = new Set<() => void>();
        const xhr = {
            onResponse: (hook: VhsResponseHook) => hooks.add(hook),
            offResponse: (hook: VhsResponseHook) => hooks.delete(hook),
        };
        let techReady = false;
        const player = {
            on: (_event: string, listener: () => void) =>
                listeners.add(listener),
            tech: () => (techReady ? { vhs: { xhr } } : null),
        } as unknown as VideoJsPlayer;
        startSource = () => {
            hooks = new Set();
            // The tech is not readable yet while VHS announces its hooks.
            techReady = false;
            listeners.forEach((listener) => listener());
            techReady = true;
            return Promise.resolve();
        };
        hooks = new Set();
        onHevc = vi.fn<() => void>();
        watchVjsHevcSegments(player, onHevc);
        await startSource();
    });

    it('reports HEVC once and stops reading', () => {
        respond('#EXTM3U');
        expect(onHevc).not.toHaveBeenCalled();
        respond(segment('hevc.mpegts'));
        expect(onHevc).toHaveBeenCalledTimes(1);
        expect(hooks.size).toBe(0);
    });

    it('stops at an H.264 segment, leaving later variants to VHS', () => {
        respond(segment('live.mpegts'));
        expect(hooks.size).toBe(0);
        expect(onHevc).not.toHaveBeenCalled();
    });

    it('watches again for the next source', async () => {
        respond(segment('live.mpegts'));
        await startSource();
        respond(segment('hevc.mpegts'));
        expect(onHevc).toHaveBeenCalledTimes(1);
    });
});
