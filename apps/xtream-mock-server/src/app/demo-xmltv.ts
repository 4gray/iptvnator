import type { Express } from 'express';
import { gzipSync } from 'node:zlib';
import {
    generateSyntheticEpg,
    marketingProgramme,
    marketingSlug,
    renderMarketingM3u,
    MARKETING_LIVE_CHANNELS,
    type SyntheticEpgProgramme,
} from '@iptvnator/shared/marketing-fixtures';

/** A portable URL playlist, a playable local sample and matching XMLTV. */
export function installDemoGuideRoutes(app: Express): void {
    app.get(
        ['/demo/channels.m3u8', '/demo/manual.m3u8'],
        (request, response) => {
            const origin = `${request.protocol}://${request.get('host')}`;
            const mode = request.path.endsWith('/manual.m3u8')
                ? 'manual'
                : 'guided';
            response
                .type('audio/x-mpegurl')
                .set('Cache-Control', 'no-store')
                .send(renderMarketingM3u(origin, mode));
        }
    );
    app.get(['/demo/guide.xml', '/demo/guide.xml.gz'], (request, response) => {
        const origin = `${request.protocol}://${request.get('host')}`;
        const xml = renderDemoXmltv(origin);
        response.set('Cache-Control', 'no-store');
        if (request.path.endsWith('.gz')) {
            response.type('application/gzip').send(gzipSync(xml));
        } else {
            response.type('application/xml').send(xml);
        }
    });
}

export function renderDemoXmltv(origin: string, now = new Date()): string {
    const nowSeconds = Math.floor(now.getTime() / 1000);
    const channels = MARKETING_LIVE_CHANNELS.map((channel) => ({
        id: `${marketingSlug(channel.name)}.fictional`,
        name: channel.name,
        icon: `${origin}/assets/marketing/logo/${marketingSlug(channel.name)}.svg?size=256x256`,
        programmes: () =>
            generateSyntheticEpg(
                channel.name,
                nowSeconds - 2 * 86_400,
                nowSeconds + 7 * 86_400,
                channel.epgProgrammes
            ).map((programme) => {
                const { description, poster } = marketingProgramme(
                    programme.title,
                    channel.name
                );
                return {
                    ...programme,
                    description,
                    icon: poster ? origin + poster : undefined,
                };
            }),
    }));
    return renderXmltv(channels);
}

interface XmltvChannel {
    id: string;
    name: string;
    icon: string;
    programmes(): (SyntheticEpgProgramme & {
        description?: string;
        icon?: string;
    })[];
}

export function renderXmltv(channels: XmltvChannel[]): string {
    const lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE tv SYSTEM "xmltv.dtd">',
        '<tv generator-info-name="iptvnator-xtream-mock-server">',
    ];

    for (const channel of channels) {
        lines.push(
            `  <channel id="${escapeXml(channel.id)}">`,
            `    <display-name>${escapeXml(channel.name)}</display-name>`
        );
        if (channel.icon)
            lines.push(`    <icon src="${escapeXml(channel.icon)}" />`);
        lines.push('  </channel>');
    }

    for (const channel of channels) {
        for (const programme of channel.programmes()) {
            const title = programme.title;
            const description = programme.description;
            lines.push(
                `  <programme start="${formatXmltvDate(programme.start * 1000)}" stop="${formatXmltvDate(programme.stop * 1000)}" channel="${escapeXml(channel.id)}">`,
                `    <title>${escapeXml(title)}</title>`
            );
            if (description)
                lines.push(`    <desc>${escapeXml(description)}</desc>`);
            if (programme.category)
                lines.push(
                    `    <category>${escapeXml(programme.category)}</category>`
                );
            if (programme.icon)
                lines.push(`    <icon src="${escapeXml(programme.icon)}" />`);
            lines.push('  </programme>');
        }
    }

    lines.push('</tv>', '');
    return lines.join('\n');
}

function formatXmltvDate(timestamp: number): string {
    const date = new Date(timestamp);
    const pad = (value: number) => String(value).padStart(2, '0');
    return (
        `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
        `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())} +0000`
    );
}

function escapeXml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
