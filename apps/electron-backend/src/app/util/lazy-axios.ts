/**
 * axios, evaluated by the first request instead of with the modules that
 * send requests.
 *
 * Those modules register their IPC handlers while the window is still
 * loading, and evaluating axios there costs tens of milliseconds of
 * main-thread time (it probes fetch and streams and pulls in http2, zlib and
 * form-data) that the page load then waits for. Main-process code imports
 * only types from 'axios' and reaches the client through this function.
 */
import type { AxiosStatic } from 'axios';

export function loadAxios(): AxiosStatic {
    const loaded = require('axios') as AxiosStatic & {
        default?: AxiosStatic;
    };
    return loaded.default ?? loaded;
}
