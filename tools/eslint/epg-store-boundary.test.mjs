import assert from 'node:assert/strict';
import { it } from 'node:test';
import { ESLint } from 'eslint';

it('keeps the XMLTV store in the Node runtimes even with renderer rule overrides', async () => {
    const rule = '@typescript-eslint/no-restricted-imports';
    const eslint = new ESLint({
        overrideConfigFile: 'eslint.config.mjs',
        ruleFilter: ({ ruleId }) => ruleId === rule,
    });
    const violations = async (filePath) => {
        const [result] = await eslint.lintText(
            "import { runEpgImport } from '@iptvnator/shared/epg-store';",
            { filePath }
        );
        assert.equal(result.fatalErrorCount, 0);
        return result.messages.filter((message) => message.ruleId === rule)
            .length;
    };
    for (const path of [
        'apps/web/src/main.ts',
        'apps/tv/src/main.tsx',
        'libs/services/src/index.ts',
        'libs/workspace/shell/feature/src/index.ts',
    ]) {
        assert.equal(await violations(path), 1, path);
    }
    for (const path of [
        'apps/electron-backend/src/main.ts',
        'apps/web-backend/src/main.ts',
    ]) {
        assert.equal(await violations(path), 0, path);
    }
});
