import { DVR_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { app } from 'electron';
import { constants } from 'node:fs';
import {
    access,
    lstat,
    mkdir,
    open,
    realpath,
    stat,
    unlink,
    type FileHandle,
} from 'node:fs/promises';
import {
    basename,
    dirname,
    isAbsolute,
    join,
    parse,
    resolve,
} from 'node:path';
import type { Writable } from 'node:stream';
import { DvrError } from './dvr-channel-key';

const MAX_PART_CHARS = 70;
const MAX_RESERVATION_ATTEMPTS = 1_000;
const WINDOWS_RESERVED_NAME =
    /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$/i;

export type DvrOutputExtension = 'ts' | 'mp4';

export interface ReservedDvrOutput {
    directory: string;
    targetPath: string;
    stream: Writable;
    close: () => Promise<void>;
    unlinkIfEmpty: () => Promise<boolean>;
}

export interface ReserveDvrFileOptions {
    directory?: string | null;
    channelName: string;
    programTitle?: string | null;
    ext: DvrOutputExtension;
    now?: Date;
}

function normalizePathForCompare(value: string): string {
    return process.platform === 'win32' ? value.toLowerCase() : value;
}

function throwInvalidFolder(message: string): never {
    throw new DvrError(DVR_ERROR_CODES.INVALID_RECORDING_FOLDER, message);
}

export async function resolveRecordingDirectory(
    directory?: string | null,
    getDefaultDownloads: () => string = () => app.getPath('downloads')
): Promise<string> {
    const trimmed = directory?.trim() ?? '';

    if (trimmed === '') {
        let fallbackDir: string;
        try {
            fallbackDir = resolve(getDefaultDownloads());
            await mkdir(fallbackDir, { recursive: true });
            await access(fallbackDir, constants.W_OK);
        } catch {
            throwInvalidFolder('Default downloads folder is not writable');
        }
        return fallbackDir;
    }

    if (trimmed.includes('\0') || !isAbsolute(trimmed)) {
        throwInvalidFolder('Recording folder must be an absolute path');
    }

    const resolved = resolve(trimmed);
    if (parse(resolved).root === resolved) {
        throwInvalidFolder('Recording folder cannot be a filesystem root');
    }

    let lstats;
    try {
        lstats = await lstat(resolved);
    } catch {
        throwInvalidFolder('Configured recording folder does not exist');
    }

    if (lstats.isSymbolicLink() || !lstats.isDirectory()) {
        throwInvalidFolder(
            'Configured recording folder must be a real directory'
        );
    }

    let canonical: string;
    let parentCanonical: string;
    try {
        canonical = await realpath(resolved);
        parentCanonical = await realpath(dirname(resolved));
    } catch {
        throwInvalidFolder('Configured recording folder cannot be resolved');
    }

    if (parse(canonical).root === canonical) {
        throwInvalidFolder('Recording folder cannot resolve to filesystem root');
    }

    const expectedCanonical = join(parentCanonical, basename(resolved));
    if (
        normalizePathForCompare(expectedCanonical) !==
        normalizePathForCompare(canonical)
    ) {
        throwInvalidFolder(
            'Configured recording folder failed symlink safety check'
        );
    }

    try {
        const stats = await stat(canonical);
        if (!stats.isDirectory()) {
            throwInvalidFolder('Configured recording folder is not a directory');
        }
        await access(canonical, constants.W_OK);
    } catch (error) {
        if (error instanceof DvrError) {
            throw error;
        }
        throwInvalidFolder('Configured recording folder is not writable');
    }

    return canonical;
}

export function sanitizeRecordingSegment(
    raw: string | null | undefined,
    fallback = ''
): string {
    const cleaned = (raw ?? '')
        // eslint-disable-next-line no-control-regex
        .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_')
        .replace(/\s+/g, ' ')
        .replace(/[. ]+$/g, '')
        .trim()
        .slice(0, MAX_PART_CHARS)
        .trim();
    if (!cleaned) {
        return fallback;
    }
    return WINDOWS_RESERVED_NAME.test(cleaned) ? `_${cleaned}` : cleaned;
}

export function formatRecordingTimestamp(date: Date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return [
        date.getFullYear(),
        pad(date.getMonth() + 1),
        pad(date.getDate()),
        '-',
        pad(date.getHours()),
        pad(date.getMinutes()),
        pad(date.getSeconds()),
    ].join('');
}

export function buildRecordingBaseName(
    channelName: string,
    programTitle?: string | null,
    now: Date = new Date()
): string {
    const safeChannel = sanitizeRecordingSegment(
        channelName,
        'IPTVnator recording'
    );
    const safeProgram = sanitizeRecordingSegment(programTitle);
    const stem = safeProgram ? `${safeChannel}- ${safeProgram}` : safeChannel;
    return `${stem}-${formatRecordingTimestamp(now)}`;
}

async function closeStreamAndHandle(
    stream: Writable,
    handle: FileHandle
): Promise<void> {
    if (!stream.writableEnded && !stream.destroyed) {
        await new Promise<void>((resolveClose) => {
            stream.once('close', resolveClose);
            stream.once('error', resolveClose);
            stream.end();
        });
    }
    await handle.close().catch(() => undefined);
}

export async function reserveRecordingFile(
    options: ReserveDvrFileOptions,
    getDefaultDownloads?: () => string
): Promise<ReservedDvrOutput> {
    const directory = await resolveRecordingDirectory(
        options.directory,
        getDefaultDownloads
    );
    const baseName = buildRecordingBaseName(
        options.channelName,
        options.programTitle,
        options.now
    );
    const flags =
        constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        (constants.O_NOFOLLOW ?? 0);

    for (let attempt = 1; attempt <= MAX_RESERVATION_ATTEMPTS; attempt += 1) {
        const suffix = attempt === 1 ? '' : `-${attempt}`;
        const candidate = join(directory, `${baseName}${suffix}.${options.ext}`);
        let handle: FileHandle | undefined;
        try {
            handle = await open(candidate, flags, 0o666);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
                continue;
            }
            throw new DvrError(
                DVR_ERROR_CODES.WRITE_FAILED,
                'Could not reserve recording output file'
            );
        }

        try {
            const stream = handle.createWriteStream();
            return {
                directory,
                targetPath: candidate,
                stream,
                close: () => closeStreamAndHandle(stream, handle!),
                unlinkIfEmpty: async () => {
                    try {
                        const fileStat = await stat(candidate);
                        if (fileStat.size === 0) {
                            await unlink(candidate).catch(() => undefined);
                            return true;
                        }
                    } catch {
                        // Already gone or unreadable.
                    }
                    return false;
                },
            };
        } catch {
            await handle.close().catch(() => undefined);
            await unlink(candidate).catch(() => undefined);
            throw new DvrError(
                DVR_ERROR_CODES.WRITE_FAILED,
                'Could not open recording write stream'
            );
        }
    }

    throw new DvrError(
        DVR_ERROR_CODES.WRITE_FAILED,
        'Exceeded maximum filename reservation attempts'
    );
}
