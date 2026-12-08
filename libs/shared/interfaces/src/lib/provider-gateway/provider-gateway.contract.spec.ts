import { providerGatewayFailure } from './provider-gateway.contract';

describe('providerGatewayFailure', () => {
    it('serializes the bytes the web backend always sent, with or without a code', () => {
        expect(JSON.stringify(providerGatewayFailure(502, 'Bad gateway'))).toBe(
            '{"message":"Bad gateway","status":502}'
        );
        expect(
            JSON.stringify(
                providerGatewayFailure(
                    413,
                    'Too large',
                    'PROVIDER_RESPONSE_TOO_LARGE'
                )
            )
        ).toBe(
            '{"message":"Too large","status":413,"code":"PROVIDER_RESPONSE_TOO_LARGE"}'
        );
    });
});
