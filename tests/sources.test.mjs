import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'vite';
import { DOMParser } from 'linkedom';

globalThis.DOMParser = DOMParser;

async function bundle(entry) {
  const built = await build({
    configFile: false, logLevel: 'silent',
    build: { write: false, minify: false, lib: { entry, formats: ['es'] } },
  });
  const code = built[0].output.find((item) => item.type === 'chunk').code;
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
}

const [sources, ani, matcher, readerWindow, recovery, allhen] = await Promise.all([
  bundle('src/sources/index.ts'), bundle('src/lib/anilist.ts'), bundle('src/sources/match.ts'), bundle('src/sources/readerWindow.ts'), bundle('src/sources/chapterRecovery.ts'), bundle('src/sources/allhen.ts'),
]);

function mockHttp(handler) {
  const calls = [];
  globalThis.window = {
    ipc: { postMessage() { throw new Error('Public adapters must not call WebView IPC'); } },
    api: {
      async http(value, opts) {
        const url = new URL(value);
        calls.push(url);
        const { body, status = 200 } = await handler(url, opts);
        return { status, ok: status >= 200 && status < 300,
          text: typeof body === 'string' ? body : JSON.stringify(body) };
      },
    },
  };
  return calls;
}

const chapterHtml = (images) => `<html><body><main class="reader__pages">${images}</main></body></html>`;
const testFilter = { lang: 'all', adult: 'allow', hentai: 'hide' };

test('MangaDex requests JSON and reports HTML and browser checks separately', async () => {
  const source = sources.getSource('mangadex');
  mockHttp((_url, opts) => {
    assert.equal(opts.headers.Accept, 'application/json');
    return { body: '<!doctype html><title>Unavailable</title>' };
  });
  await assert.rejects(source.pages('chapter'), /api\.mangadex\.org: сервер вернул HTML вместо JSON/);
  mockHttp(() => ({ body: 'Bot challenge not passed, refresh this page' }));
  await assert.rejects(source.pages('chapter'), { status: 403, browserCheck: true });
});

test('InkStory reads chapters outside the rendered rows and orders only the requested chapter images', async () => {
  const first = '00000000-0000-0000-0000-000000000001';
  const second = '00000000-0000-0000-0000-000000000002';
  const cdn = 'https://static.inuko.me/chapters';
  mockHttp((url) => ({ body: url.pathname.endsWith('/chapters')
    ? `<a href="/content/sample/${first}">Read</a><script>window.data={chapters:$R[1]=[
       $R[2]={id:"${second}",name:null,title:"Глава 2",number:2,volume:1},
       $R[3]={id:"${first}",name:null,title:"Глава 1",number:1,volume:1}],canRead:!0};</script>`
    : `<script>window.data=[{image:"${cdn}/${first}/2.jpg",index:1},
       {image:"${cdn}/${second}/other.jpg",index:0},{image:"${cdn}/${first}/1.jpg",index:0}];</script>` }));
  const source = sources.getSource('inkstory');
  const chapters = await source.chapters('sample', 'ru');
  assert.deepEqual(chapters.map(({ number }) => number), ['2', '1']);
  assert.deepEqual((await source.pages(chapters[1].id)).map(({ url }) => url),
    [`${cdn}/${first}/1.jpg`, `${cdn}/${first}/2.jpg`]);
});

const manga = {
  sourceId: 'mangabuff', id: 'fixture-manga', title: 'Русское название',
  description: 'from parser', tags: ['parser tag'], rating: 10, cover: 'https://mangabuff.ru/raw.jpg',
};

test('ordinary parser metadata is excluded from all presentation records', () => {
  assert.deepEqual(sources.mangaPresentation(manga), {
    id: 'fixture-manga', sourceId: 'mangabuff', title: 'Русское название', cover: '',
  });
  const canonical = ani.toAniListManga({ id: 12, title: { english: 'Example' }, description: 'Canonical summary',
    coverImage: { large: 'https://static.example/cover.png' } }, 'en');
  const bound = { ...canonical, id: manga.id, sourceId: manga.sourceId };
  assert.equal(sources.mangaPresentation(bound).description, 'Canonical summary');
  assert.equal(sources.mangaPresentation(bound).cover, 'https://static.example/cover.png');
  assert.equal(sources.mangaPresentation({ ...manga, sourceId: 'hentailib' }).description, 'from parser');
});

