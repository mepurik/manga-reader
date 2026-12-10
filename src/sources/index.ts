import type { ContentFilter, Manga, Source } from './types';
import { mangalib, slashlib, hentailib } from './lib';
import { remanga } from './remanga';
import { mangadex } from './mangadex';
import { mangabuff } from './mangabuff';
import { mangastreak } from './mangastreak';
import { madaraSource } from './madara';
import { inkstory } from './inkstory';
import { telemanga } from './telemanga';
import { comx } from './comx';
import { readmanga } from './readmanga';
import { allhen } from './allhen';

export const manhwatop = madaraSource({
  id: 'manhwatop',
  name: 'ManhwaTop',
  web: 'https://manhwatop.com',
  lang: 'en',
});

export const toonily = madaraSource({
  id: 'toonily',
  name: 'Toonily',
  web: 'https://toonily.com',
  archive: '/webtoons/',
  lang: 'en',
  isAdultSource: true,
});

const legacyMangaClash = madaraSource({
  id: 'mangaclash',
  name: 'MangaClash',
  web: 'https://toonclash.com',
  lang: 'en',
});

export const catalogSources: Source[] = [mangalib, remanga, mangadex, mangabuff, mangastreak, inkstory, telemanga, comx, readmanga, slashlib, hentailib, manhwatop, toonily, allhen];

export const findSource = (id: string): Source | undefined =>
  id === legacyMangaClash.id ? legacyMangaClash : catalogSources.find((s) => s.id === id);

export function getSource(id: string): Source {
  const source = findSource(id);
  if (!source) throw new Error(`Unavailable source: ${id}`);
  return source;
}

export const isExplicitManga = (m: Manga): boolean =>
  Boolean(m.isHentai || findSource(m.sourceId)?.isHentaiSource);

export const canShowMangaMetadata = (m: Manga): boolean =>
  isExplicitManga(m) || m.verifiedAniList === true;

export function mangaPresentation(m: Manga): Manga {
  return canShowMangaMetadata(m) ? m : {
    id: m.id, sourceId: m.sourceId, title: m.title, cover: '',
  };
}

export interface SourceSettings {
  selectedSources?: string[];
  adult?: ContentFilter;
  hentai?: ContentFilter;
  hideComics?: boolean;
  comicsSourcesEnabled?: string[];
}

const sourceMatchesContent = (s: Source, adult: ContentFilter, hentai: ContentFilter): boolean => {
  if (s.isHentaiSource) return hentai !== 'hide';
  return adult !== 'hide' || !s.isAdultSource;
};

/** Single source of truth for which parsers are allowed by the current settings. */
export function getActiveSources(settings: SourceSettings): Source[] {
  const allIds = catalogSources.map((s) => s.id);
  const selected = Array.isArray(settings.selectedSources)
    ? settings.selectedSources.filter((id) => allIds.includes(id))
    : allIds;
  const ids = selected.length > 0 ? new Set(selected) : new Set(allIds);
  const adult = settings.adult || 'allow';
  const hentai = settings.hentai || 'hide';
  return catalogSources.filter((s) => ids.has(s.id) && sourceMatchesContent(s, adult, hentai));
}

/** Apply the dedicated hentai filter before checking the general adult flag. */
export function filterMangaByContent(items: Manga[], settings: SourceSettings): Manga[] {
  const adult = settings.adult || 'allow';
  const hentai = settings.hentai || 'hide';
  // Use the sources that are actually active after content filters: a selected
  // hentai source may be hidden by the hentai filter, leaving only Com-X.
  const activeSources = getActiveSources(settings);
  const activeComics = activeSources.filter((s) => s.isComicsSource);
  const onlyComicsSelected = activeSources.length > 0 && activeComics.length === activeSources.length;
  const hideComics = settings.hideComics !== false && !onlyComicsSelected;
  const allowedComics = new Set(settings.comicsSourcesEnabled || []);
  if (onlyComicsSelected) activeComics.forEach((s) => allowedComics.add(s.id));
  return items.filter((m) => {
    if (hideComics && m.isComics && !allowedComics.has(m.sourceId)) return false;
    if (isExplicitManga(m)) return hentai !== 'hide';
    if (hentai === 'only') return false;
    if (adult === 'hide' && m.isAdult) return false;
    if (adult === 'only' && !m.isAdult) return false;
    return true;
  });
}

/** A source's own ID is the only reliable identity available for catalogue items. */
export function deduplicateManga(items: Manga[]): Manga[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.sourceId}:${item.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
