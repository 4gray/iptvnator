import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const compiler = process.env.CXX || 'c++';
const hasCompiler = spawnSync(compiler, ['--version']).status === 0;

/** Execute the actual helper's sizing function without a GPU or libmpv. */
(hasCompiler ? it : it.skip)(
    'renders Crop/Stretch at viewport size and restores aspect-fit after resize',
    () => {
        const source = readFileSync(
            path.resolve(
                __dirname,
                '../../../native/helper/mpv_frame_helper.cpp'
            ),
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
                struct { int64_t videoWidth = 1600, videoHeight = 900; } snapshot;
            } g_state;
            ${source.slice(start, end)}
            int main() {
                assert((computeRenderSizeLocked() == std::pair<int,int>{1920,1080}));
                g_state.viewportVideoFit = true;
                assert((computeRenderSizeLocked() == std::pair<int,int>{2560,1080}));
                g_state.viewportWidth = 1280;
                assert((computeRenderSizeLocked() == std::pair<int,int>{1280,1080}));
                g_state.viewportVideoFit = false;
                assert((computeRenderSizeLocked() == std::pair<int,int>{1280,720}));
            }
        `
            );
            const build = spawnSync(
                compiler,
                ['-std=c++17', input, '-o', output],
                { encoding: 'utf8' }
            );
            expect(build.stderr).toBe('');
            expect(build.status).toBe(0);
            expect(spawnSync(output).status).toBe(0);
        } finally {
            rmSync(folder, { recursive: true, force: true });
        }
    }
);