test('MangaBuff searches, verifies title aliases and returns newest chapters and ordered reader images', async () => {
  const calls = mockHttp((url) => {
    if (url.pathname === '/search/suggestions') {
      assert.equal(url.searchParams.get('q'), 'Example');
      return { body: [{ slug: 'fixture-manga', name: 'Русское название', release: '2003-01-01' }] };
    }
    if (url.pathname.endsWith('/reader-chapters')) {
      return { body: { content: '<a href="/manga/fixture-manga/1/0.5">Chapter</a>' } };
    }
    if (url.pathname === '/manga/fixture-manga') return { body: `
      <html><head><meta property="og:title" content="Русское название / Example - Манга читать онлайн"></head>
      <body><h1 class="manga__name">Русское название</h1>
      <div class="manga__middle-links"><a>Манга</a><a>2003</a></div>
      <ul id="manga-details-author"><li><a>Японский Автор</a></li></ul>
      <div class="load-chapters-trigger"></div><section class="chapters__list">
        <a href="/manga/fixture-manga/1/1" data-chapter-date="06.11.2025">first</a>
        <a href="/manga/fixture-manga/1/2.5"><span class="chapters__name">Special</span></a>
        <a href="/manga/fixture-manga/1/1" data-chapter-date="06.11.2025">duplicate</a>
        <a href="https://external.example/manga/fixture-manga/2/3">untrusted origin</a>
      </section></body></html>` };
    return { body: chapterHtml(`
      <div class="reader__item" data-page="2"><img data-src="https://c3.mangabuff.ru/images/b.webp"></div>
      <div class="reader__item" data-page="1"><img src="https://c3.mangabuff.ru/images/a.webp"></div>`) };
  });
  const source = sources.getSource('mangabuff');
  const target = { id: '12', sourceId: 'anilist', title: 'Example', author: 'Japanese Author', cover: '', year: 2003 };
  const joined = await matcher.findSourceTitle(source, target, testFilter);
  assert.equal(joined?.id, 'fixture-manga');
  assert(joined.altTitles.includes('Example'));
  const chapters = await source.chapters('fixture-manga', 'ru');
  assert.deepEqual(chapters.map((chapter) => chapter.id), ['fixture-manga/1/2.5', 'fixture-manga/1/1', 'fixture-manga/1/0.5']);
  assert.equal(chapters[1].date, '2025-11-06');
  const pages = await source.pages('fixture-manga/1/1');
  assert.deepEqual(pages.map((page) => page.url), [
    'https://c3.mangabuff.ru/images/a.webp', 'https://c3.mangabuff.ru/images/b.webp',
  ]);
  assert.equal(pages[0].referer, 'https://mangabuff.ru/manga/fixture-manga/1/1');
  assert.equal(calls.filter((url) => url.pathname === '/manga/fixture-manga').length, 1);
});

test('MangaBuff reports a broken reader manifest and rejects missing pages', async () => {
  const source = sources.getSource('mangabuff');
  mockHttp(() => ({ body: chapterHtml(
    '<div class="reader__item" data-page="2"><img src="https://c3.mangabuff.ru/page.jpg"></div>',
  ) }));
  await assert.rejects(source.pages('missing-images/1/1'), /пропущены страницы/);
  mockHttp(() => ({ body: chapterHtml(
    '<div class="reader__item" data-page="1"><img src="https://other.example/page.jpg"></div>',
  ) }));
  await assert.rejects(source.pages('missing-images/1/1'), /неполный список/);
});

