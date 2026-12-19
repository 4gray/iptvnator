import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

/**
 * `libs/package.json` and every package manifest below it declare
 * `"sideEffects": false`. The bundlers read that as a promise: a library
 * module nobody uses a binding of can be dropped, so importing one component
 * from a library's `index.ts` no longer keeps every other file of that
 * library in the chunk (see `docs/architecture/performance-journeys.md`,
 * "Side-effect-free libraries").
 *
 * The promise holds only while library modules do nothing at import time. A
 * module that is imported for its effect alone (`import './register';`) would
 * silently disappear from production builds. This guard keeps the promise
 * true. It reports, in runtime library sources:
 *
 * - `manifest`: a `package.json` under `libs/` without `"sideEffects": false`;
 * - `bare-import`: an import without bindings of a workspace file or alias;
 *   a bare import of an npm package is fine, that package's own manifest
 *   decides;
 * - `top-level-statement`: a statement that runs at import time (a call, an
 *   assignment, a loop, a conditional) outside a declaration. A declaration
 *   with an initializer is fine: it is only kept, and only runs, when the
 *   declared name is used.
 *
 * `ALLOWED` names the statements that stay, each with its reason.
 */
export const ALLOWED = {
    // Sets a static default on the Artplayer class this same module
    // instantiates; the module is never loaded for the assignment alone.
    'libs/ui/playback/src/lib/art-player/art-player.component.ts': [
        'Artplayer.AUTO_PLAYBACK_TIMEOUT = 10000;',
    ],
};

const SOURCE_PATHSPECS = ['libs/*.ts', 'libs/*.tsx'];
const MANIFEST_PATHSPECS = ['libs/package.json', 'libs/*/package.json'];
const NOT_RUNTIME =
    /(?:\.(?:spec|test|stub|e2e)\.tsx?|\.spec-fixtures\.ts|\.d\.ts|(?:^|\/)(?:jest\.config|test-setup)\.ts)$|\/testing\//;
const WORKSPACE_SPECIFIER = /^(?:\.{1,2}\/|@iptvnator\/)/;

const RUNS_AT_IMPORT = new Set([
    ts.SyntaxKind.ExpressionStatement,
    ts.SyntaxKind.IfStatement,
    ts.SyntaxKind.ForStatement,
    ts.SyntaxKind.ForInStatement,
    ts.SyntaxKind.ForOfStatement,
    ts.SyntaxKind.WhileStatement,
    ts.SyntaxKind.DoStatement,
    ts.SyntaxKind.TryStatement,
    ts.SyntaxKind.SwitchStatement,
    ts.SyntaxKind.Block,
    ts.SyntaxKind.ThrowStatement,
]);

export function isRuntimeSource(file) {
    return !NOT_RUNTIME.test(file);
}

/** Findings of one `package.json` below `libs/`. */
export function findManifestFindings(file, source) {
    let manifest;
    try {
        manifest = JSON.parse(source);
    } catch {
        return [{ file, line: 1, kind: 'manifest', text: 'not valid JSON' }];
    }
    return manifest.sideEffects === false
        ? []
        : [
              {
                  file,
                  line: 1,
                  kind: 'manifest',
                  text: 'missing "sideEffects": false',
              },
          ];
}

/** Import-time effects of one runtime library source. */
export function findSourceFindings(file, source, allowed = ALLOWED) {
    const sourceFile = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
        file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );
    const kept = new Set(allowed[file] ?? []);
    const findings = [];
    const report = (node, kind) => {
        const text = node.getText(sourceFile);
        if (kept.has(text)) return;
        findings.push({
            file,
            line:
                sourceFile.getLineAndCharacterOfPosition(
                    node.getStart(sourceFile)
                ).line + 1,
            kind,
            text: text.split('\n')[0].slice(0, 100),
        });
    };
    for (const statement of sourceFile.statements) {
        if (ts.isImportDeclaration(statement)) {
            if (
                !statement.importClause &&
                WORKSPACE_SPECIFIER.test(statement.moduleSpecifier.text)
            ) {
                report(statement, 'bare-import');
            }
        } else if (RUNS_AT_IMPORT.has(statement.kind)) {
            // A string directive ('use strict') is an expression statement
            // that does nothing.
            if (
                ts.isExpressionStatement(statement) &&
                ts.isStringLiteral(statement.expression)
            ) {
                continue;
            }
            report(statement, 'top-level-statement');
        }
    }
    return findings;
}

function listFiles(rootDir, pathspecs) {
    // No shell: `cmd.exe` treats single quotes as literal characters.
    return execFileSync('git', ['ls-files', ...pathspecs], {
        cwd: rootDir,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
    })
        .trim()
        .split('\n')
        .filter(Boolean);
}

export async function collectFindings(rootDir) {
    const findings = [];
    const manifests = listFiles(rootDir, MANIFEST_PATHSPECS);
    if (!manifests.includes('libs/package.json')) {
        findings.push({
            file: 'libs/package.json',
            line: 1,
            kind: 'manifest',
            text: 'file is missing',
        });
    }
    for (const file of manifests) {
        findings.push(
            ...findManifestFindings(
                file,
                await readFile(path.join(rootDir, file), 'utf8')
            )
        );
    }
    const sources = listFiles(rootDir, SOURCE_PATHSPECS).filter(
        isRuntimeSource
    );
    for (const file of sources) {
        findings.push(
            ...findSourceFindings(
                file,
                await readFile(path.join(rootDir, file), 'utf8')
            )
        );
    }
    return { findings, manifests: manifests.length, sources: sources.length };
}

const isMain =
    process.argv[1] &&
    path.resolve(process.argv[1]) ===
        path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
    const { findings, manifests, sources } = await collectFindings(
        process.cwd()
    );
    if (findings.length > 0) {
        console.error(
            'Libraries are declared side-effect free ("sideEffects": false), so a module that only acts at import time is dropped from production builds. Move the effect into an exported function the consumer calls, or list the statement in ALLOWED with its reason:'
        );
        for (const { file, line, kind, text } of findings) {
            console.error(`- ${file}:${line} ${kind}: ${text}`);
        }
        process.exitCode = 1;
    } else {
        console.log(
            `Checked ${manifests} library manifests and ${sources} runtime library sources; none acts at import time.`
        );
    }
}
