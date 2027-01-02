const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const nodeVersion = '24.24.0';
const release = `https://nodejs.org/dist/v${nodeVersion}/`;
const lockedPackages = path.join(__dirname, 'cloudflare-cli');
// Official Node release SHASUMS256.txt; pin the exact compressed distribution.
const targets = new Map([
    [
        'win32-x64',
        [
            'win-x64.zip',
            '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
            'win32-x64-msvc',
        ],
    ],
    [
        'darwin-x64',
        [
            'darwin-x64.tar.gz',
            '584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272',
            'darwin-x64',
        ],
    ],
    [
        'darwin-arm64',
        [
            'darwin-arm64.tar.gz',
            'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14',
            'darwin-arm64',
        ],
    ],
    [
        'linux-x64',
        [
            'linux-x64.tar.xz',
            'e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17',
            'linux-x64-gnu',
        ],
    ],
    [
        'linux-arm64',
        [
            'linux-arm64.tar.xz',
            '1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31',
            'linux-arm64-gnu',
        ],
    ],
]);

function nativeTarget(
    platform,
    arch,
    hostPlatform = process.platform,
    hostArch = process.arch
) {
    return (
        platform === hostPlatform &&
        arch === hostArch &&
        targets.has(`${platform}-${arch}`)
    );
}

function verifyArchive(bytes, digest) {
    if (createHash('sha256').update(bytes).digest('hex') !== digest) {
        throw new Error(
            'Pinned Cloudflare CLI Node distribution SHA-256 mismatch'
        );
    }
}

function verifyPackage(bundle, name, version) {
    const folder = path.join(bundle, 'node_modules', name);
    const manifest = JSON.parse(
        fs.readFileSync(path.join(folder, 'package.json'), 'utf8')
    );
    if (manifest.name !== name || manifest.version !== version) {
        throw new Error(`Unexpected Cloudflare CLI package: ${name}`);
    }
    return folder;
}

function validateBundle(bundle, platform, arch) {
    const asset = targets.get(`${platform}-${arch}`);
    if (!asset) throw new Error('Unsupported Cloudflare CLI target');
    const regularFile = (file) =>
        fs.lstatSync(file).isFile() && fs.statSync(file).size > 0;
    const node = path.join(bundle, platform === 'win32' ? 'node.exe' : 'node');
    const cf = verifyPackage(bundle, 'cf', '1.0.0');
    verifyPackage(bundle, '@napi-rs/keyring', '1.3.0');
    const native = verifyPackage(
        bundle,
        `@napi-rs/keyring-${asset[2]}`,
        '1.3.0'
    );
    if (
        !regularFile(node) ||
        !regularFile(path.join(cf, 'bin', 'cf')) ||
        !fs
            .readdirSync(native)
            .some(
                (name) =>
                    name.endsWith('.node') &&
                    regularFile(path.join(native, name))
            )
    ) {
        throw new Error('Cloudflare CLI runtime layout is incomplete');
    }
}

function isolatedNpmEnvironment(scratch, distribution, platform) {
    const home = path.join(scratch, 'home');
    fs.mkdirSync(home);
    const userconfig = path.join(home, 'user.npmrc');
    const globalconfig = path.join(home, 'global.npmrc');
    fs.writeFileSync(userconfig, '');
    fs.writeFileSync(globalconfig, '');
    const systemRoot = process.env.SystemRoot ?? process.env.WINDIR;
    const systemPath =
        platform === 'win32' && systemRoot
            ? `${path.join(systemRoot, 'System32')};${systemRoot}`
            : '/usr/bin:/bin';
    const bin =
        platform === 'win32' ? distribution : path.join(distribution, 'bin');
    return {
        ...(platform === 'win32' && systemRoot
            ? { SystemRoot: systemRoot, WINDIR: systemRoot }
            : {}),
        PATH: `${bin}${path.delimiter}${systemPath}`,
        HOME: home,
        USERPROFILE: home,
        APPDATA: home,
        LOCALAPPDATA: home,
        TMP: home,
        TEMP: home,
        TMPDIR: home,
        CI: 'true',
        NPM_CONFIG_USERCONFIG: userconfig,
        NPM_CONFIG_GLOBALCONFIG: globalconfig,
        NPM_CONFIG_CACHE: path.join(scratch, 'npm-cache'),
        NPM_CONFIG_REGISTRY: 'https://registry.npmjs.org/',
        NPM_CONFIG_IGNORE_SCRIPTS: 'true',
        NPM_CONFIG_ENGINE_STRICT: 'true',
    };
}

