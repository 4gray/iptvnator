/** Structural lines exclude fenced and indented code, retaining original offsets. */
export function markdownLines(source) {
    const lines = Array.isArray(source)
        ? source
        : source.replace(/\r\n/g, '\n').split('\n');
    let fence = null;
    let offset = 0;
    return lines.map((line, index) => {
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
            const open = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
            if (open && (open[1][0] !== '`' || !open[2].includes('`'))) {
                fence = { character: open[1][0], length: open[1].length };
                fenced = true;
            }
        }
        const row = {
            line,
            index,
            offset,
            fenced,
            root: fenced || /^(?: {4}|\t)/.test(line) ? null : line,
        };
        offset += line.length + 1;
        return row;
    });
}
