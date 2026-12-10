import { reqJson } from '../lib/http';
import { httpUrl, publicSourceDoc } from './public';
import type { Chapter, Manga, Page, Source } from './types';

const WEB = 'https://mangabuff.ru';
const NAME = 'MangaBuff';
const SLUG = /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u;
const CHAPTER = /^\/manga\/([^/]+)\/(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)\/?$/;
const TITLE = /^\/manga\/([^/]+)\/?$/;

function slugUrl(id: string): string {
  if (!SLUG.test(id)) throw new Error('MangaBuff: неверный идентификатор тайтла');
  return `${WEB}/manga/${encodeURIComponent(id)}`;
}

function kind(text: string | undefined): Manga['kind'] {
  if (/манхва|manhwa/i.test(text || '')) return 'manhwa';
  if (/маньхуа|manhua/i.test(text || '')) return 'manhua';
  if (/манга|manga/i.test(text || '')) return 'manga';
}

function titleId(href: string | null): string | undefined {
  const url = httpUrl(href, WEB);
  if (url?.origin !== WEB) return;
  const slug = url.pathname.match(TITLE)?.[1];
  if (!slug) return;
  try {
    const id = decodeURIComponent(slug);
    if (SLUG.test(id) && id !== 'top') return id;
  } catch {}
}

function readChapterLinks(list: ParentNode, id: string): Map<string, Chapter> {
  const chapters = new Map<string, Chapter>();
  for (const link of list.querySelectorAll('a[href]')) {
    const url = httpUrl(link.getAttribute('href'), WEB);
    const match = url?.origin === WEB ? url.pathname.match(CHAPTER) : null;
    if (!match || match[1] !== encodeURIComponent(id) && match[1] !== id) continue;
    const [, , volume, number] = match;
    const chapterId = `${id}/${volume}/${number}`;
    const name = link.querySelector('.chapters__name, .reader-chapters__name')?.textContent?.trim();
    const date = link.getAttribute('data-chapter-date')?.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    chapters.set(chapterId, {
      id: chapterId, number, volume, title: `Том ${volume} Глава ${number}${name ? ` — ${name}` : ''}`,
      date: date ? `${date[3]}-${date[2]}-${date[1]}` : undefined, lang: 'ru',
    });
  }
  return chapters;
}

async function readChapters(doc: Document, id: string): Promise<Chapter[]> {
  const list = doc.querySelector('.chapters__list');
  if (!list) throw new Error('MangaBuff: блок глав отсутствует');
  const chapters = readChapterLinks(list, id);
  if (!chapters.size && list.querySelector('a[href]')) throw new Error('MangaBuff: формат списка глав изменился');

  if (doc.querySelector('.load-chapters-trigger')) {
    const base = slugUrl(id);
    const full = await reqJson<{ content?: string }>(`${base}/reader-chapters`, {
      headers: { Accept: 'application/json', Referer: base },
    });
    if (typeof full?.content !== 'string') throw new Error('MangaBuff: формат полного списка глав изменился');
    const fragment = new DOMParser().parseFromString(`<html><body>${full.content}</body></html>`, 'text/html');
    const additional = readChapterLinks(fragment, id);
    if (!additional.size && chapters.size) throw new Error('MangaBuff: полный список глав недоступен');
    for (const [key, chapter] of additional) if (!chapters.has(key)) chapters.set(key, chapter);
  }

  const chapterOrder = (chapter: Chapter) => chapter.id.split('/').slice(1).map(Number);
  return [...chapters.values()].sort((a, b) => {
    const [av, ac] = chapterOrder(a);
    const [bv, bc] = chapterOrder(b);
    return bv - av || bc - ac;
  });
}

function readTitle(doc: Document, id: string): Manga {
  const title = doc.querySelector('h1.manga__name')?.textContent?.trim();
  if (!title) throw new Error('MangaBuff: карточка тайтла отсутствует');
  const openGraph = doc.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
  const altTitles = [...new Set([
    ...Array.from(doc.querySelectorAll('.manga__name-alt span, #manga-details-names li'), (el) => el.textContent?.trim() || ''),
    ...openGraph.replace(/\s*[-–—]\s*Манга читать онлайн\s*$/i, '').split(/\s+\/\s+/).map((text) => text.trim()),
  ].filter(Boolean))];
  const info = Array.from(doc.querySelectorAll('.manga__middle-links a'), (el) => el.textContent?.trim() || '');
  const author = Array.from(doc.querySelectorAll('#manga-details-author a'), (el) => el.textContent?.trim()).filter(Boolean).join(', ');
  return {
    id, sourceId: 'mangabuff', title, altTitles, cover: '',
    kind: kind(info[0]), author: author || undefined,
    year: Number(info.find((text) => /^(?:19|20)\d\d$/.test(text))) || undefined,
  };
}