async function bundleCloudflareCli(resourceDir, platform, arch) {
    // The CLI and native keyring must match the target. Cross-architecture and
    // unsupported builds retain Advanced setup rather than an unusable bundle.
    if (!nativeTarget(platform, arch)) return false;
    const [suffix, digest] = targets.get(`${platform}-${arch}`);
    const archiveName = `node-v${nodeVersion}-${suffix}`;
    const url = release + archiveName;
    const destination = path.join(resourceDir, 'cloudflare-cli');
    if (fs.existsSync(destination))
        throw new Error('Cloudflare CLI destination already exists');
    const scratch = fs.mkdtempSync(path.join(resourceDir, '.cloudflare-cli-'));
    try {
        const response = await fetch(url, {
            signal: AbortSignal.timeout(120_000),
        });
        if (!response.ok)
            throw new Error(
                `Node distribution download failed (${response.status})`
            );
        const bytes = Buffer.from(await response.arrayBuffer());
        verifyArchive(bytes, digest);
        const archive = path.join(scratch, archiveName);
        fs.writeFileSync(archive, bytes);
        const tar =
            platform === 'win32'
                ? path.join(
                      process.env.SystemRoot ?? 'C:\\Windows',
                      'System32',
                      'tar.exe'
                  )
                : '/usr/bin/tar';
        execFileSync(tar, ['-xf', archive, '-C', scratch], {
            windowsHide: true,
        });
        const distribution = path.join(
            scratch,
            archiveName.replace(/\.(zip|tar\.gz|tar\.xz)$/, '')
        );
        const node =
            platform === 'win32'
                ? path.join(distribution, 'node.exe')
                : path.join(distribution, 'bin', 'node');
        const npm =
            platform === 'win32'
                ? path.join(
                      distribution,
                      'node_modules',
                      'npm',
                      'bin',
                      'npm-cli.js'
                  )
                : path.join(
                      distribution,
                      'lib',
                      'node_modules',
                      'npm',
                      'bin',
                      'npm-cli.js'
                  );
        const staging = path.join(scratch, 'bundle');
        fs.mkdirSync(staging);
        for (const name of ['package.json', 'package-lock.json'])
            fs.copyFileSync(
                path.join(lockedPackages, name),
                path.join(staging, name)
            );
        // Restore only the locked dependency graph, with npm integrity validation
        // and lifecycle scripts disabled; no Cloudflare command or login at build time.
        execFileSync(
            node,
            [
                npm,
                'ci',
                '--ignore-scripts',
                '--engine-strict',
                '--omit=dev',
                '--no-audit',
                '--no-fund',
                '--bin-links=false',
                '--registry=https://registry.npmjs.org/',
            ],
            {
                cwd: staging,
                env: isolatedNpmEnvironment(scratch, distribution, platform),
                windowsHide: true,
                timeout: 300_000,
                stdio: 'pipe',
            }
        );
        const bundledNode = path.join(
            staging,
            platform === 'win32' ? 'node.exe' : 'node'
        );
        fs.copyFileSync(node, bundledNode);
        fs.chmodSync(bundledNode, 0o755);
        fs.copyFileSync(
            path.join(distribution, 'LICENSE'),
            path.join(staging, 'NODE-LICENSE')
        );
        fs.writeFileSync(
            path.join(staging, 'UPSTREAM.txt'),
            `Node ${nodeVersion}\n${url}\nSHA-256: ${digest}\nCloudflare CLI cf@1.0.0; @napi-rs/keyring@1.3.0; exact npm graph in package-lock.json.\n`
        );
        validateBundle(staging, platform, arch);
        fs.renameSync(staging, destination);
        return true;
    } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
    }
}

module.exports = {
    bundleCloudflareCli,
    nativeTarget,
    validateBundle,
    verifyArchive,
    isolatedNpmEnvironment,
};
