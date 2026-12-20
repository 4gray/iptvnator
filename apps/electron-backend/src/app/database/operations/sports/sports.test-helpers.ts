import Database from 'better-sqlite3';

/** An empty in-memory database; each spec creates the tables it reads. */
export function memoryDb(): Database.Database {
    return new Database(':memory:');
}

/** `span` local days starting at local midnight of `day` (YYYY-MM-DD). */
export function dayWindow(day: string, span: number): { from: Date; to: Date } {
    const [y, m, d] = day.split('-').map(Number);
    const from = new Date(y, m - 1, d, 0, 0, 0, 0);
    const to = new Date(from);
    to.setDate(to.getDate() + span);
    return { from, to };
}
