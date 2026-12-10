import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'vite';

const entries = {
  anilist: 'src/lib/anilist.ts',
  match: 'src/sources/match.ts',
  mangadex: 'src/sources/mangadex.ts',
  remanga: 'src/sources/remanga.ts',
};

const bundleModule = async (entry) => {
  const bundle = await build({
    configFile: false,
    logLevel: 'silent',
    build: { write: false, minify: false, lib: { entry, formats: ['es'] } },
  });
  const code = bundle[0].output.find((item) => item.type === 'chunk').code;
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
};

const [anilist, matcher, { mangadex }, { remanga }] = await Promise.all(Object.values(entries).map(bundleModule));
const ordinary = {
  sourceId: 'anilist',
  id: '32',
  anilistId: 32,
  title: 'The Lantern',
  altTitles: ['灯籠'],
  author: 'K. Ito',
  year: 2020,
  kind: 'manga',
  cover: '',
};
const parserTitle = {
  sourceId: 'mangadex',
  id: 'a',
  title: '灯籠',
  altTitles: ['Фонарь'],
  author: 'K. Ito',
  year: 2020,
  kind: 'manga',
  cover: '',
};

function mockHttp(handler) {
  globalThis.window = {
    api: {
      async http(value, opts) {
        const response = await handler(new URL(value), opts);
        return { status: 200, ok: true, text: JSON.stringify(response) };
      },
    },
  };
}

test('match a different language and reject contradictory editions and content', () => {
  assert(matcher.matchEvidence(ordinary, parserTitle) > 0);
  assert(matcher.matchEvidence(ordinary, { ...parserTitle, author: 'Ito K. (伊藤)' }) > 0);
  assert.equal(matcher.matchEvidence(ordinary, { ...parserTitle, title: 'The Lantern — Colored Edition', altTitles: ['灯籠'] }), undefined);
  assert.equal(matcher.matchEvidence(ordinary, { ...parserTitle, year: 2024 }), undefined);
  assert.equal(matcher.matchEvidence(ordinary, { ...parserTitle, author: 'Another author' }), undefined);
  assert.equal(matcher.matchEvidence(ordinary, { ...parserTitle, isHentai: true }), undefined);
  assert.equal(matcher.matchEvidence(ordinary, { ...parserTitle, sourceId: 'hentailib' }), undefined);
});

test('reject tied parser editions and prefer an independently supported match', async () => {
  const candidate = { ...parserTitle, author: undefined, year: undefined };
  const duplicate = { ...candidate, id: 'b' };
  const source = {
    search: async () => [candidate, duplicate],
    detail: async (id) => id === 'a' ? candidate : duplicate,
  };
  assert.equal(await matcher.findSourceTitle(source, ordinary, { lang: 'all' }), undefined);

  source.detail = async (id) => id === 'a' ? parserTitle : duplicate;
  assert.equal((await matcher.findSourceTitle(source, ordinary, { lang: 'all' })).id, 'a');
});

test('AniList cards retain canonical ID and exclude adult or unclassified results', async () => {
  mockHttp((url, opts) => {
    assert.equal(url.host, 'graphql.anilist.co');
    const { query, variables } = JSON.parse(opts.body);
    assert.match(query, /isAdult: false/);
    assert.equal(variables.search, 'The Lantern');
    return { data: { Page: { media: [
      { id: 32, title: { english: 'The Lantern' }, synonyms: ['灯籠'], isAdult: false, countryOfOrigin: 'KR' },
      { id: 33, isAdult: true },
      { id: 34 },
    ], pageInfo: { hasNextPage: true } } } };
  });
  const { items, hasMore } = await anilist.browseAniList(1, 'The Lantern', { lang: 'en' });
  assert.equal(items.length, 1);
  assert.equal(hasMore, true);
  const card = anilist.toAniListManga(items[0], 'en');
  assert.equal(card.sourceId, 'anilist');
  assert.equal(card.id, '32');
  assert.equal(card.kind, 'manhwa');
  assert(card.altTitles.includes('灯籠'));
});

test('MangaDex distinguishes malformed feeds, keeps volume boundaries and preserves page order', async () => {
  mockHttp(() => ({ unexpected: true }));
  await assert.rejects(mangadex.chapters('a', 'ru'), /unexpected list response/);

  mockHttp((url) => {
    if (url.pathname.endsWith('/feed')) {
      assert.deepEqual(url.searchParams.getAll('translatedLanguage[]'), ['ru']);
      return { data: [1, 2].map((volume) => ({
        id: 'ch-' + volume, attributes: { translatedLanguage: 'ru', chapter: '1', volume, pages: 2 },
      })) };
    }
    return { baseUrl: 'https://reader.example/', chapter: { hash: 'test', data: ['2.png', '1.png'], dataSaver: ['2.png'] } };
  });
  assert.deepEqual((await mangadex.chapters('a', 'ru')).map((ch) => ch.id), ['ch-1', 'ch-2']);
  assert.deepEqual((await mangadex.pages('ch-1')).map((page) => page.url), [
    'https://reader.example/data/test/2.png', 'https://reader.example/data/test/1.png',
  ]);
});

test('Remanga follows the next page, keeps chapter IDs unique and distinguishes erotica from explicit titles', async () => {
  mockHttp((url) => {
    if (url.pathname.endsWith('/search/')) {
      return { results: [
        { dir: 'mature', rus_name: 'Mature', type: { id: 1 }, issue_year: 2020, another_name: 'Title A / Title B', age_limit: 2, is_erotic: true, genres: [{ name: 'Эротика' }] },
        { dir: 'explicit', rus_name: 'Explicit', genres: [{ name: 'Хентай' }] },
      ] };
    }
    if (url.pathname.endsWith('/chapters/')) {
      const first = url.searchParams.get('page') === '1';
      return { next: first ? 'page-2' : null, results: first
        ? [{ id: 2, chapter: 2 }, { id: 1, chapter: 1, is_paid: true }]
        : [{ id: 2, chapter: 2 }, { id: 3, chapter: '0.5' }] };
    }
    return { content: { branches: [{ id: 1 }] } };
  });
  assert.deepEqual((await remanga.chapters('mature', 'ru')).map((chapter) => chapter.id), ['2', '3']);
  assert.deepEqual(await remanga.chapters('mature', 'en'), []);
  const normal = await remanga.search('fixture', 1, { lang: 'all', hentai: 'hide' });
  assert.deepEqual(normal.map((manga) => manga.id), ['mature']);
  assert.equal(normal[0].kind, 'manga');
  assert.equal(normal[0].year, 2020);
  assert.deepEqual(normal[0].altTitles, ['Title A', 'Title B']);
  assert.deepEqual((await remanga.search('fixture', 1, { lang: 'all', hentai: 'only' })).map((manga) => manga.id), ['explicit']);
});

test('Remanga reports that the chapter list requires purchase', async () => {
  mockHttp((url) => url.pathname.endsWith('/chapters/')
    ? { results: [{ id: 8, chapter: '1', is_paid: true }], next: null }
    : { content: { branches: [{ id: 2 }] } });
  await assert.rejects(remanga.chapters('paid', 'ru'), /require purchase/);
});
