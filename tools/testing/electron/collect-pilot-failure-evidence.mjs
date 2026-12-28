import {
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    writeFileSync,
} from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const maxBytes = 32 * 1024 * 1024;
const maxFiles = 24;
const maxDepth = 5;
const priority = (name) =>
    name === 'error-context.md'
        ? 0
        : /^test-failed-\d+\.png$/.test(name)
          ? 1
          : name === 'trace.zip'
            ? 2
            : -1;

function scan(path, files, depth = 0) {
    if (depth > maxDepth || !existsSync(path)) return;
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return;
    for (const item of readdirSync(path, { withFileTypes: true })) {
        const child = join(path, item.name);
        if (item.isDirectory() && !item.isSymbolicLink()) {
            scan(child, files, depth + 1);
        } else if (item.isFile() && priority(item.name) >= 0) {
            const size = lstatSync(child).size;
            files.push({ child, size, priority: priority(item.name) });
        }
    }
}

/** Copy only bounded synthetic test failure diagnostics; omit videos and arbitrary files. */
export function collectFailureEvidence(root) {
    root = resolve(root);
    if (!lstatSync(root).isDirectory() || lstatSync(root).isSymbolicLink())
        throw new Error('Pilot root must be a real directory');
    const destination = join(root, 'failure-evidence');
    if (existsSync(destination))
        throw new Error('Evidence destination already exists');
    const files = [];
    for (const mode of ['serial', 'parallel']) {
        for (const shard of [3, 4]) {
            const ancestors = [
                join(root, mode),
                join(root, mode, 'pair-2'),
                join(root, mode, 'pair-2', 'shard-' + shard),
            ];
            if (
                ancestors.every(
                    (path) =>
                        existsSync(path) &&
                        lstatSync(path).isDirectory() &&
                        !lstatSync(path).isSymbolicLink()
                )
            )
                scan(join(ancestors.at(-1), 'artifacts'), files);
        }
    }
    files.sort(
        (a, b) => a.priority - b.priority || a.child.localeCompare(b.child)
    );
    mkdirSync(destination);
    let bytes = 0;
    let copied = 0;
    const entries = [];
    for (const file of files) {
        const name = relative(root, file.child).split(sep).join('/');
        if (copied >= maxFiles || bytes + file.size > maxBytes) {
            entries.push({ name, bytes: file.size, copied: false });
            continue;
        }
        const target = join(destination, ...name.split('/'));
        mkdirSync(resolve(target, '..'), { recursive: true });
        cpSync(file.child, target, { errorOnExist: true, force: false });
        copied++;
        bytes += file.size;
        entries.push({ name, bytes: file.size, copied: true });
    }
    const summary = { copied, bytes, maxFiles, maxBytes, entries };
    writeFileSync(
        join(destination, 'manifest.json'),
        JSON.stringify(summary, null, 2) + '\n'
    );
    return summary;
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(process.argv[1]).href
) {
    console.log(JSON.stringify(collectFailureEvidence(process.argv[2])));
}
