import assert from 'node:assert/strict';
import { it } from 'node:test';
import { ESLint } from 'eslint';

it('keeps the XMLTV store in the Node runtimes even with renderer rule overrides', async () => {
    const eslint = new ESLint({
        overrideConfigFile: 'eslint.config.mjs',
        ruleFilter: ({ ruleId }) =>
            [
                '@typescript-eslint/no-restricted-imports',
                'no-restricted-syntax',
            ].includes(ruleId),
    });
    const violations = async (filePath) => {
        const [result] = await eslint.lintText(
            [
                "import { runEpgImport } from '@iptvnator/shared/epg-store';",
                "export * from '@iptvnator/shared/epg-store';",
                "const load = () => import('@iptvnator/shared/epg-store');",
                "const query = () => import('@iptvnator/shared/epg-store/queries');",
                'const lazy = () => import(`@iptvnator/shared/epg-store`);',
                'const lazyQuery = () => import(`@iptvnator/shared/epg-store/queries`);',
                "const direct = require('@iptvnator/shared/epg-store');",
                'const unrelated = () => import(`@iptvnator/shared/epg-store-other`);',
                "const other = () => import('@iptvnator/shared/epg-store-other');",
            ].join('\n'),
            { filePath }
        );
        assert.equal(result.fatalErrorCount, 0);
        return result.messages.map((message) => message.line);
    };
    for (const path of [
        'apps/web/src/main.ts',
        'apps/tv/src/main.tsx',
        'libs/services/src/index.ts',
        'libs/workspace/shell/feature/src/index.ts',
    ]) {
        assert.deepEqual(await violations(path), [1, 2, 3, 4, 5, 6, 7], path);
    }
    for (const path of [
        'apps/electron-backend/src/main.ts',
        'apps/web-backend/src/main.ts',
    ]) {
        assert.deepEqual(await violations(path), [], path);
    }
});
