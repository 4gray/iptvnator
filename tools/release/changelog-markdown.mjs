/** Remove surrounding blank lines without promoting indented examples to fences. */
export function trimBlankLines(source) {
    if (!source.trim()) return '';
    return source.replace(/^(?:[ \t]*\n)+|\n[ \t]*(?:\n[ \t]*)*$/g, '');
}

/** Structural lines exclude code and HTML comments, retaining original offsets. */
export function markdownLines(source) {
    const lines = Array.isArray(source)
        ? source
        : source.replace(/\r\n/g, '\n').split('\n');
    let fence = null;
    let comment = false;
    let offset = 0;
    return lines.map((line, index) => {
        const indented = /^(?: {4}| {0,3}\t)/.test(line);
        const startedInComment = comment;
        let content = line;
        if (!fence && (!indented || comment)) {
            let visible = '';
            for (let cursor = 0; cursor < line.length;) {
                if (comment) {
                    const end = line.indexOf('-->', cursor);
                    const next = end === -1 ? line.length : end + 3;
                    visible += ' '.repeat(next - cursor);
                    cursor = next;
                    comment = end === -1;
                } else if (line[cursor] === '\\') {
                    visible += line.slice(cursor, cursor + 2);
                    cursor += 2;
                } else if (line[cursor] === '`') {
                    const ticks = line.slice(cursor).match(/^`+/)[0];
                    const rest = line.slice(cursor + ticks.length);
                    const close = [...rest.matchAll(/`+/g)].find(
                        (match) => match[0].length === ticks.length
                    );
                    const next =
                        cursor +
                        ticks.length +
                        (close ? close.index + ticks.length : 0);
                    visible += line.slice(cursor, next);
                    cursor = next;
                } else if (line.startsWith('<!--', cursor)) {
                    comment = true;
                } else {
                    visible += line[cursor++];
                }
            }
            content = visible;
        }
        let fenced = fence !== null;
        if (fence) {
            const close = line.match(/^ {0,3}(`+|~+)[ \t]*$/);
            if (
                close &&
                close[1][0] === fence.character &&
                close[1].length >= fence.length
            )
                fence = null;
        } else {
            const open = content.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
            if (open && (open[1][0] !== '`' || !open[2].includes('`'))) {
                fence = { character: open[1][0], length: open[1].length };
                fenced = true;
            }
        }
        const row = {
            line,
            content,
            index,
            offset,
            fenced,
            root:
                fenced || indented
                    ? null
                    : !startedInComment && /^ {0,3}<!--.*-->[ \t]*$/.test(line)
                      ? line
                      : content.trim()
                        ? content
                        : null,
        };
        offset += line.length + 1;
        return row;
    });
}
