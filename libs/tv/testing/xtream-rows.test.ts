import { test } from 'node:test';
import assert from 'node:assert/strict';
import { first, MemoryStore, provider } from './catalog-fixtures';

const art = (name: string) => `https://images.example.test/${name}.jpg`;
/** A provider's whole movie row, of which a list needs only some fields. */
const row = () => ({
    num: 1,
    name: 'Fixture Film',
    title: 'Fixture Film',
    o_name: 'Original Fixture',
    original_name: 'Original Fixture',
    stream_type: 'movie',
    stream_id: 7,
    stream_icon: art('poster'),
    rating: '7.1',
    rating_5based: 3.6,
    added: '1700000000',
    last_modified: '1700000500',
    category_id: '3',
    category_ids: [3],
    container_extension: 'mkv',
    direct_source: '',
    custom_sid: null,
    tmdb_id: '123',
    year: '2020',
    releaseDate: '2020-02-02',
    genre: 'Drama',
    genres_str: null,
    country: 'Testland',
    plot: 'A plot the details bring.',
    description: 'A description the details bring.',
    cast: 'Fixture Actor',
    director: 'Fixture Director',
    youtube_trailer: 'fixture',
    backdrop_path: [art('one'), art('two')],
});

test('a downloaded Xtream list keeps only the fields the TV reads from a list', async () => {
    const store = new MemoryStore();
    const { client } = provider(store, async () => [row()]);
    const [item] = (await first(client)).items;
    assert.deepEqual(store.writes[0].rows, [
        {
            stream_id: 7,
            container_extension: 'mkv',
            direct_source: '',
            name: 'Fixture Film',
            title: 'Fixture Film',
            o_name: 'Original Fixture',
            original_name: 'Original Fixture',
            added: '1700000000',
            last_modified: '1700000500',
            category_id: '3',
            year: '2020',
            releaseDate: '2020-02-02',
            tmdb_id: '123',
            stream_icon: art('poster'),
            backdrop_path: art('one'),
            genre: 'Drama',
            genres_str: null,
            country: 'Testland',
        },
    ]);
    assert.equal(item.title, 'Fixture Film');
    assert.equal(item.poster, art('poster'));
    assert.equal(item.backdrop, art('one'));
    assert.equal(item.year, '2020');
    assert.equal(item.description, '', 'plot text comes with the details');
    // A movie still plays without asking for its details.
    const { url } = await client.resolve(item, new AbortController().signal);
    assert.match(url, /\/7\.mkv$/);
});

test('an empty list of backdrops is left out', async () => {
    const store = new MemoryStore();
    const { client } = provider(store, async () => [
        { ...row(), backdrop_path: [] },
    ]);
    await first(client);
    assert.equal('backdrop_path' in store.writes[0].rows[0], false);
});