test('Com-X identifies the browser check after one HTTP request and never opens hidden WebView', async () => {
  const calls = mockHttp(() => ({ status: 404,
    body: '<html><head><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script></head></html>' }));
  const comx = sources.getSource('comx');
  await assert.rejects(comx.search('Example', 1, testFilter),
    /проверки в браузере/);
  assert.equal(calls.length, 1);
});

test('Com-X reads a public JSON assignment as data and rejects off-CDN paths', async () => {
  const source = sources.getSource('comx');
  mockHttp((url) => ({ body: url.pathname.includes('/reader/')
    ? '<html><script>window.__DATA__ = {"host":"images.example","images":["book/1.jpg","book/2.jpg"]};</script></html>'
    : '<html><script>window.__DATA__ = {"news_id":5,"chapters":[{"id":7,"number":1,"title":"Escaped \\"quote\\" }"},{"id":8,"number":2}]};</script></html>' }));
  assert.deepEqual((await source.chapters('5-fixture.html', 'all')).map((chapter) => chapter.id), ['5/8', '5/7']);
  assert.deepEqual((await source.pages('5/7')).map((page) => page.url), [
    'https://images.example/comix/book/1.jpg', 'https://images.example/comix/book/2.jpg',
  ]);
  mockHttp(() => ({ body: '<html><script>window.__DATA__ = {"host":"images.example","images":["https://else.example/a.png"]};</script></html>' }));
  await assert.rejects(source.pages('5/7'), /некорректный адрес/);
});

test('Madara resolves relative chapter and image URLs and surfaces a changed reader', async () => {
  const source = sources.getSource('manhwatop');
  mockHttp((url) => ({ body: url.pathname.startsWith('/chapter/')
    ? '<html><div class="page-break"><img data-src="/assets/page.jpg"></div></html>'
    : '<html><div class="page-content-listing"><ul><li class="wp-manga-chapter"><a href="/chapter/two/">Chapter 2</a></li><li class="wp-manga-chapter"><a href="/chapter/one/">Chapter 1</a></li></ul></div></html>' }));
  const chapters = await source.chapters('https://manhwatop.com/manga/fixture/', 'en');
  assert.deepEqual(chapters.map((chapter) => chapter.id), ['https://manhwatop.com/chapter/two/', 'https://manhwatop.com/chapter/one/']);
  assert.equal((await source.pages(chapters[0].id))[0].url, 'https://manhwatop.com/assets/page.jpg');
  mockHttp(() => ({ body: '<html><main>No reader markup here</main></html>' }));
  await assert.rejects(source.pages('https://manhwatop.com/chapter/two/'), /изображения главы недоступны/);
});

test('ReadManga adds the public site referer and reads the chapter manifest', async () => {
  const source = sources.getSource('readmanga');
  mockHttp((url, opts) => {
    assert.equal(opts.headers.Referer, 'https://1.readmanga.club/');
    if (url.pathname === '/fixture') return { body: `
      <html><body><h1 class="cr-hero-names__main">Fixture</h1>
      <table><tr class="item-row"><td class="item-title" data-num="10">
      <a class="chapter-link" href="/fixture/vol1/1">One</a></td><td class="date">2025</td></tr></table></body></html>` };
    return { body: `<html><script>const chapterInfo = {}; rm_h.readerInit(0,[["//img.example","/manga/","/one.jpg"]]);</script></html>` };
  });
  assert.equal((await source.detail('fixture')).title, 'Fixture');
  const chapters = await source.chapters('fixture', 'ru');
  assert.equal(chapters[0].id, 'fixture/vol1/1');
  assert.equal((await source.pages(chapters[0].id))[0].url, 'https://img.example/one.jpg');
});

