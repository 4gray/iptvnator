import type { Express } from 'express';
import { join } from 'node:path';
import {
    DEMO_MEDIA_ROOT,
    DEMO_MOVIE_ROUTE,
    demoLiveResponse,
    EDGE_LOGO_DIRECTORY,
    edgeLogoResponse,
} from '@iptvnator/shared/marketing-fixtures';

export function installDemoMediaRoutes(app: Express) {
    app.get(`${EDGE_LOGO_DIRECTORY}:file`, (req, res) => {
        const logo = edgeLogoResponse(String(req.params['file']));
        res.status(logo.status)
            .type(logo.type)
            .set('Cache-Control', 'no-store')
            .send(logo.body);
    });

    const mediaRoot = join(process.cwd(), DEMO_MEDIA_ROOT);
    app.get(DEMO_MOVIE_ROUTE, (_req, res) =>
        res.type('video/mp4').sendFile('movie.mp4', { root: mediaRoot })
    );
    app.get('/demo/live/:file', (req, res) => {
        const media = demoLiveResponse(
            req.params.file,
            req.query['quality'],
            Date.now()
        );
        res.set('Cache-Control', 'no-store');
        if ('status' in media) {
            res.status(media.status).end();
            return;
        }
        res.type(media.type);
        if ('body' in media) res.send(media.body);
        else if ('file' in media) res.sendFile(media.file, { root: mediaRoot });
        else {
            res.flushHeaders();
            const timer = setTimeout(() => res.end(), media.stallMs);
            res.once('close', () => clearTimeout(timer));
        }
    });
}
