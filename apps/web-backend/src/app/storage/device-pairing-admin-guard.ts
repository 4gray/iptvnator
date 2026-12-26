import type { RequestHandler } from 'express';
import { matchesAccessToken } from './access-guard';
import { hostedIngressOrigin, isHostedWorkerRequest } from '../hosted-ingress';

export function createDeviceAdminGuard(
    sharedToken: string,
    workerOnly: boolean
): RequestHandler {
    return (req, res, next) => {
        if (isHostedWorkerRequest(req)) {
            next();
            return;
        }
        const local =
            !workerOnly &&
            !hostedIngressOrigin(req) &&
            req.socket.remoteAddress === '127.0.0.1' &&
            req.socket.localAddress === '127.0.0.1' &&
            req.get('host') === `127.0.0.1:${req.socket.localPort}`;
        if (
            !local ||
            !matchesAccessToken(req.get('authorization'), sharedToken)
        ) {
            res.sendStatus(403);
            return;
        }
        next();
    };
}
