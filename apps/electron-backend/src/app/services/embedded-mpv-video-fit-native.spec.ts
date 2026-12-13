import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const compiler = process.env.CXX || 'c++';
const hasCompiler = spawnSync(compiler, ['--version']).status === 0;

/**
 * Compiles the actual helper's sizing function (no GPU, no libmpv) with a
 * stand-in `g_state` and runs `body` as `main`.
 */
function runSizingProgram(body: string): void {
    const source = readFileSync(
        path.resolve(__dirname, '../../../native/helper/mpv_frame_helper.cpp'),
        'utf8'
    );
    const start = source.indexOf(
        'std::pair<int, int> computeRenderSizeLocked()'
    );
    expect(start).toBeGreaterThanOrEqual(0);
    const end = source.indexOf('\nvoid applyRenderSizeLocked()', start);
    expect(end).toBeGreaterThan(start);
    const folder = mkdtempSync(path.join(tmpdir(), 'iptvnator-video-fit-'));
    try {
        const input = path.join(folder, 'fit.cpp');
        const output = path.join(
            folder,
            process.platform === 'win32' ? 'fit.exe' : 'fit'
        );
        writeFileSync(
            input,
            `
            #include <algorithm>
            #include <cassert>
            #include <cmath>
            #include <cstdint>
            #include <utility>
            struct State {
                int viewportWidth = 2560, viewportHeight = 1080;
                bool viewportVideoFit = false;
                bool renderAtVideoSize = false;
                struct {
                    int64_t videoWidth = 1600, videoHeight = 900;
                    int64_t selectedSubtitleTrackId = -1;
                } snapshot;
            } g_state;
            ${source.slice(start, end)}
            using Size = std::pair<int, int>;
            int main() {
                ${body}
            }
        `
        );
        const build = spawnSync(compiler, ['-std=c++17', input, '-o', output], {
            encoding: 'utf8',
        });
        expect(build.stderr).toBe('');
        expect(build.status).toBe(0);
        expect(spawnSync(output).status).toBe(0);
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

/** Execute the actual helper's sizing function without a GPU or libmpv. */
(hasCompiler ? it : it.skip)(
    'renders Crop/Stretch at viewport size and restores aspect-fit after resize',
    () => {
        runSizingProgram(`
            assert((computeRenderSizeLocked() == Size{1920,1080}));
            g_state.viewportVideoFit = true;
            assert((computeRenderSizeLocked() == Size{2560,1080}));
            g_state.viewportWidth = 1280;
            assert((computeRenderSizeLocked() == Size{1280,1080}));
            g_state.viewportVideoFit = false;
            assert((computeRenderSizeLocked() == Size{1280,720}));
        `);
    }
);

(hasCompiler ? it : it.skip)(
    'caps the render size at the video size while no subtitle track is selected',
    () => {
        runSizingProgram(`
            g_state.renderAtVideoSize = true;
            g_state.viewportWidth = 3024; g_state.viewportHeight = 1700;
            // 1080p and 720p in a 3024x1700 viewport: the video's own size.
            g_state.snapshot.videoWidth = 1920; g_state.snapshot.videoHeight = 1080;
            assert((computeRenderSizeLocked() == Size{1920,1080}));
            g_state.snapshot.videoWidth = 1280; g_state.snapshot.videoHeight = 720;
            assert((computeRenderSizeLocked() == Size{1280,720}));
            // 2160p is larger than the viewport: unchanged aspect-fit.
            g_state.snapshot.videoWidth = 3840; g_state.snapshot.videoHeight = 2160;
            assert((computeRenderSizeLocked() == Size{3022,1700}));
            // Multiview tile smaller than the video: unchanged aspect-fit.
            g_state.viewportWidth = 960; g_state.viewportHeight = 540;
            g_state.snapshot.videoWidth = 1920; g_state.snapshot.videoHeight = 1080;
            assert((computeRenderSizeLocked() == Size{960,540}));
            // Unknown video size: the viewport, as before.
            g_state.viewportWidth = 3024; g_state.viewportHeight = 1700;
            g_state.snapshot.videoWidth = 0; g_state.snapshot.videoHeight = 0;
            assert((computeRenderSizeLocked() == Size{3024,1700}));
            // A selected subtitle track renders at viewport size again so
            // subtitles rasterised into the frame stay sharp.
            g_state.snapshot.videoWidth = 1920; g_state.snapshot.videoHeight = 1080;
            g_state.snapshot.selectedSubtitleTrackId = 2;
            assert((computeRenderSizeLocked() == Size{3022,1700}));
            g_state.snapshot.selectedSubtitleTrackId = -1;
            assert((computeRenderSizeLocked() == Size{1920,1080}));
            // Turning the switch off restores viewport-size aspect-fit.
            g_state.renderAtVideoSize = false;
            assert((computeRenderSizeLocked() == Size{3022,1700}));
        `);
    }
);

(hasCompiler ? it : it.skip)(
    'keeps the viewport shape for Crop/Stretch but shrinks it to the video size',
    () => {
        runSizingProgram(`
            g_state.renderAtVideoSize = true;
            g_state.viewportVideoFit = true;
            // 1600x900 video in 2560x1080: the height axis needs 900 rows.
            assert((computeRenderSizeLocked() == Size{2132,900}));
            g_state.snapshot.selectedSubtitleTrackId = 1;
            assert((computeRenderSizeLocked() == Size{2560,1080}));
            g_state.snapshot.selectedSubtitleTrackId = -1;
            // A viewport smaller than the video is never enlarged.
            g_state.viewportWidth = 1280; g_state.viewportHeight = 540;
            assert((computeRenderSizeLocked() == Size{1280,540}));
            // Unknown video size: the viewport.
            g_state.snapshot.videoWidth = 0;
            assert((computeRenderSizeLocked() == Size{1280,540}));
        `);
    }
);
