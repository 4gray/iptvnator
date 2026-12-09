import { spawnSync } from 'node:child_process';
import {
    cpSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after } from 'node:test';

export const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
);
const temporary = [];
export const repo = 'https://github.com/4gray/iptvnator';
export const changelog = `# Changelog
<!-- next-release -->
# [1.2.0](${repo}/compare/v1.1.1...v1.2.0) (2026-12-07)
- **Overview**: an editorial summary, not another feature.
### Features
- **playback** — Choose an audio track. ([#12](${repo}/pull/12), closes [#9](${repo}/issues/9))
  The choice survives a channel change.
<details>
<summary>Internal changes</summary>
- **build** — Preserve build metadata. ([abcdef0](${repo}/commit/abcdef0123456789abcdef0123456789abcdef01))
</details>
## [1.1.1](${repo}/compare/v1.1.0...v1.1.1) (2026-12-01)
### Important change
Storage moves to a new location.
Existing data is retained.
### Bug Fixes
* **epg:** Keep the guide. ([abcdef0](${repo}/commit/**abcdef0123456789abcdef0123456789abcdef01**))
### Reverts
* Revert an earlier change.
# 1.1.0 (2026-11-01)
* An entry with unknown category and area.
`;

after(() =>
    temporary.forEach((dir) => rmSync(dir, { recursive: true, force: true }))
);

export function fixture() {
    const dir = mkdtempSync(path.join(tmpdir(), 'release-index-'));
    temporary.push(dir);
    mkdirSync(path.join(dir, 'tools/release'), { recursive: true });
    mkdirSync(path.join(dir, '.changes'));
    for (const name of readdirSync(path.join(root, 'tools/release'))) {
        if (name.endsWith('.mjs') || name === 'screenshots.manifest.json') {
            cpSync(
                path.join(root, 'tools/release', name),
                path.join(dir, 'tools/release', name)
            );
        }
    }
    writeFileSync(path.join(dir, 'CHANGELOG.md'), changelog);
    writeFileSync(path.join(dir, 'package.json'), '{"version":"1.3.0"}');
    writeFileSync(
        path.join(dir, '.changes/audio.md'),
        '---\ntype: feature\narea: playback\nhighlight: Audio choices\n---\nChoose a track.\n'
    );
    return dir;
}

export function run(dir, script, args = []) {
    return spawnSync(
        process.execPath,
        [path.join(dir, 'tools/release', script), ...args],
        { cwd: dir, encoding: 'utf8' }
    );
}
