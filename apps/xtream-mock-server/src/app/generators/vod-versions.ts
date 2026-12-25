import type { RawVodDetails, RawVodStream } from './vod.generator.js';

/**
 * One film listed as 4K, FHD and HD streams inside a single portal, the shape
 * behind the version button of the movie page.
 */
const VERSIONS = [
    { tag: '4K', codec_name: 'hevc', width: 3840, height: 1600 },
    { tag: 'FHD', codec_name: 'h264', width: 1920, height: 800 },
    { tag: 'HD', codec_name: 'h264', width: 1280, height: 534 },
] as const;

/** Added to the original stream id, so no generated id is taken. */
const VERSION_ID_STEP = 500_000;

/** Replaces the first movie with its versions; the rest stays as it was. */
export function withVodVersions(streams: RawVodStream[]): RawVodStream[] {
    const [film, ...rest] = streams;
    return [
        ...VERSIONS.map(({ tag }, index) => ({
            ...film,
            name: `${film.name} ${tag}`,
            stream_id: film.stream_id + index * VERSION_ID_STEP,
        })),
        ...rest,
    ];
}

/** The stream the generated details are built from, without the tag. */
export function versionBaseStream(stream: RawVodStream): RawVodStream {
    const version = versionOf(stream);
    return version
        ? { ...stream, name: stream.name.slice(0, -version.tag.length - 1) }
        : stream;
}

/** States the version's picture size the way ffprobe-based panels do. */
export function withVersionVideo(
    details: RawVodDetails,
    stream: RawVodStream
): RawVodDetails {
    const version = versionOf(stream);
    if (!version || Array.isArray(details.info)) {
        return details;
    }
    const { codec_name, width, height } = version;
    return {
        ...details,
        info: { ...details.info, video: { codec_name, width, height } },
    };
}

function versionOf(stream: RawVodStream) {
    return VERSIONS.find(({ tag }) => stream.name.endsWith(` ${tag}`));
}
