import { reqJson, reqText } from '../lib/http';
import type { CatalogFilter, Chapter, Manga, Page, Source } from './types';

const API = 'https://telemanga.me/api';
const WEB = 'https://telemanga.me';
const CDN = 'https://cdn.telemanga.me';

interface TeleManga {
  id: string;
  cover?: string;
  titleRu?: string;
  titleEn?: string;
  description?: string;
  type?: string;
  status?: string;
  rating?: number;
  limitation?: boolean;
  tags?: { name: string }[];
  authors?: { name: string }[];
}

interface TeleChapter {
  id: string;
  mangaId: string;
  numeration: number;
  updatedAt?: string;
}

const asManga = (m: TeleManga): Manga => ({
  id: m.id,
  sourceId: 'telemanga',
  title: m.titleRu || m.titleEn || m.id,
  altTitles: m.titleEn ? [m.titleEn] : [],
  cover: m.cover ? new URL(m.cover, CDN).href : '',
  coverReferer: WEB,
  description: m.description,
  author: m.authors?.map((a) => a.name).join(', '),
  status: m.status,
  rating: m.rating,
  tags: m.tags?.map((t) => t.name),
  isAdult: Boolean(m.limitation),
  isComics: m.type === 'Комикс',
  kind: m.type === 'Манга' ? 'manga' : m.type === 'Манхва' ? 'manhwa' : m.type === 'Маньхуа' ? 'manhua' : undefined,
});

const allowed = (m: Manga, filter: CatalogFilter) =>
  (filter.adult !== 'hide' || !m.isAdult) &&
  (filter.adult !== 'only' || m.isAdult) &&
  (!filter.kind || filter.kind === 'all' || m.kind === filter.kind);

export const telemanga: Source = {
  id: 'telemanga', name: 'Telemanga', lang: 'ru',
  async popular(page: number, filter: CatalogFilter): Promise<Manga[]> {
    const list = await reqJson<TeleManga[]>(`${API}/manga/popular?limit=24&offset=${(page - 1) * 24}&limitChapters=0`);
    return list.map(asManga).filter((m) => allowed(m, filter));
  },
  async search(query: string, page: number, filter: CatalogFilter): Promise<Manga[]> {
    const list = await reqJson<TeleManga[]>(`${API}/manga/search?query=${encodeURIComponent(query)}&limit=24&offset=${(page - 1) * 24}`);
    return list.map(asManga).filter((m) => allowed(m, filter));
  },
  async detail(id: string): Promise<Manga> {
    return asManga(await reqJson<TeleManga>(`${API}/manga/${encodeURIComponent(id)}`));
  },
  async chapters(id: string): Promise<Chapter[]> {
    const result: Chapter[] = [];
    for (let offset = 0; offset < 1000; offset += 100) {
      const batch = await reqJson<TeleChapter[]>(`${API}/manga/${encodeURIComponent(id)}/chapters?limit=100&offset=${offset}&sortOrder=DESC`);
      result.push(...batch.map((ch) => ({
        id: `${id}/glava-${ch.numeration}`,
        title: `Глава ${ch.numeration}`,
        number: String(ch.numeration),
        date: ch.updatedAt?.slice(0, 10),
        lang: 'ru',
      })));
      if (batch.length < 100) break;
    }
    return result;
  },
  async pages(chapterId: string): Promise<Page[]> {
    const [slug, chapter] = chapterId.split('/');
    if (!/^[a-z0-9-]+$/i.test(slug) || !/^glava-[\d.]+$/.test(chapter)) return [];
    const html = await reqText(`${WEB}/manga/${encodeURIComponent(slug)}/${encodeURIComponent(chapter)}/`);
    const pattern = new RegExp(`/mangas/${slug}/${chapter.replaceAll('.', '\\.')}[/]\\d+\\.(?:jpe?g|png|webp)`, 'g');
    const urls = [...new Set(html.match(pattern) || [])];
    return urls.map((path) => ({ url: `${CDN}${path}`, referer: WEB }));
  },
};
