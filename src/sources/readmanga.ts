import { reqJson } from '../lib/http';
import { encodedChapterPath, httpUrl, publicSourceDoc } from './public';
import type { CatalogFilter, Chapter, Manga, Page, Source } from './types';

const WEB = 'https://1.readmanga.club';
const docFor = (url: string) => publicSourceDoc('ReadManga', url, { headers: { Referer: WEB + '/' } });

interface CatalogItem { name: string; picUrl?: string; elementId: { linkName: string }; category?: { name?: string } }
interface Catalog { list: CatalogItem[] }

async function catalogue(query: string, page: number, sort: string): Promise<Manga[]> {
  const url = new URL('/api/catalog/search', WEB);
  url.searchParams.set('offset', String(Math.max(0, page - 1) * 50));
  url.searchParams.set('sortType', sort);
  if (query) url.searchParams.set('q', query);
  const result = await reqJson<Catalog>(url.href, { headers: { Accept: 'application/json' } });
  if (!Array.isArray(result?.list)) throw new Error('ReadManga: формат поиска изменился');
  return result.list.filter((m) => m?.elementId?.linkName && m.name).map((m) => ({
    id: m.elementId.linkName,
    sourceId: 'readmanga',
    title: m.name,
    cover: httpUrl(m.picUrl, WEB)?.href || '',
    coverReferer: WEB,
    isComics: /комикс|comic/i.test(m.category?.name || ''),
  }));
}

export const readmanga: Source = {
  id: 'readmanga', name: 'ReadManga', lang: 'ru',
  popular: (page: number, _filter: CatalogFilter) => catalogue('', page, 'RATING'),
  search: (query: string, page: number, _filter: CatalogFilter) => catalogue(query, page, 'RATING'),
  async detail(id: string): Promise<Manga> {
    const doc = await docFor(`${WEB}/${encodeURIComponent(id)}`);
    const title = doc.querySelector('.cr-hero-names__main')?.textContent?.trim() ||
      doc.querySelector<HTMLMetaElement>('meta[itemprop="name"]')?.content;
    if (!title) throw new Error('ReadManga: тайтл не найден');
    const poster = doc.querySelector('.cr-hero-poster__img, .cr-hero-overlay__bg');
    const coverPath = poster?.getAttribute('src') || poster?.getAttribute('data-src') ||
      poster?.getAttribute('data-original') || poster?.getAttribute('data-bg') || '';
    const cover = httpUrl(coverPath, WEB)?.href || '';
    const isComics = /комикс|comic/i.test(
      doc.querySelector('.cr-hero-short-details, .cr-hero-container')?.textContent || '',
    );
    return { id, sourceId: 'readmanga', title, cover, coverReferer: WEB,
      isComics,
      description: doc.querySelector('.cr-description__content')?.textContent?.trim(),
      altTitles: Array.from(doc.querySelectorAll('#alt-names-dialog .modal-body .py-1'))
        .map((e) => e.textContent?.trim() || '').filter(Boolean) };
  },
  async chapters(id: string): Promise<Chapter[]> {
    const doc = await docFor(`${WEB}/${encodeURIComponent(id)}`);
    return Array.from(doc.querySelectorAll('tr.item-row:has(td > a):has(td.date:not(.text-info))'))
      .flatMap((row) => {
        const a = row.querySelector<HTMLAnchorElement>('a.chapter-link');
        if (!a) return [];
        const link = httpUrl(a.getAttribute('href'), WEB);
        if (link?.origin !== WEB || !link.pathname.startsWith(`/${encodeURIComponent(id)}/`)) return [];
        const path = link.pathname.slice(1);
        const parts = path.match(/\/vol(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)(?:\/|$)/i);
        const rawAttribute = row.querySelector('td.item-title')?.getAttribute('data-num');
        const raw = rawAttribute ? Number(rawAttribute) : Number.NaN;
        return [{ id: path, title: a.textContent?.trim() || path,
          number: parts?.[2] ?? (Number.isFinite(raw) ? String(raw / 10) : undefined),
          volume: parts?.[1],
          lang: 'ru' } satisfies Chapter];
      });
  },
  async pages(chapterId: string): Promise<Page[]> {
    const path = encodedChapterPath(chapterId);
    if (!path) throw new Error('ReadManga: неверный адрес главы');
    const chapterUrl = `${WEB}/${path}`;
    const doc = await docFor(chapterUrl);
    if (doc.querySelector('form.purchase-form, .mtr-message, a.save-mature')) throw new Error('ReadManga: глава требует доступа на сайте');
    const script = Array.from(doc.querySelectorAll('script')).find((s) => s.textContent?.includes('chapterInfo'))?.textContent || '';
    const start = Math.max(script.indexOf('rm_h.readerInit('), script.indexOf('rm_h.readerDoInit('));
    if (start < 0) throw new Error('ReadManga: данные страниц не найдены');
    const end = script.indexOf(');', start);
    const fragment = script.slice(start, end >= 0 ? end : undefined);
    const images = [...fragment.matchAll(/\[['"](.*?)['"],['"](.*?)['"],['"](.*?)['"].*?]/g)];
    if (!images.length) throw new Error('ReadManga: формат списка изображений изменился');
    return images.map((match) => {
      const [, host, middle, end] = match;
      let url = !middle && end.startsWith('/static/') ? `${WEB}${end}` :
        middle.endsWith('/manga/') ? `${host}${end}` : `${middle}${host}${end}`;
      if (url.startsWith('//')) url = `https:${url}`;
      const image = httpUrl(url.replace('//resh', '//h'), WEB);
      if (!image) throw new Error('ReadManga: неверный адрес изображения');
      return { url: image.href, referer: chapterUrl };
    });
  },
};
