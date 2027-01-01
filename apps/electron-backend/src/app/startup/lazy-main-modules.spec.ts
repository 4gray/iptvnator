import {
    evaluateLazyMainModulesIfDisabled,
    LAZY_MAIN_MODULES_DISABLE_ENV,
    loadAutoUpdater,
} from './lazy-main-modules';

const mockEvaluated: string[] = [];
const mockAutoUpdater = { name: 'auto-updater' };

jest.mock('axios', () => {
    mockEvaluated.push('axios');
    return { __esModule: true, default: {} };
});
jest.mock('electron-updater', () => {
    mockEvaluated.push('electron-updater');
    return { autoUpdater: mockAutoUpdater };
});

describe('lazy main-process modules', () => {
    beforeEach(() => {
        mockEvaluated.length = 0;
        jest.resetModules();
    });

    it('evaluates nothing by default', () => {
        expect(evaluateLazyMainModulesIfDisabled({})).toBe(false);
        expect(
            evaluateLazyMainModulesIfDisabled({
                [LAZY_MAIN_MODULES_DISABLE_ENV]: '0',
            })
        ).toBe(false);
        expect(mockEvaluated).toEqual([]);
    });

    it('evaluates axios and electron-updater when the kill switch is set', () => {
        expect(
            evaluateLazyMainModulesIfDisabled({
                [LAZY_MAIN_MODULES_DISABLE_ENV]: ' 1 ',
            })
        ).toBe(true);
        expect(mockEvaluated).toEqual(['axios', 'electron-updater']);
    });

    it('reads the kill switch from the process environment by default', () => {
        const saved = process.env[LAZY_MAIN_MODULES_DISABLE_ENV];
        process.env[LAZY_MAIN_MODULES_DISABLE_ENV] = '1';

        try {
            expect(evaluateLazyMainModulesIfDisabled()).toBe(true);
        } finally {
            if (saved === undefined) {
                delete process.env[LAZY_MAIN_MODULES_DISABLE_ENV];
            } else {
                process.env[LAZY_MAIN_MODULES_DISABLE_ENV] = saved;
            }
        }
    });

    it('evaluates electron-updater only when the updater is asked for', () => {
        expect(mockEvaluated).toEqual([]);

        expect(loadAutoUpdater()).toBe(mockAutoUpdater);
        expect(mockEvaluated).toEqual(['electron-updater']);
    });
});
