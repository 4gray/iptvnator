import { profileScope } from '@iptvnator/shared/interfaces/profiles';

export const url = 'https://library.test/api';
export const id = '11111111-2222-4333-8444-555555555555';
export const instance = 'synthetic-library';
export const defaultProfile = {
    id: 'default',
    scope: 'shared',
    name: 'Household',
    colour: '#123456',
    hasPin: false,
    kids: false,
    sortOrder: 0,
};
export const adult = {
    id,
    scope: profileScope(id),
    name: 'Robin',
    colour: '#123456',
    hasPin: true,
    kids: false,
    sortOrder: 1,
};
export const list = {
    enabled: true,
    revision: 1,
    profiles: [defaultProfile, adult],
};
export const info = {
    service: 'iptvnator',
    apiVersion: 1,
    instanceId: instance,
    storage: 'server',
    auth: 'token',
    capabilities: ['profiles-v1'],
};

export function fixture(
    callback: (path: string, init: RequestInit) => unknown
) {
    const requests: Array<{ path: string; init: RequestInit }> = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (input, init = {}) => {
        const path = String(input).replace(url + '/v1', '');
        requests.push({ path, init });
        const result = await callback(path, init);
        return result instanceof Response ? result : Response.json(result);
    };
    return {
        requests,
        restore: () => {
            globalThis.fetch = original;
        },
    };
}