test('source reader opens the selected chapter through a dedicated app IPC action', () => {
  const submitted = [];
  globalThis.window = { ipc: { postMessage: (message) => submitted.push(JSON.parse(message)) } };
  const target = readerWindow.sourceReaderTarget('comx', { titleId: '5-fixture.html', chapterId: '5/7' });
  assert.equal(target.url, 'https://com-x.life/reader/5/7');
  readerWindow.openSourceReader(target);
  assert.deepEqual(submitted, [{ action: 'open-source-reader', sourceId: 'comx', url: target.url }]);
  assert.equal(readerWindow.sourceReaderTarget('readmanga', { chapterId: 'acony/vol1/0' }).url,
    'https://1.readmanga.club/acony/vol1/0');
  assert.equal(readerWindow.sourceReaderTarget('allhen', { chapterId: '%D1%82%D0%B5%D1%81%D1%82/vol1/119' }).url,
    'https://20.allhen.online/%D1%82%D0%B5%D1%81%D1%82/vol1/119');
  assert.equal(readerWindow.sourceReaderTarget('allhen', { chapterId: 'fixture/vol1/119?branch=2' }).url,
    'https://20.allhen.online/fixture/vol1/119?branch=2');
  assert.equal(readerWindow.sourceReaderTarget('hentailib', { chapterId: 'fixture::number=119&volume=1&branch_id=4808' }).url,
    'https://hentailib.me/ru/manga/fixture/read/v1/c119?bid=4808');
  assert.equal(readerWindow.sourceReaderTarget('manhwatop', { chapterId: 'https://outside.test/' }).url,
    'https://manhwatop.com/');
  assert.equal(readerWindow.sourceReaderTarget('invalid', { query: 'Title' }), undefined);
});

test('chapter recovery selects the same volume and chapter without trusting an inconsistent numeric field', () => {
  const ch = { id: 'legacy', title: '17 - 99', number: '1699', lang: 'ru' };
  const correct = { id: 'right', title: 'Том 17 Глава 99', volume: '17', number: '99', lang: 'ru' };
  assert.equal(recovery.sameChapterIndex(ch, [{ ...correct, title: 'Other', volume: '16' }, correct], 'ru'), 1);
  assert.equal(recovery.sameChapterIndex(ch, [{ ...correct, title: 'Wrong', volume: '16' }], 'ru'), -1);
  assert.equal(recovery.sameChapterIndex(ch, [correct, { ...correct, id: 'duplicate' }], 'ru'), -1);
});

test('reader refreshes a broken chapter link and publishes only sources with a readable page', async () => {
  const calls = mockHttp((url) => {
    if (url.pathname === '/fixture') return { body: `
      <html><table><tr class="item-row"><td class="item-title" data-num="0">
        <a class="chapter-link" href="/fixture/vol1/57/revised">Updated</a>
      </td><td class="date">2026</td></tr></table></html>` };
    if (url.pathname === '/fixture/vol1/57/revised') return { body: `
      <html><script>const chapterInfo = {}; rm_h.readerInit(0,[["//new.example","/manga/","/one.jpg"]]);</script></html>` };
    if (url.pathname === '/api/search') return { body: { items: [{ slug: 'fixture', title: 'Fixture' }] } };
    if (url.pathname === '/api/manga/fixture') return { body: { slug: 'fixture', title: 'Fixture' } };
    if (url.pathname === '/api/manga/fixture/chapters') return { body: { items: [{ volume: 1, number: 57 }] } };
    if (url.pathname === '/manga/fixture/read/1/57') return { body: '<html><img alt="Страница 1" src="/api/img?u=invalid"></html>' };
    return { status: 404, body: '' };
  });
  const oldImage = globalThis.Image;
  globalThis.Image = class {
    async decode() {
      if (!new URL(this.src).searchParams.get('u').startsWith('https://new.example/')) throw new Error('Invalid image');
    }
  };
  try {
    const found = [];
    await recovery.discoverChapterAlternatives(
      { id: 'fixture', sourceId: 'readmanga', title: 'Fixture', cover: '' },
      { id: 'fixture/vol1/57', title: 'Legacy chapter' },
      { selectedSources: ['readmanga', 'mangastreak'] }, 'ru', (candidate) => found.push(candidate),
    );
    assert.deepEqual(found.map(({ chapters, index }) => chapters[index].id), ['fixture/vol1/57/revised']);
    assert.equal(found[0].pages[0].url, 'https://new.example/one.jpg');
    assert.equal(calls.filter((url) => url.pathname === '/fixture/vol1/57/revised').length, 1);
    assert(calls.some((url) => url.pathname === '/manga/fixture/read/1/57'));
  } finally {
    globalThis.Image = oldImage;
  }
});

