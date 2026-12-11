import { encodedChapterPath, httpUrl } from './public';
import { allhenChapterLink } from './allhenLink';

const origins = {
  mangalib: 'https://mangalib.me',
  mangadex: 'https://mangadex.org',
  remanga: 'https://remanga.org',
  mangabuff: 'https://mangabuff.ru',
  mangastreak: 'https://mangastreak.com',
  inkstory: 'https://inkstory.net',
  telemanga: 'https://telemanga.me',
  comx: 'https://com-x.life',
  readmanga: 'https://1.readmanga.club',
  slashlib: 'https://v2.slashlib.me',
  hentailib: 'https://hentailib.me',
  manhwatop: 'https://manhwatop.com',
  mangaclash: 'https://toonclash.com',
  toonily: 'https://toonily.com',
  allhen: 'https://20.allhen.online',
} as const;

export interface SourceReaderTarget {
  sourceId: string;
  url: string;
}

const segment = (value: string): string => {
  if (!value || value === '.' || value === '..') return '';
  return encodeURIComponent(value);
};

function readerPath(sourceId: string, titleId?: string, chapterId?: string): string {
  const title = titleId && segment(titleId);
  const chapter = chapterId?.split('/') || [];
  const chapterPath = chapter.length && chapter.every(segment) ? chapter.map(segment).join('/') : '';

  switch (sourceId) {
    case 'comx':
      if (chapterId && /^\d+\/\d+$/.test(chapterId)) return `/reader/${chapterId}`;
      return titleId && /^\d+-[^/]+\.html$/.test(titleId) ? `/${title}` : '/comix-read/';
    case 'mangadex':
      return chapterId && /^[a-f\d-]{36}$/i.test(chapterId) ? `/chapter/${chapterId}`
        : title ? `/title/${title}` : '/titles';
    case 'mangastreak':
      return chapter.length === 3 && chapterPath ? `/manga/${segment(chapter[0])}/read/${segment(chapter[1])}/${segment(chapter[2])}`
        : title ? `/manga/${title}` : '/';
    case 'mangabuff':
      return chapterPath ? `/manga/${chapterPath}` : title ? `/manga/${title}` : '/';
    case 'telemanga':
      return chapterPath ? `/manga/${chapterPath}/` : title ? `/manga/${title}` : '/catalog';
    case 'inkstory':
      return chapterPath ? `/content/${chapterPath}` : title ? `/content/${title}` : '/content';
    case 'allhen': {
      const url = chapterId ? allhenChapterLink(chapterId) : undefined;
      return url ? url.pathname + url.search : title ? `/${title}` : '/';
    }
    case 'readmanga': {
      const path = chapterId && encodedChapterPath(chapterId);
      return path ? `/${path}` : title ? `/${title}` : '/';
    }
    case 'remanga':
      return title ? `/manga/${title}` : '/';
    case 'mangalib':
    case 'slashlib':
    case 'hentailib': {
      const [slug, coordinates] = chapterId?.split('::') || [];
      const query = new URLSearchParams(coordinates);
      const volume = query.get('volume');
      const number = query.get('number');
      const branch = query.get('branch_id');
      if (slug && volume && number && /^\d+(?:\.\d+)?$/.test(volume) && /^\d+(?:\.\d+)?$/.test(number)) {
        return `/ru/manga/${segment(slug)}/read/v${volume}/c${number}${branch && /^\d+$/.test(branch) ? `?bid=${branch}` : ''}`;
      }
      return title ? `/ru/manga/${title}` : '/';
    }
    default:
      return title ? `/ru/manga/${title}` : '/';
  }
}

export function sourceReaderTarget(
  sourceId: string,
  record: { titleId?: string; chapterId?: string; query?: string } = {},
): SourceReaderTarget | undefined {
  if (!Object.hasOwn(origins, sourceId)) return;
  const origin = origins[sourceId as keyof typeof origins];
  const wordpress = ['manhwatop', 'mangaclash', 'toonily'].includes(sourceId);

  let path = readerPath(sourceId, record.titleId, record.chapterId);
  if (wordpress) {
    const link = httpUrl(record.chapterId || record.titleId, origin);
    path = link?.origin === origin ? link.href : '/';
  }

  const url = new URL(path, origin);
  if (!record.titleId && !record.chapterId && record.query) {
    if (sourceId === 'comx') url.pathname = `/search/${segment(record.query)}/page/1/`;
    else if (sourceId === 'inkstory') url.searchParams.set('search', record.query);
    else if (wordpress) {
      url.searchParams.set('s', record.query);
      url.searchParams.set('post_type', 'wp-manga');
    } else if (sourceId === 'mangabuff') {
      url.pathname = '/search';
      url.searchParams.set('q', record.query);
      url.searchParams.set('type', 'manga');
    }
  }

  return { sourceId, url: url.href };
}

export function openSourceReader(target: SourceReaderTarget): void {
  window.ipc?.postMessage(JSON.stringify({ action: 'open-source-reader', ...target }));
}
