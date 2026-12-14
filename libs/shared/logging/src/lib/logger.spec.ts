import { createLogger } from './logger';

describe('createLogger', () => {
    const globalWithNgDevMode = globalThis as typeof globalThis & {
        ngDevMode?: boolean;
    };
    const originalNgDevMode = globalWithNgDevMode.ngDevMode;

    afterEach(() => {
        jest.restoreAllMocks();
        if (originalNgDevMode === undefined) {
            delete globalWithNgDevMode.ngDevMode;
        } else {
            globalWithNgDevMode.ngDevMode = originalNgDevMode;
        }
    });

    it('prefixes every line with the scope', () => {
        const info = jest
            .spyOn(console, 'info')
            .mockImplementation(() => undefined);
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);

        const logger = createLogger('Downloads');
        logger.info('started', 3);
        logger.warn('slow');

        expect(info).toHaveBeenCalledWith('[Downloads]', 'started', 3);
        expect(warn).toHaveBeenCalledWith('[Downloads]', 'slow');
    });

    it('redacts credentials in strings, objects and errors', () => {
        const error = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        createLogger('Portal').error(
            'http://user:secret@example.com/live?password=hunter2',
            { password: 'hunter2', host: 'example.com' },
            new Error('token=abc123 rejected')
        );

        const output = JSON.stringify(error.mock.calls[0]);
        expect(output).not.toContain('secret');
        expect(output).not.toContain('hunter2');
        expect(output).not.toContain('abc123');
        expect(output).toContain('example.com');
    });

    it('keeps debug and info when ngDevMode is not defined (Electron main, workers)', () => {
        delete globalWithNgDevMode.ngDevMode;
        const debug = jest
            .spyOn(console, 'debug')
            .mockImplementation(() => undefined);

        createLogger('Worker').debug('tick');

        expect(debug).toHaveBeenCalledWith('[Worker]', 'tick');
    });

    it('silences debug and info but not warnings in Angular production builds', () => {
        globalWithNgDevMode.ngDevMode = false;
        const debug = jest
            .spyOn(console, 'debug')
            .mockImplementation(() => undefined);
        const info = jest
            .spyOn(console, 'info')
            .mockImplementation(() => undefined);
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);

        const logger = createLogger('App');
        logger.debug('a');
        logger.info('b');
        logger.warn('c');

        expect(debug).not.toHaveBeenCalled();
        expect(info).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith('[App]', 'c');
    });
});