test('AllHentai validates chapter links, reads coordinates and keeps encoded title IDs', async () => {
  mockHttp(() => ({ body: `<html><table><tr class="item-row">
    <td class="item-title" data-num="0"><a class="chapter-link" href="/%D1%82%D0%B5%D1%81%D1%82/vol1/57?branch=2">Chapter</a></td>
    <td class="date" data-date="15.11.26"></td>
  </tr></table>
  <a class="chapter-link" href="/%D1%82%D0%B5%D1%81%D1%82/vol1/57">Comment about an existing chapter</a>
  <a class="chapter-link" href="/%D1%82%D0%B5%D1%81%D1%82/vol1/56">Comment about another chapter</a>
  <a class="chapter-link" href="https://other.example/%D1%82%D0%B5%D1%81%D1%82/vol1/58">Different site</a></html>` }));
  const chapters = await sources.getSource('allhen').chapters('тест', 'ru');
  assert.deepEqual(chapters.map(({ id, volume, number, title, date }) => [id, volume, number, title, date]),
    [['%D1%82%D0%B5%D1%81%D1%82/vol1/57?branch=2', '1', '57', 'Chapter', '15.11.26']]);
});

const allhenChapter = 'https://20.allhen.online/fixture/vol1/57';
const allhenManifest = String.raw`
  <script>rm_h.readerInit('unrelated');</script>
  <script>rm_h.readerDoInit({ title: "Test ); title" }, [
    ['https://cdn.example', '', "/one.jpg?token=it's%20ok", 1, 2, '/static/deleted1.png'],
    ['https://cdn.example', '', '/two\'s.jpg', 1, 2, '/static/deleted1.png'],
  ]);</script>
`;

function parseAllhenFixture(html) {
  return allhen.parseAllhenPages(new DOMParser().parseFromString('<html>' + html + '</html>', 'text/html'), allhenChapter);
}

test('AllHentai uses the image list selected by the official reader, preserving its URL data', () => {
  const pages = parseAllhenFixture(allhenManifest + '<script>const flags = { blockedForAnonymous: false };</script>' +
    "<img id=\"mangaPicture\" data-src=\"https://cdn.example/one.jpg?token=it's%20ok\" src=\"/static/spinner.png\">");
  assert.deepEqual(pages.map(({ url, referer }) => [url, referer]), [
    ["https://cdn.example/one.jpg?token=it%27s%20ok", allhenChapter],
    ["https://cdn.example/two's.jpg", allhenChapter],
  ]);
});

test('AllHentai preserves unavailable pages and recognizes explicit account and purchase requirements', () => {
  assert.throws(() => parseAllhenFixture(allhenManifest), /получило заглушку/);
  assert.throws(() => parseAllhenFixture(allhenManifest + '<img id="mangaPicture" src="/static/deleted1.png">'), /получило заглушку/);
  assert.throws(() => parseAllhenFixture(allhenManifest + '<form class="purchase-form"></form>'), /покупку или подписку/);
  assert.throws(() => parseAllhenFixture('<script>UI.ViewContext.useContext("blockedForAnonymous");</script>'), /войти в аккаунт или подтвердить возраст/);
});

test('AllHentai accepts the legacy single-argument reader manifest', () => {
  const pages = parseAllhenFixture("<script>rm_h.initReader([['https://cdn.example', '', '/one.jpg']]);</script>");
  assert.equal(pages[0].url, 'https://cdn.example/one.jpg');
});

