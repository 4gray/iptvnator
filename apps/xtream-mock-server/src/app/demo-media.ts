import {
    DEMO_MEDIA_ROOT,
    DEMO_MOVIE_ROUTE,
    EDGE_MOVIE,
    demoLiveResponse,
    type DemoMediaProfile,
} from '@iptvnator/shared/marketing-fixtures';
import type { Express, Request, Response } from 'express';
import { join } from 'node:path';

const root = join(process.cwd(), DEMO_MEDIA_ROOT);

export function serveDemoLive(
    req: Request,
    res: Response,
    profile?: DemoMediaProfile
) {
    const file = req.path.slice(req.path.lastIndexOf('/') + 1);
    const media = demoLiveResponse(
        file,
        req.query['quality'],
        Date.now(),
        profile
    );
    res.set('Cache-Control', 'no-store');
    if ('status' in media) {
        res.status(media.status).end();
        return;
    }
    res.type(media.type);
    if ('body' in media) res.send(media.body);
    else if ('file' in media) res.sendFile(media.file, { root });
    else {
        res.flushHeaders();
        const timer = setTimeout(() => res.end(), media.stallMs);
        res.once('close', () => clearTimeout(timer));
    }
}

export function serveEdgeMovie(req: Request, res: Response) {
    if (
        req.params['streamId'] !== String(EDGE_MOVIE.id) ||
        req.params['ext'] !== 'mp4'
    ) {
        res.status(404).end();
        return;
    }
    res.type('video/mp4').sendFile('movie.mp4', { root });
}

export function installDemoMediaRoutes(app: Express) {
    app.get('/demo/live/:file', (req, res) => serveDemoLive(req, res));
    app.get(DEMO_MOVIE_ROUTE, (_req, res) =>
        res.type('video/mp4').sendFile('movie.mp4', { root })
    );
}
