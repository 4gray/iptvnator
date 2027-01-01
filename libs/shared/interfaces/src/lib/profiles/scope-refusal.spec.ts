import { scopeRefusalOf } from './scope-refusal';

describe('shared scope refusal', () => {
    it.each(['profile_missing', 'profiles_disabled'] as const)(
        'recognizes HTTP 409 %s',
        (code) => {
            expect(scopeRefusalOf(409, { code })).toBe(code);
        }
    );

    it.each([200, 400, 401, 403, 404, 412, 500])(
        'does not mistake HTTP %i for a scope refusal',
        (status) => {
            expect(
                scopeRefusalOf(status, { code: 'profile_missing' })
            ).toBeNull();
        }
    );

    it.each([null, undefined, {}, { code: 409 }, { code: 'instance_changed' }])(
        'does not revoke a scope for an unknown HTTP 409 body %o',
        (body) => {
            expect(scopeRefusalOf(409, body)).toBeNull();
        }
    );
});
