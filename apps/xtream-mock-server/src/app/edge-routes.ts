import {
    EDGE_CHANNELS,
    EDGE_LOGO_DIRECTORY,
    edgeLogoResponse,
    edgeMediaExtension,
    edgeProgrammes,
} from '@iptvnator/shared/marketing-fixtures';
import type { Express } from 'express';
import { renderXmltv } from './demo-xmltv.js';

export function installEdgeRoutes(app: Express): void {
    app.get(`${EDGE_LOGO_DIRECTORY}:file`, (req, res) => {
        const logo = edgeLogoResponse(String(req.params['file']));
        res.status(logo.status)
            .type(logo.type)
            .set('Cache-Control', 'no-store')
            .send(logo.body);
    });

    app.get('/demo/edge.m3u8', (req, res) => {
        const origin = `${req.protocol}://${req.get('host')}`;
        const lines = [`#EXTM3U x-tvg-url="${origin}/demo/edge.xml"`];
        for (const channel of EDGE_CHANNELS) {
            // The guide-only row omits tvg-logo entirely. The no-logo row sends "".
            const logo = channel.logoPath ? origin + channel.logoPath : '';
            const attribute =
                channel.logo === 'guide' ? '' : ` tvg-logo="${logo}"`;
            lines.push(
                `#EXTINF:-1 tvg-id="${channel.epgId}" tvg-name="${channel.name}"${attribute} group-title="${channel.group.name}",${channel.name}`,
                `${origin}/demo/live/${channel.id}.${edgeMediaExtension(channel.id)}`
            );
        }
        res.type('audio/x-mpegurl')
            .set('Cache-Control', 'no-store')
            .send(lines.join('\n') + '\n');
    });

    app.get('/demo/edge.xml', (req, res) => {
        const origin = `${req.protocol}://${req.get('host')}`;
        const now = Math.floor(Date.now() / 1000);
        const channels = EDGE_CHANNELS.map((channel) => ({
            id: channel.epgId,
            name: channel.name,
            icon: channel.guideLogoPath ? origin + channel.guideLogoPath : '',
            programmes: () => edgeProgrammes(channel, now),
        }));
        res.type('application/xml')
            .set('Cache-Control', 'no-store')
            .send(renderXmltv(channels));
    });
}
