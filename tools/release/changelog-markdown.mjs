/** Remove surrounding blank lines without promoting indented examples to fences. */
export function trimBlankLines(source) {
    if (!source.trim()) return '';
    return source.replace(/^(?:[ \t]*\n)+|\n[ \t]*(?:\n[ \t]*)*$/g, '');
}

function expandedTabs(line) {
    let result = '';
    for (const character of line)
        result +=
            character === '\t'
                ? ' '.repeat(4 - (result.length % 4))
                : character;
    return result;
}

function openingFence(line, containerIndent = 0) {
    const match = expandedTabs(line)
        .slice(containerIndent)
        .match(
            /^( {0,3}(?:(?:[-+*]|\d{1,9}[.)]) +)+)? {0,3}(`{3,}|~{3,})(.*)$/
        );
    return match && (match[2][0] !== '`' || !match[3].includes('`'))
        ? {
              character: match[2][0],
              length: match[2].length,
              indent: containerIndent + (match[1]?.length ?? 0),
          }
        : null;
}

function inlineClosingOffset(lines, index, cursor, ticks) {
    let distance = 0;
    for (let row = index; row < lines.length; row++) {
        if (
            row > index &&
            (!lines[row].trim() ||
                /^ {0,3}(?:#{1,6}\s|>|<|[-+*]\s|\d+[.)]\s|`{3,}|~{3,})/.test(
                    lines[row]
                ))
        )
            break;
        const text = lines[row].slice(row === index ? cursor : 0);
        const close = [...text.matchAll(/`+/g)].find(
            (match) => match[0].length === ticks.length
        );
        if (close) return distance + close.index + ticks.length;
        distance += text.length + 1;
    }
    return null;
}

/** Structural lines exclude code and HTML comments, retaining original offsets. */
export function markdownLines(source) {
    const lines = Array.isArray(source)
        ? source
        : source.replace(/\r\n/g, '\n').split('\n');
    let fence = null;
    let comment = false;
    const listIndents = [];
    let offset = 0;
    let inlineEnd = -1;
    return lines.map((line, index) => {
        const expanded = expandedTabs(line);
        const quoted = /^ {0,3}>/.test(line);
        const continuedInline = inlineEnd > offset;
        let topLevelBullet = false;
        // A fenced block in a list ends with its container, even without a closer.
        if (
            fence?.indent &&
            line.trim() &&
            !expanded.startsWith(' '.repeat(fence.indent))
        )
            fence = null;
        if (!fence && !comment && line.trim()) {
            const indentation = expanded.match(/^ */)[0].length;
            while (listIndents.length && indentation < listIndents.at(-1))
                listIndents.pop();
            const thematic =
                /^ {0,3}(?:(?:\* *){3,}|(?:- *){3,}|(?:_ *){3,})$/.test(
                    expanded
                );
            const item =
                !thematic &&
                expanded.match(
                    /^( *)(?:[-+*]|\d{1,9}[.)])(?: {1,4}(?=\S)| *$)/
                );
            if (item && indentation - (listIndents.at(-1) ?? 0) <= 3) {
                topLevelBullet = listIndents.length === 0;
                listIndents.push(
                    item[0].trimEnd() === expanded.trimEnd()
                        ? item[0].trimEnd().length + 1
                        : item[0].length
                );
            }
        }
        const containerIndent = listIndents.at(-1) ?? 0;
        const indented = /^(?: {4}| {0,3}\t)/.test(line);
        const startedInComment = comment;
        const open =
            !fence && !comment && !quoted
                ? openingFence(line, containerIndent)
                : null;
        let content = line;
        if (!fence && !open && (!quoted || comment) && (!indented || comment)) {
            let visible = '';
            for (let cursor = 0; cursor < line.length;) {
                if (comment) {
                    const end = line.indexOf('-->', cursor);
                    const next = end === -1 ? line.length : end + 3;
                    visible += ' '.repeat(next - cursor);
                    cursor = next;
                    comment = end === -1;
                } else if (offset + cursor < inlineEnd) {
                    const next = Math.min(line.length, inlineEnd - offset);
                    visible += line.slice(cursor, next);
                    cursor = next;
                } else if (line[cursor] === '\\') {
                    visible += line.slice(cursor, cursor + 2);
                    cursor += 2;
                } else if (line[cursor] === '`') {
                    const ticks = line.slice(cursor).match(/^`+/)[0];
                    const close = inlineClosingOffset(
                        lines,
                        index,
                        cursor + ticks.length,
                        ticks
                    );
                    inlineEnd =
                        close === null
                            ? -1
                            : offset + cursor + ticks.length + close;
                    const next =
                        close === null
                            ? cursor + ticks.length
                            : Math.min(line.length, inlineEnd - offset);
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
            const close = expandedTabs(line)
                .slice(fence.indent)
                .match(/^ {0,3}(`+|~+)[ \t]*$/);
            if (
                close &&
                close[1][0] === fence.character &&
                close[1].length >= fence.length
            )
                fence = null;
        } else if (open) {
            fence = open;
            fenced = true;
        }
        const row = {
            line,
            content,
            index,
            offset,
            fenced,
            quoted,
            indented,
            topLevelBullet,
            root:
                fenced ||
                quoted ||
                indented ||
                continuedInline ||
                containerIndent > 0
                    ? null
                    : !startedInComment && /^ {0,3}<!--.*-->[ \t]*$/.test(line)
                      ? line.replace(/^ {1,3}(?=\S)/, '')
                      : content.trim()
                        ? content.replace(/^ {1,3}(?=\S)/, '')
                        : null,
        };
        offset += line.length + 1;
        return row;
    });
}
