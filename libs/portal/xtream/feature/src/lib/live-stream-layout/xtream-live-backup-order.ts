/**
 * A source can be named by its address, login and password included. The
 * sources menu and screenshots of it show only the host then.
 */
export function liveSourceLabel(name: string): string {
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(name.trim())) return name;
    try {
        return new URL(name.trim()).hostname || name;
    } catch {
        return name;
    }
}
