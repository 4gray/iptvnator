import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import sharp from 'sharp';
import {
    listMarketingArtworkFixtures,
    type MarketingArtworkFixture,
} from './app/generators/marketing.generator.js';

type ArtworkKind = 'backdrop' | 'episode' | 'poster';
type ArtworkQuality = 'low' | 'medium' | 'high' | 'auto';
type RunMode = 'dry-run' | 'generate' | 'manifest' | 'validate';

interface ArtworkJob {
    kind: ArtworkKind;
    slug: string;
    title: string;
    contentType: 'movie' | 'series';
    file: string;
    width: number;
    height: number;
    bytes: number;
    prompt: string;
    tool: string;
    status: 'pending-human-review' | 'generated-and-visually-reviewed';
}

const workspaceRoot = process.cwd();
const assetRoot = path.join(
    workspaceRoot,
    'apps/xtream-mock-server/public/marketing'
);
const manifestPath = path.join(assetRoot, 'manifest.json');
const args = process.argv.slice(2);
const mode = getMode(args);
const model =
    getStringArg('--model') ??
    process.env['OPENAI_IMAGE_MODEL'] ??
    'gpt-image-2';
const quality =
    getQualityArg('--quality') ??
    getQuality(process.env['OPENAI_IMAGE_QUALITY']) ??
    'medium';
const force = args.includes('--force');
const limit = getNumberArg('--limit');
const delayMs = getNumberArg('--delay-ms') ?? 0;

// The curated prompts are part of the catalog. Only new titles need a draft.
function buildArtworkJobs(saved: ArtworkJob[]): ArtworkJob[] {
    const byFile = new Map(saved.map((job) => [job.file, job]));
    function job(
        fixture: MarketingArtworkFixture,
        kind: ArtworkKind,
        slug = fixture.slug
    ): ArtworkJob {
        const file = `${kind}/${slug}.webp`;
        const previous = byFile.get(file);
        const poster = kind === 'poster';
        return {
            kind,
            slug,
            title: fixture.name,
            contentType: fixture.contentType,
            file,
            width: poster ? 1024 : 1600,
            height: poster ? 1536 : 900,
            bytes: previous?.bytes ?? 0,
            prompt:
                previous?.prompt ??
                [
                    'Create original fictional streaming artwork with no logos, credits, real productions or recognizable actors.',
                    poster
                        ? `Portrait poster 2:3 with a single clear focal point and distinctive, readable title "${fixture.name}".`
                        : 'Wide text-free 16:9 production still. Compose the subjects on the right, with natural breathing room on the left.',
                    fixture.genre,
                    fixture.description,
                    'Use an understated, genre-specific palette, believable everyday details and natural light.',
                ].join(' '),
            tool: previous?.tool ?? model,
            status: previous?.status ?? 'pending-human-review',
        };
    }

    const fixtures = listMarketingArtworkFixtures();
    const jobs = fixtures.flatMap((f) => [
        job(f, 'poster'),
        job(f, 'backdrop'),
    ]);
    const series = fixtures.find((f) => f.slug === 'skyline-sentinels');
    if (!series) throw new Error('Episode fixture is missing from the catalog');
    return [
        ...jobs,
        ...[1, 2].map((n) =>
            job(series, 'episode', `${series.slug}-episode-${n}`)
        ),
    ];
}

function validateManifest(
    saved:
        | { version: number; outputFormat: string; assets: ArtworkJob[] }
        | undefined,
    allJobs: ArtworkJob[]
): void {
    if (
        saved?.version !== 2 ||
        saved.outputFormat !== 'webp' ||
        saved.assets.length !== allJobs.length
    ) {
        throw new Error('Artwork manifest does not match the catalog.');
    }
    const byFile = new Map<string, ArtworkJob>(
        saved.assets.map((item) => [item.file, item])
    );
    for (const job of allJobs) {
        const asset = byFile.get(job.file);
        if (
            !asset ||
            asset.title !== job.title ||
            asset.slug !== job.slug ||
            asset.kind !== job.kind ||
            asset.contentType !== job.contentType ||
            asset.width !== job.width ||
            asset.height !== job.height ||
            !asset.prompt?.trim() ||
            !asset.tool?.trim()
        ) {
            throw new Error(
                `Invalid or missing artwork manifest entry: ${job.file}`
            );
        }
    }
}

