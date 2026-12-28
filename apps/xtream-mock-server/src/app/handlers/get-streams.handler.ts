import { edgeMediaExtension } from '@iptvnator/shared/marketing-fixtures';
import { Request, Response } from 'express';
import { getPortalData } from '../data-store.js';

export function handleGetLiveStreams(req: Request, res: Response): void {
    const { username = '', password = '', category_id } = req.query as Record<string, string>;
    const data = getPortalData(username, password);
    let { liveStreams } = data;
    if (category_id) {
        liveStreams = liveStreams.filter(s => String(s.category_id) === category_id);
    }
    if (data.scenario.edgeFixture) {
        // The proxy forwards headers but its synthetic request has no Express helpers.
        const origin = `${req.protocol ?? 'http'}://${req.headers.host}`;
        liveStreams = liveStreams.map((stream) => {
            const extension = edgeMediaExtension(stream.stream_id);
            return {
                ...stream,
                stream_icon: stream.stream_icon ? origin + stream.stream_icon : '',
                direct_source:
                    extension === 'mpd' || extension === 'mkv'
                        ? `${origin}/demo/live/${stream.stream_id}.${extension}`
                        : '',
            };
        });
    }
    res.json(liveStreams);
}

export function handleGetVodStreams(req: Request, res: Response): void {
    const { username = '', password = '', category_id } = req.query as Record<string, string>;
    let { vodStreams } = getPortalData(username, password);
    if (category_id) {
        vodStreams = vodStreams.filter(s => String(s.category_id) === category_id);
    }
    res.json(vodStreams);
}

export function handleGetSeriesStreams(req: Request, res: Response): void {
    const { username = '', password = '', category_id } = req.query as Record<string, string>;
    let { seriesItems } = getPortalData(username, password);
    if (category_id) {
        seriesItems = seriesItems.filter(s => String(s.category_id) === category_id);
    }
    res.json(seriesItems);
}
