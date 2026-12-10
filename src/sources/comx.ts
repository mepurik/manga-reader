import { httpUrl, publicSourceDoc } from './public';
import type { Chapter, Manga, Page, Source } from './types';

const WEB = 'https://com-x.life';
const NAME = 'Com-X';
const TITLE_ID = /^\d+-[^/]+\.html$/;

interface ComxData {
  news_id?: unknown;
  chapters?: { id?: unknown; title?: unknown; number?: unknown; date?: unknown }[];
  images?: unknown[];
  host?: unknown;
}

function payload(doc: Document): ComxData {
  for (const script of doc.querySelectorAll('script')) {
    const input = script.textContent || '';
    const assignment = /\bwindow\.__DATA__\s*=\s*(?=\{)/.exec(input);
    if (!assignment) continue;
    const start = assignment.index + assignment[0].length;
    let depth = 0;
    let quoted = false;
    let escaped = false;
    for (let i = start; i < input.length; i++) {
      const current = input[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (current === '\\') escaped = true;
        else if (current === '"') quoted = false;
      } else if (current === '"') quoted = true;
      else if (current === '{') depth++;
      else if (current === '}' && --depth === 0) {
        try {
          return JSON.parse(input.slice(start, i + 1));
        } catch {
          throw new Error('Com-X: формат данных ридера изменился');
        }
      }
    }
  }
  throw new Error('Com-X: данные ридера отсутствуют');
}

function titleUrl(id: string): string {
  if (!TITLE_ID.test(id)) throw new Error('Com-X: неверный идентификатор тайтла');
  return `${WEB}/${encodeURIComponent(id)}`;
}

function cards(doc: Document): Manga[] {
  const catalogue = doc.querySelector('#dle-content');
  if (!catalogue) throw new Error('Com-X: блок результатов отсутствует');
  const results = [...catalogue.querySelectorAll('.readed')].flatMap((element) => {
    const a = element.querySelector('.readed__title a');
    const url = httpUrl(a?.getAttribute('href'), WEB);
    const id = url?.origin === WEB ? url.pathname.slice(1) : '';
    if (!TITLE_ID.test(id)) return [];
    const title = a?.textContent?.trim().split(' / ').pop() || id;
    return [{ id, sourceId: 'comx', title, cover: '', isComics: true } satisfies Manga];
  });
  const seen = new Set<string>();
  return results.filter((manga) => {
    if (seen.has(manga.id)) return false;
    seen.add(manga.id);
    return true;
  });
}

export const comx: Source = {
  id: 'comx', name: NAME, lang: 'ru', isComicsSource: true,
  async popular(page) {
    const path = `/comix-read/${page > 1 ? `page/${page}/` : ''}`;
    return cards(await publicSourceDoc(NAME, WEB + path));
  },
  async search(query, page, filter) {
    if (filter.lang === 'en') return [];
    return cards(await publicSourceDoc(NAME, `${WEB}/search/${encodeURIComponent(query)}/page/${page}/`));
  },
  async detail(id) {
    const doc = await publicSourceDoc(NAME, titleUrl(id));
    const title = doc.querySelector('header.page__header h1, .page__header h1')?.textContent?.trim();
    if (!title) throw new Error('Com-X: карточка тайтла отсутствует');
    const alt = doc.querySelector('.page__title-original')?.textContent?.trim();
    return { id, sourceId: 'comx', title, altTitles: alt ? [alt] : [], cover: '', isComics: true };
  },
  async chapters(id, lang) {
    if (lang === 'en') return [];
    const data = payload(await publicSourceDoc(NAME, titleUrl(id)));
    if (!Array.isArray(data.chapters) || !/^\d+$/.test(String(data.news_id))) {
      throw new Error('Com-X: формат списка глав изменился');
    }
    const chapters = new Map<string, Chapter>();
    for (const chapter of data.chapters) {
      if (!/^\d+$/.test(String(chapter?.id))) continue;
      const id = `${data.news_id}/${chapter.id}`;
      const number = String(chapter.number ?? '');
      chapters.set(id, { id, number, title: String(chapter.title || `Глава ${number}`),
        date: typeof chapter.date === 'string' ? chapter.date : undefined, lang: 'ru' });
    }
    if (!chapters.size && data.chapters.length) throw new Error('Com-X: в списке нет корректных глав');
    const chapterNumber = (chapter: Chapter) => chapter.number?.trim()
      ? Number(chapter.number.replace(',', '.')) : Number.NaN;
    return [...chapters.values()].sort((a, b) => {
      const first = chapterNumber(a);
      const second = chapterNumber(b);
      if (Number.isFinite(first) && Number.isFinite(second) && first !== second) return second - first;
      return (Date.parse(b.date || '') || 0) - (Date.parse(a.date || '') || 0);
    });
  },
  async pages(chapterId) {
    if (!/^\d+\/\d+$/.test(chapterId)) throw new Error('Com-X: неверный идентификатор главы');
    const referer = `${WEB}/reader/${chapterId}`;
    const data = payload(await publicSourceDoc(NAME, referer));
    const host = typeof data.host === 'string' ? httpUrl(`https://${data.host}`, WEB) : undefined;
    if (!Array.isArray(data.images) || !host || host.pathname !== '/' || host.search || host.hash) {
      throw new Error('Com-X: формат списка изображений изменился');
    }
    return data.images.map((path): Page => {
      if (typeof path !== 'string' || !path.trim() || path.startsWith('//')) {
        throw new Error('Com-X: некорректный адрес изображения');
      }
      const url = httpUrl(path.replace(/^\/+/, ''), `${host.origin}/comix/`);
      if (url?.origin !== host.origin || !url.pathname.startsWith('/comix/')) {
        throw new Error('Com-X: некорректный адрес изображения');
      }
      return { url: url.href, referer };
    });
  },
};
