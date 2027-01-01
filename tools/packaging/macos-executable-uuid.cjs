const { createHash } = require('node:crypto');
const fs = require('node:fs');

const MH_MAGIC_64 = 0xfeedfacf;
const MH_EXECUTE = 2;
const LC_UUID = 0x1b;

// electron-builder produces separate little-endian 64-bit arm64 and x64 apps.
function uuidOffset(image) {
    const headerSize = 32;
    if (
        image.length < headerSize ||
        image.readUInt32LE(0) !== MH_MAGIC_64 ||
        image.readUInt32LE(12) !== MH_EXECUTE
    ) {
        throw new Error('Expected a thin 64-bit Mach-O executable');
    }

    const count = image.readUInt32LE(16);
    const end = headerSize + image.readUInt32LE(20);
    let offset = headerSize;
    let uuid;
    for (let i = 0; i < count; i++) {
        if (end > image.length || offset + 8 > end) {
            throw new Error('Truncated Mach-O load commands');
        }
        const command = image.readUInt32LE(offset);
        const size = image.readUInt32LE(offset + 4);
        if (size < 8 || size % 8 !== 0 || offset + size > end) {
            throw new Error('Invalid Mach-O load command size');
        }
        if (command === LC_UUID) {
            if (size !== 24 || uuid !== undefined) {
                throw new Error('Invalid or duplicate Mach-O LC_UUID');
            }
            uuid = offset + 8;
        }
        offset += size;
    }
    if (offset !== end || uuid === undefined) {
        throw new Error('Expected exactly one LC_UUID in Mach-O load commands');
    }
    return uuid;
}

function setMacExecutableUuid(executable, bundleId) {
    if (!bundleId) {
        throw new Error('Missing macOS bundle identifier');
    }
    const image = fs.readFileSync(executable);
    const offset = uuidOffset(image);
    const upstream = image.subarray(offset, offset + 16);
    // UUIDv5, using Electron's build UUID as the namespace (Apple TN3178/3179).
    const uuid = createHash('sha1')
        .update(upstream)
        .update(`${bundleId}:${image.readUInt32LE(4)}`)
        .digest()
        .subarray(0, 16);
    uuid[6] = (uuid[6] & 0x0f) | 0x50;
    uuid[8] = (uuid[8] & 0x3f) | 0x80;

    const fd = fs.openSync(executable, 'r+');
    try {
        if (
            uuid.equals(upstream) ||
            fs.writeSync(fd, uuid, 0, 16, offset) !== 16
        ) {
            throw new Error('Failed to replace Electron executable UUID');
        }
    } finally {
        fs.closeSync(fd);
    }
}

module.exports = { setMacExecutableUuid };
