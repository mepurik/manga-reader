import { httpUrl, publicSourceDoc } from './public';
import type { CatalogFilter, Chapter, Manga, Page, Source } from './types';

const WEB = 'https://inkstory.net';

const docFor = (url: string) => publicSourceDoc('InkStory', url);
const uuidPattern = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const chapterRecord = new RegExp(
  `\\$R\\[\\d+\\]=\\{id:"(${uuidPattern})",name:(?:null|"(?:[^"\\\\]|\\\\.)*"),` +
  String.raw`title:("(?:[^"\\]|\\.)*"),number:(\d+(?:\.\d+)?),volume:(null|\d+(?:\.\d+)?)(?=[,}])`, 'gi',
);

function chapterList(doc: Document, id: string): Chapter[] {
  for (const script of doc.querySelectorAll('script:not([src])')) {
    const list = script.textContent?.match(/\bchapters:\$R\[\d+\]=\[([\s\S]*?)\],canRead:/)?.[1];
    if (list === undefined) continue;
    const chapters = new Map<string, Chapter>();
    for (const [, uuid, title, number, volume] of list.matchAll(chapterRecord)) {
      chapters.set(uuid, { id: `${id}/${uuid}`, title: JSON.parse(title), number,
        volume: volume === 'null' ? undefined : volume, lang: 'ru' });
    }
    const records = [...list.matchAll(/\$R\[\d+\]=\{id:/g)].length;
    if (chapters.size !== records || (!records && list.trim())) break;
    return [...chapters.values()];
  }
  throw new Error('InkStory: полный список глав не найден в данных страницы');
}

function cards(doc: Document): Manga[] {
  const seen = new Set<string>();
  return Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href^="/content/"]'))
    .flatMap((a) => {
      const id = new URL(a.getAttribute('href') || '', WEB).pathname.match(/^\/content\/([^/]+)\/?$/)?.[1];
      if (!id || seen.has(id)) return [];
      const title = a.querySelector('p.line-clamp-2')?.textContent?.trim() ||
        a.querySelector('img')?.getAttribute('alt')?.trim();
      if (!title) return [];
      seen.add(id);
      const cover = a.querySelector('img')?.getAttribute('src');
      return [{
        id,
        sourceId: 'inkstory',
        title,
        cover: httpUrl(cover, WEB)?.href || '',
        coverReferer: WEB,
      } satisfies Manga];
    });
}

async function catalogue(page: number, search?: string): Promise<Manga[]> {
  const url = new URL('/content', WEB);
  if (page > 1) url.searchParams.set('page', String(page));
  if (search) url.searchParams.set('search', search);
  return cards(await docFor(url.href));
}

export const inkstory: Source = {
  id: 'inkstory',
  name: 'InkStory',
  lang: 'ru',
  popular: (page: number, _filter: CatalogFilter) => catalogue(page),
  search: (query: string, page: number, _filter: CatalogFilter) => catalogue(page, query),
  async detail(id: string): Promise<Manga> {
    const doc = await docFor(`${WEB}/content/${encodeURIComponent(id)}`);
    const meta = (key: string) => doc.querySelector<HTMLMetaElement>(`meta[property="og:${key}"]`)?.content || '';
    const title = doc.querySelector('h1')?.textContent?.trim() || meta('title');
    if (!title) throw new Error('InkStory: title not found');
    const alt = doc.querySelector('h3')?.textContent?.trim();
    return {
      id, sourceId: 'inkstory', title,
      altTitles: alt && alt !== title ? [alt] : [],
      cover: meta('image'), coverReferer: WEB,
      description: meta('description'),
    };
  },
  async chapters(id: string): Promise<Chapter[]> {
    return chapterList(await docFor(`${WEB}/content/${encodeURIComponent(id)}/chapters`), id);
  },
  async pages(chapterId: string): Promise<Page[]> {
    const [slug, uuid, extra] = chapterId.split('/');
    if (!slug || !new RegExp(`^${uuidPattern}$`, 'i').test(uuid) || extra !== undefined) {
      throw new Error('InkStory: неверный адрес главы');
    }
    const chapterUrl = `${WEB}/content/${encodeURIComponent(slug)}/${uuid}`;
    const doc = await docFor(chapterUrl);
    const images = new Map<number, string>();
    for (const script of doc.querySelectorAll('script:not([src])')) {
      for (const [, raw, index] of (script.textContent || '').matchAll(/\bimage:("(?:[^"\\]|\\.)*"),index:(\d+)\b/g)) {
        const url = httpUrl(JSON.parse(raw), WEB);
        if (url?.origin === 'https://static.inuko.me' && url.pathname.startsWith(`/chapters/${uuid}/`)) {
          images.set(Number(index), url.href);
        }
      }
    }
    const ordered = [...images.entries()].sort(([a], [b]) => a - b);
    if (!ordered.length || ordered.some(([index], i) => index !== i)) {
      throw new Error('InkStory: источник вернул неполный список страниц');
    }
    return ordered.map(([, url]) => ({ url, referer: chapterUrl }));
  },
};
