import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// Static runtime suffix → published AppImage architecture.
const architectures = { x64: 'x86_64', arm64: 'arm64', arm32: 'armv7l' };

function updateInfo(arch) {
    return `gh-releases-zsync|4gray|iptvnator|latest|iptvnator-*-linux-${arch}.AppImage.zsync`;
}

// Stage the same toolset the builder uses to create the blockmap and SHA-512.
async function builderTools() {
    const require = createRequire(import.meta.url);
    const builderRequire = createRequire(require.resolve('electron-builder'));
    const { getAppImageTools } = builderRequire(
        'app-builder-lib/out/toolsets/linux'
    );
    const { mksquashfs } = await getAppImageTools(
        require('../../electron-builder.json').toolsets.appimage,
        require('electron-builder').Arch.x64
    );
    return path.dirname(mksquashfs);
}

export function stageAppImageTools(source, destination, run = execFileSync) {
    fs.cpSync(source, destination, {
        recursive: true,
        verbatimSymlinks: true,
        force: false,
        errorOnExist: true,
    });
    for (const [runtime, arch] of Object.entries(architectures)) {
        const file = path.join(destination, 'runtimes', `runtime-${runtime}`);
        const sections = run('readelf', ['-SW', file], { encoding: 'utf8' });
        // Wide section headers have the same columns for ELF32 and ELF64.
        const section =
            /\] +\.upd_info +PROGBITS +\w+ +([\da-f]+) +([\da-f]+) /i.exec(
                sections
            );
        if (!section) {
            throw new Error(`Missing AppImage .upd_info section in ${file}`);
        }
        const offset = parseInt(section[1], 16);
        const size = parseInt(section[2], 16);
        const data = fs.readFileSync(file);
        const info = Buffer.from(updateInfo(arch));
        if (
            offset + size > data.length ||
            info.length >= size ||
            data.subarray(offset, offset + size).some(Boolean)
        ) {
            throw new Error(
                `Invalid or occupied AppImage .upd_info section in ${file}`
            );
        }
        info.copy(data, offset);
        fs.writeFileSync(file, data);
    }
}

export function generateAppImageZsync(directory, version, run = execFileSync) {
    for (const arch of Object.values(architectures)) {
        const name = `iptvnator-${version}-linux-${arch}.AppImage`;
        const options = { cwd: directory, encoding: 'utf8' };
        const dump = run('readelf', ['-p', '.upd_info', name], options);
        if (dump.match(/\[\s*0\]\s+(.+)/)?.[1] !== updateInfo(arch)) {
            throw new Error(`Incorrect AppImage update information in ${name}`);
        }
        // Resolve the payload relative to the versioned GitHub release asset.
        run('zsyncmake', ['-u', name, name], options);
        if (!fs.statSync(path.join(directory, `${name}.zsync`)).size) {
            throw new Error(`Empty zsync file for ${name}`);
        }
    }
}

if (import.meta.main) {
    const [command, directory] = process.argv.slice(2);
    if (command === 'prepare') {
        stageAppImageTools(await builderTools(), directory);
    } else if (command === 'generate') {
        const { version } = createRequire(import.meta.url)(
            '../../package.json'
        );
        generateAppImageZsync(directory, version);
    } else {
        throw new Error(
            'Expected prepare <tools directory> or generate <artifact directory>'
        );
    }
}
