import { HttpError, proxied } from '../lib/http';
import { findSource, getActiveSources, isExplicitManga, type SourceSettings } from './index';
import { findSourceTitle, withParserTimeout } from './match';
import type { Chapter, Lang, Manga, Page } from './types';

export interface ChapterAlternative {
  manga: Manga;
  chapters: Chapter[];
  index: number;
  sourceName: string;
  pages: Page[];
}

const chapterNumber = (value?: string) =>
  value?.trim().match(/^\d+(?:[.,]\d+)?$/) ? Number(value.replace(',', '.')) : undefined;

function coordinates(chapter: Chapter): { number?: number; volume?: number } {
  const title = chapter.title || '';
  const path = /\/vol(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)(?:\/|\?|$)/i.exec(chapter.id);
  const numbered = /(?:том|vol\.?|volume)\s*(\d+(?:[.,]\d+)?).*?(?:гл\.?|глава|ch\.?|chapter)\s*(\d+(?:[.,]\d+)?)/i.exec(title)
    || /^(\d+)\s*[-–—]\s*(\d+(?:[.,]\d+)?)(?:\s|$)/.exec(title);
  const single = /^(?:(?:глава|гл\.?|chapter|ch\.?)\s*)?(\d+(?:[.,]\d+)?)(?:\s*[:–—].*|\s*)$/i.exec(title);
  return {
    number: chapterNumber(path?.[2] ?? numbered?.[2]) ?? chapterNumber(chapter.number) ?? chapterNumber(single?.[1]),
    volume: chapterNumber(path?.[1] ?? chapter.volume) ?? chapterNumber(numbered?.[1]),
  };
}

export function sameChapterIndex(chapter: Chapter, candidates: Chapter[], preferredLanguage?: string): number {
  const wanted = coordinates(chapter);
  if (wanted.number === undefined) return -1;
  const matches = candidates.flatMap((candidate, index) => {
    const actual = coordinates(candidate);
    if (actual.number !== wanted.number) return [];
    if (wanted.volume !== undefined && actual.volume !== undefined && actual.volume !== wanted.volume) return [];
    const exactVolume = wanted.volume !== undefined && actual.volume === wanted.volume;
    return [{ index, score: Number(exactVolume) * 2 + Number(Boolean(preferredLanguage && candidate.lang === preferredLanguage)) }];
  }).sort((a, b) => b.score - a.score);
  return matches.length && (matches.length === 1 || matches[0].score > matches[1].score) ? matches[0].index : -1;
}

function verifyImage(page: Page): Promise<void> {
  const img = new Image();
  img.src = proxied(page.url, page.referer, undefined, page.cookie);
  return withParserTimeout(img.decode(), 7000);
}

export async function loadChapterPages(sourceId: string, chapterId: string): Promise<Page[]> {
  return withParserTimeout(Promise.resolve().then(() => {
    const source = findSource(sourceId);
    if (!source) return [];
    return source.pages(chapterId);
  }), 18_000);
}

export function chapterLoadMessage(error: unknown): string {
  if (error instanceof HttpError) return `HTTP ${error.status}`;
  return error instanceof Error ? error.message : String(error);
}

export async function discoverChapterAlternatives(
  manga: Manga, chapter: Chapter, settings: SourceSettings, lang: Lang, publish: (result: ChapterAlternative) => void,
  active: () => boolean = () => true,
): Promise<void> {
  if (coordinates(chapter).number === undefined) return;
  const explicit = isExplicitManga(manga);
  const filter = { lang, adult: 'allow', hentai: explicit ? 'only' : 'hide' } as const;
  const sources = getActiveSources({ ...settings, adult: filter.adult, hentai: filter.hentai })
    .filter((source) => (lang === 'all' || source.lang === lang || source.lang === 'multi')
      && (!source.isComicsSource || manga.isComics || findSource(manga.sourceId)?.isComicsSource)
      && (!explicit || source.isHentaiSource || source.supportsExplicitCatalog));
  const original = findSource(manga.sourceId);
  if (original && !sources.includes(original)) sources.unshift(original);

  await Promise.allSettled(sources.map(async (source) => {
    const sameSource = source.id === manga.sourceId;
    const match = sameSource ? manga : await findSourceTitle(source, manga, filter);
    if (!match || !active()) return;
    const chapters = await withParserTimeout(source.chapters(match.id, lang), 12_000);
    const index = sameChapterIndex(chapter, chapters, chapter.lang);
    if (index < 0 || !active() || (sameSource && chapters[index].id === chapter.id)) return;
    if (lang !== 'all' && (chapters[index].lang || source.lang) !== lang) return;
    const pages = await loadChapterPages(source.id, chapters[index].id);
    if (!pages.length || !active()) return;
    await Promise.all([...new Set([pages[0], pages[pages.length - 1]])].map(verifyImage));
    if (active()) publish({ manga: { ...manga, sourceId: source.id, id: match.id }, chapters, index, sourceName: source.name, pages });
  }));
}
