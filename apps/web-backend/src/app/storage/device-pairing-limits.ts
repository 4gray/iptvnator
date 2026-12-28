import express, { type Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { DevicePairingStore } from './device-pairing-store';
import { maxTvOAuthCodeLength } from './tv-oauth-enrollment';

export function mountDevicePairingLimits(
    router: Router,
    store: DevicePairingStore,
    cloudflare: boolean
): void {
    const pairingPaths = ['/device-pairing', '/devices'];
    router.use(pairingPaths, (_req, res, next) => {
        res.set('Cache-Control', 'no-store');
        next();
    });
    const json = express.json({ limit: '4kb' });
    const pairingLimit = rateLimit({
        windowMs: 60_000,
        limit: 120,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        keyGenerator: (req, res) =>
            res.locals.claimPollKey ??
            ipKeyGenerator(req.socket.remoteAddress ?? 'unknown'),
    });
    // Devices behind one tunnel share a peer address. Only a live claim's owner gets its polling budget.
    const tvClaim = '/device-pairing/tv-oauth/claim';
    const polls = ['/device-pairing/complete'];
    if (cloudflare) polls.push(tvClaim);
    router.post(polls, (req, res, next) => {
        json(req, res, (error) => {
            if (error) {
                void pairingLimit(req, res, (limitError) =>
                    next(limitError ?? error)
                );
                return;
            }
            if (req.path === tvClaim) {
                if (store.tvOAuth.owns(req.body?.state, req.body?.proof))
                    res.locals.claimPollKey = 'tv:' + req.body.state;
            } else if (
                store.ownsClaim(req.body?.claimId, req.body?.claimSecret)
            )
                res.locals.claimPollKey = 'claim:' + req.body.claimId;
            next();
        });
    });
    router.use(pairingPaths, pairingLimit);
    if (cloudflare) {
        // Only the authenticated phone posts an OAuth code. Account for
        // JSON escapes and the state field without raising other body limits.
        router.post(
            '/device-pairing/tv-oauth/complete',
            express.json({ limit: 6 * maxTvOAuthCodeLength + 1024 })
        );
    }
    router.use(pairingPaths, json);
}