const titles = new Map<string, { started: number; pending: Promise<Document> }>();

function titleDocument(id: string): Promise<Document> {
  const existing = titles.get(id);
  if (existing && Date.now() - existing.started < 120_000) return existing.pending;
  titles.delete(id);
  const pending = publicSourceDoc(NAME, slugUrl(id)).catch((error) => {
    if (titles.get(id)?.pending === pending) titles.delete(id);
    throw error;
  });
  titles.set(id, { started: Date.now(), pending });
  if (titles.size > 12) titles.delete(titles.keys().next().value!);
  return pending;
}

interface SearchEntry {
  slug?: string;
  name?: string;
  release?: string;
  type?: { name?: string };
}

export const mangabuff: Source = {
  id: 'mangabuff', name: NAME, lang: 'ru',
  async popular(page, filter) {
    const url = new URL('/manga', WEB);
    url.searchParams.set('page', String(page));
    const doc = await publicSourceDoc(NAME, url.href);
    const cards = doc.querySelectorAll('a.cards__item[href]');
    if (!cards.length && !doc.querySelector('#catalog-filter-form')) throw new Error('MangaBuff: каталог отсутствует');
    return Array.from(cards).flatMap((card) => {
      const id = titleId(card.getAttribute('href'));
      const title = card.querySelector('.cards__name')?.textContent?.trim();
      const type = kind(card.querySelector('.cards__info')?.textContent || '');
      return id && title && (!filter.kind || filter.kind === 'all' || !type || filter.kind === type)
        ? [{ id, sourceId: 'mangabuff', title, cover: '', kind: type }] : [];
    });
  },
  async search(query, page, filter) {
    if (page > 1 || filter.lang === 'en' || filter.hentai === 'only') return [];
    const url = new URL('/search/suggestions', WEB);
    url.searchParams.set('q', query);
    const data = await reqJson<SearchEntry[]>(url.href, { headers: { Accept: 'application/json' } });
    if (!Array.isArray(data)) throw new Error('MangaBuff: формат поиска изменился');
    const entries = data.filter((item) => item?.slug && SLUG.test(item.slug) && item.name?.trim()).slice(0, 5);
    return Promise.all(entries.map(async (entry) => {
      const id = entry.slug!;
      const fallback: Manga = { id, sourceId: 'mangabuff', title: entry.name!, cover: '', kind: kind(entry.type?.name) };
      if (typeof entry.release === 'string') fallback.year = Number(entry.release.slice(0, 4)) || undefined;
      try {
        const detail = readTitle(await titleDocument(id), id);
        return { ...fallback, ...detail, year: detail.year || fallback.year, kind: detail.kind || fallback.kind };
      } catch {
        return fallback;
      }
    }));
  },
  async detail(id) {
    return readTitle(await titleDocument(id), id);
  },
  async chapters(id, lang) {
    if (lang === 'en') return [];
    return readChapters(await titleDocument(id), id);
  },
  async pages(chapterId) {
    const [id, volume, number, extra] = chapterId.split('/');
    const base = slugUrl(id);
    if (extra !== undefined || !/^\d+(?:\.\d+)?$/.test(volume) || !/^\d+(?:\.\d+)?$/.test(number)) {
      throw new Error('MangaBuff: неверный идентификатор главы');
    }
    const referer = `${base}/${volume}/${number}`;
    const doc = await publicSourceDoc(NAME, referer);
    const slots = doc.querySelectorAll('.reader__pages .reader__item[data-page]');
    if (!slots.length) throw new Error('MangaBuff: страницы главы недоступны');
    const pages = new Map<number, Page>();
    for (const slot of slots) {
      const position = Number(slot.getAttribute('data-page'));
      const image = slot.querySelector('img');
      const url = httpUrl(image?.getAttribute('data-src') || image?.getAttribute('src'), WEB);
      if (!Number.isSafeInteger(position) || position < 1 || !url || url.protocol !== 'https:' ||
        !(url.hostname === 'mangabuff.ru' || url.hostname.endsWith('.mangabuff.ru'))) {
        throw new Error('MangaBuff: неполный список изображений');
      }
      pages.set(position, { url: url.href, referer });
    }
    const result = [...pages.entries()].sort(([a], [b]) => a - b);
    if (result.some(([position], index) => position !== index + 1)) throw new Error('MangaBuff: пропущены страницы');
    return result.map(([, page]) => page);
  },
};
