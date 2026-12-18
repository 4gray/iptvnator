import { isConnectionLimitProxyStatus } from './proxy-status.util';

describe('isConnectionLimitProxyStatus', () => {
    it.each([
        [
            'a token intermediary',
            'media-gateway; error=connection_limit_reached',
        ],
        ['no space after the semicolon', 'gw;error=connection_limit_reached'],
        ['a hostname', 'proxy.example.test; error=connection_limit_reached'],
        [
            'a quoted intermediary',
            '"edge, eu; 1"; error=connection_limit_reached',
        ],
        [
            'other parameters around it',
            'gw; next-hop="origin.example.test:8080"; error=connection_limit_reached; details="all 2 in use"',
        ],
        [
            'an earlier intermediary without an error',
            'origin-cache.example.test, gw; error=connection_limit_reached',
        ],
        [
            'a later intermediary without an error',
            'gw; error=connection_limit_reached , cdn.example.test; received-status=503',
        ],
        [
            'the last value of a repeated key',
            'gw; error=dns_timeout; error=connection_limit_reached',
        ],
        [
            'every kind of parameter value',
            'gw; received-status=503; next-protocol=:aDI=:; x=?1; y=1.5; z; error=connection_limit_reached',
        ],
        [
            'the largest numbers and unpadded or empty binary',
            'gw; a=123456789012345; b=-123456789012.123; c=:aDI:; d=:aA:; e=::; error=connection_limit_reached',
        ],
    ])('recognizes the error with %s', (_case, field) => {
        expect(isConnectionLimitProxyStatus(field)).toBe(true);
    });

    it.each([
        ['no field', undefined],
        ['an empty field', ''],
        ['an intermediary without an error', 'media-gateway'],
        ['another error', 'gw; error=connection_refused'],
        ['a longer token', 'gw; error=connection_limit_reached_soon'],
        ['a shorter token', 'gw; error=connection_limit'],
        ['a different case', 'gw; error=Connection_Limit_Reached'],
        ['a quoted value', 'gw; error="connection_limit_reached"'],
        ['a lookalike key', 'gw; x-error=connection_limit_reached'],
        ['a key ending in error', 'gw; last_error=connection_limit_reached'],
        [
            'the text inside details',
            'gw; error=http_request_error; details="error=connection_limit_reached"',
        ],
        [
            'the text inside a quoted intermediary',
            '"gw; error=connection_limit_reached"',
        ],
        [
            'a value overridden by a later one',
            'gw; error=connection_limit_reached; error=dns_timeout',
        ],
        ['free text', 'error=connection_limit_reached'],
        ['a sentence', 'All connections busy: connection_limit_reached'],
        [
            'an unterminated string',
            'gw; details="oops; error=connection_limit_reached',
        ],
        ['an inner list', '(a b); error=connection_limit_reached'],
        ['an empty member', 'gw; error=connection_limit_reached,'],
        ['an invalid key', 'gw; Error=connection_limit_reached'],
        ['a bare error key', 'gw; error'],
        [
            'an unquoted value with a space',
            'p; details=not valid; error=connection_limit_reached',
        ],
        ['an empty value', 'p; error=connection_limit_reached; details='],
        [
            'a string with an invalid escape',
            'p; details="a\\b\\x"; error=connection_limit_reached',
        ],
        [
            'a string with a control character',
            'p; details="a\tb"; error=connection_limit_reached',
        ],
        [
            'text after a closed string',
            'p; details="a"b; error=connection_limit_reached',
        ],
        ['a space before the semicolon', 'p ; error=connection_limit_reached'],
        [
            'a space before a later semicolon',
            'p; received-status=503 ; error=connection_limit_reached',
        ],
        [
            'a space around the equals sign',
            'p; error = connection_limit_reached',
        ],
        [
            'a decimal with too many integer digits',
            'gw; error=connection_limit_reached; x=1234567890123.1',
        ],
        [
            'an integer with too many digits',
            'gw; error=connection_limit_reached; x=1234567890123456',
        ],
        [
            'binary that cannot be decoded',
            'gw; error=connection_limit_reached; x=:a:',
        ],
        [
            'binary with padding that does not fit',
            'gw; error=connection_limit_reached; x=:aDIx=:',
        ],
    ])('ignores %s', (_case, field) => {
        expect(isConnectionLimitProxyStatus(field)).toBe(false);
    });
});
