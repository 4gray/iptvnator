// MPV and FFmpeg also print numeric stream IDs, ports and cache counters.
const HTTP_STATUS =
    /\b(?:HTTP(?:\/\d+(?:\.\d+)?)?(?:\s+(?:error|status(?:\s+code)?))?|server returned)[:\s]+(403|404)(?=\s|$|:)/i;

export function playerHttpStatus(output: string): string | undefined {
    const status = HTTP_STATUS.exec(output)?.[1];
    if (status) return status;
    if (/\b403 Forbidden\b/i.test(output)) return '403';
    if (/\b404 Not Found\b/i.test(output)) return '404';
    return undefined;
}
