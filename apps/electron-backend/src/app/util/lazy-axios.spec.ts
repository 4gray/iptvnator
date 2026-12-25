import { loadAxios } from './lazy-axios';

const mockEvaluated = jest.fn();

describe('loadAxios', () => {
    beforeEach(() => {
        mockEvaluated.mockClear();
        jest.resetModules();
    });

    it('evaluates axios with the first call, not with the import', () => {
        jest.doMock('axios', () => {
            mockEvaluated();
            return { __esModule: true, default: { name: 'client' } };
        });

        expect(mockEvaluated).not.toHaveBeenCalled();
        expect(loadAxios()).toEqual({ name: 'client' });
        loadAxios();
        expect(mockEvaluated).toHaveBeenCalledTimes(1);
    });

    it('returns the client of the CommonJS build, which is the module itself', () => {
        const client = Object.assign(jest.fn(), { isAxiosError: jest.fn() });
        jest.doMock('axios', () => client);

        expect(loadAxios()).toBe(client);
    });
});
