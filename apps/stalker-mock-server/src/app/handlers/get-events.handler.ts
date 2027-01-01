import type { Request, Response } from 'express';

/** The watchdog reports presence without changing authorization. */
export function handleGetEvents(_req: Request, res: Response): void {
    res.json({
        js: {
            data: {
                msgs: 0,
                additional_services_on: '1',
            },
        },
    });
}