async function main(): Promise<void> {
    const saved = existsSync(manifestPath)
        ? JSON.parse(readFileSync(manifestPath, 'utf8'))
        : undefined;
    const allJobs = buildArtworkJobs(saved?.assets ?? []);
    const jobs = allJobs.slice(0, limit);
    function save() {
        writeFileSync(
            manifestPath,
            JSON.stringify(
                { version: 2, outputFormat: 'webp', assets: allJobs },
                null,
                2
            ) + '\n'
        );
    }
    if (mode === 'dry-run') {
        console.log(
            JSON.stringify(
                { model, quality, count: jobs.length, assets: jobs },
                null,
                2
            )
        );
        return;
    }
    if (mode === 'manifest') {
        save();
        return;
    }
    if (mode === 'generate') {
        const apiKey = process.env['OPENAI_API_KEY'];
        if (!apiKey)
            throw new Error('OPENAI_API_KEY is required for --generate.');
        for (const [index, job] of jobs.entries()) {
            const output = path.join(assetRoot, job.file);
            if (existsSync(output) && !force) continue;
            console.log(`[${index + 1}/${jobs.length}] generating ${job.file}`);
            const bytes = await requestImage(apiKey, job);
            mkdirSync(path.dirname(output), { recursive: true });
            const info = await sharp(bytes)
                .resize(job.width, job.height)
                .webp({ quality: 86 })
                .toFile(output);
            job.bytes = info.size;
            job.tool = model;
            job.status = 'pending-human-review';
            save();
            if (delayMs > 0 && index < jobs.length - 1) await sleep(delayMs);
        }
    } else {
        validateManifest(saved, allJobs);
    }

    for (const job of jobs) {
        const data = readFileSync(path.join(assetRoot, job.file));
        const image = sharp(data);
        const meta = await image.metadata();
        if (
            meta.format !== 'webp' ||
            meta.width !== job.width ||
            meta.height !== job.height ||
            data.length !== job.bytes
        ) {
            throw new Error(
                `Invalid format, dimensions or byte count for ${job.file}`
            );
        }
        await image.raw().toBuffer();
    }
    console.log(
        `Validated ${jobs.length} artwork assets and manifest: ${relativePath(manifestPath)}`
    );
}

async function requestImage(apiKey: string, job: ArtworkJob): Promise<Buffer> {
    const payload = {
        model,
        prompt: job.prompt,
        quality,
        size: job.kind === 'poster' ? '1024x1536' : '1536x864',
        output_format: 'webp',
        moderation: 'auto',
    };

    for (let attempt = 1; attempt <= 4; attempt += 1) {
        const response = await fetch(
            'https://api.openai.com/v1/images/generations',
            {
                body: JSON.stringify(payload),
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    'Content-Type': 'application/json',
                },
                method: 'POST',
            }
        );

        const body = await response.json().catch(() => undefined);

        if (response.ok) {
            const imageBase64 = readImageBase64(body);
            return Buffer.from(imageBase64, 'base64');
        }

        const message =
            readErrorMessage(body) ??
            `${response.status} ${response.statusText}`;
        if (
            (response.status === 429 || response.status >= 500) &&
            attempt < 4
        ) {
            const retryAfter = Number(response.headers.get('retry-after'));
            const waitMs = Number.isFinite(retryAfter)
                ? retryAfter * 1000
                : attempt * 15_000;
            console.warn(
                `OpenAI image request failed for ${job.file}: ${message}. Retrying in ${Math.round(
                    waitMs / 1000
                )}s.`
            );
            await sleep(waitMs);
            continue;
        }

        throw new Error(
            `OpenAI image request failed for ${job.file}: ${message}`
        );
    }

    throw new Error(`OpenAI image request failed for ${job.file}.`);
}

function readImageBase64(body: unknown): string {
    if (
        typeof body === 'object' &&
        body !== null &&
        'data' in body &&
        Array.isArray((body as { data: unknown }).data)
    ) {
        const first = (body as { data: Array<{ b64_json?: unknown }> }).data[0];
        if (typeof first?.b64_json === 'string' && first.b64_json.length > 0) {
            return first.b64_json;
        }
    }

    throw new Error('OpenAI response did not include data[0].b64_json.');
}

function readErrorMessage(body: unknown): string | undefined {
    if (
        typeof body === 'object' &&
        body !== null &&
        'error' in body &&
        typeof (body as { error?: { message?: unknown } }).error?.message ===
            'string'
    ) {
        return (body as { error: { message: string } }).error.message;
    }

    return undefined;
}

function getMode(argv: string[]): RunMode {
    const selectedModes = [
        argv.includes('--dry-run') ? 'dry-run' : undefined,
        argv.includes('--generate') ? 'generate' : undefined,
        argv.includes('--manifest') ? 'manifest' : undefined,
        argv.includes('--validate') ? 'validate' : undefined,
    ].filter(Boolean) as RunMode[];

    if (selectedModes.length > 1) {
        throw new Error(
            'Choose only one mode: --dry-run, --manifest, --generate, or --validate.'
        );
    }

    return selectedModes[0] ?? 'dry-run';
}

function getStringArg(name: string): string | undefined {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
}

function getNumberArg(name: string): number | undefined {
    const raw = getStringArg(name);
    if (raw === undefined) {
        return undefined;
    }

    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) {
        throw new Error(`${name} must be a non-negative number.`);
    }

    return value;
}

function getQualityArg(name: string): ArtworkQuality | undefined {
    return getQuality(getStringArg(name));
}

function getQuality(raw: string | undefined): ArtworkQuality | undefined {
    if (raw === 'low' || raw === 'medium' || raw === 'high' || raw === 'auto') {
        return raw;
    }

    if (raw === undefined) {
        return undefined;
    }

    throw new Error('Quality must be one of: low, medium, high, auto.');
}

function relativePath(filePath: string): string {
    return path.relative(workspaceRoot, filePath);
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
});