test('AllHentai strips the site parameter from persistent chapter IDs and image referers', async () => {
  const adapter = sources.getSource('allhen');
  mockHttp(() => ({ body: `<html><script>window.user_hash = 'fixture128';</script>
    <table><tr class="item-row"><td class="item-title"><a class="chapter-link" href="/fixture/vol1/128?branch=2&amp;d=fixture128">128</a></td></tr></table></html>` }));
  const [chapter] = await adapter.chapters('fixture', 'ru');
  assert.equal(chapter.id, 'fixture/vol1/128?branch=2');
  const pages = allhen.parseAllhenPages(new DOMParser().parseFromString(
    '<html><script>rm_h.initReader([["https://cdn.example", "", "/one.jpg"]]);</script></html>', 'text/html'),
    'https://20.allhen.online/fixture/vol1/128?d=fixture128');
  assert.equal(pages[0].referer, 'https://20.allhen.online/fixture/vol1/128');
});

test('Lib adapters fail an incomplete manifest instead of using the CDN root as a page', async () => {
  const lib = sources.getSource('mangalib');
  mockHttp((url) => ({ body: url.pathname.endsWith('/constants')
    ? { data: { imageServers: [{ id: 'main', site_ids: [1], url: 'https://cdn.example/files' }] } }
    : { data: { pages: [{ image: '/one.jpg' }, {}, { url: 'https://cdn.example/three.jpg' }] } } }));
  await assert.rejects(lib.pages('fixture::number=1&volume=1'), /неполный список/);
  mockHttp(() => ({ body: { data: { pages: [{ image: '//manga/one.jpg' }, { url: 'https://cdn.example/two.jpg' }] } } }));
  const pages = await lib.pages('fixture::number=1&volume=1');
  assert.deepEqual(pages.map((page) => page.url), ['https://cdn.example/files/manga/one.jpg', 'https://cdn.example/two.jpg']);
});

test('MangaStreak reads the exact chapter and preserves published image URLs in page order', async () => {
  const source = sources.getSource('mangastreak');
  const calls = mockHttp((url) => {
    if (url.pathname === '/api/search') return { body: { items: [{ slug: 'fixture', title: 'Example', titleEnglish: 'Example' }] } };
    if (url.pathname === '/api/manga/fixture') return { body: { title: 'Example', altTitles: ['Example title'] } };
    if (url.pathname.endsWith('/chapters')) return { body: { items: [{ number: 98, volume: 17 }, { number: 99, volume: 17 }] } };
    return { body: '<html><img alt="Страница 2" src="/api/img?u=b&amp;s=token2"><img alt="Страница 1" src="/api/img?u=a&amp;s=token1"></html>' };
  });
  const result = await source.search('Example', 1, { lang: 'ru', hentai: 'hide' });
  assert.equal(result[0].id, 'fixture');
  assert.equal((await source.detail('fixture')).altTitles[0], 'Example title');
  const chapters = await source.chapters('fixture', 'ru');
  const pages = await source.pages(chapters[0].id);
  assert.equal(chapters[0].id, 'fixture/17/99');
  assert.deepEqual(pages.map((page) => page.url), [
    'https://mangastreak.com/api/img?u=a&s=token1', 'https://mangastreak.com/api/img?u=b&s=token2',
  ]);
  assert.equal(calls.at(-1).pathname, '/manga/fixture/read/17/99');
});

test('MangaStreak verifies a localized title when site search omits the exact result', async () => {
  const source = sources.getSource('mangastreak');
  const title = 'Ателье колдовских колпаков';
  mockHttp((url) => {
    if (url.pathname === '/api/search') return { body: { items: [{ slug: 'atele-meyster', title: 'Ателье Мейстер' }] } };
    assert.equal(url.pathname, '/api/manga/atele-koldovskih-kolpakov');
    return { body: { slug: 'atele-koldovskih-kolpakov', title, titleEnglish: 'Tongari Boushi no Atelier' } };
  });
  const result = await source.search(title, 1, { lang: 'ru' });
  assert.equal(result[0].id, 'atele-koldovskih-kolpakov');
});
