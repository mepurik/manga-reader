import { HttpError } from '../lib/http';
import { SourceAccessError } from './public';
import { normalizeAniTitle } from '../lib/anilist';
import { deduplicateManga, isExplicitManga } from './index';
import type { CatalogFilter, Manga, Source } from './types';

export function withParserTimeout<T>(request: Promise<T>, ms = 16_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Request timed out')), ms);
  });
  return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
}

const names = (manga: Manga) => new Set(
  [manga.title, ...(manga.altTitles || [])].map(normalizeAniTitle).filter(Boolean),
);
const authorNames = (authors?: string) =>
  (authors || '').split(/[,;、]/).flatMap((author) => [
    author.replace(/[（(][^）)]*[）)]/g, ''),
    ...Array.from(author.matchAll(/[（(]([^）)]+)[）)]/g), (match) => match[1]),
  ]).map((author) =>
    (author.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []).sort().join(' '),
  ).filter(Boolean);

const colorEdition = /\b(?:digital colou?red comics|colou?red edition|colou?r edition)\b|цветн[а-яё]*\s+(?:издани[а-яё]*|верси[а-яё]*)/iu;

const comparableScripts = [/\p{Script=Latin}/u, /\p{Script=Cyrillic}/u, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u, /\p{Script=Hangul}/u];

export function matchEvidence(target: Manga, candidate: Manga): number | undefined {
  if (isExplicitManga(target) !== isExplicitManga(candidate)) return;
  if (target.kind && candidate.kind && target.kind !== candidate.kind) return;
  if (colorEdition.test(target.title) !== colorEdition.test(candidate.title)) return;
  if (target.year && candidate.year && target.year !== candidate.year) return;
  if (target.anilistId && candidate.anilistId && target.anilistId !== candidate.anilistId) return;

  const candidateNames = names(candidate);
  const titles = [...names(target)].filter((name) => candidateNames.has(name));
  if (!titles.length) return;
  const left = authorNames(target.author);
  const right = authorNames(candidate.author);
  const authorMatches = left.some((author) => right.includes(author));
  const sharedScript = comparableScripts.some((script) =>
    left.some((author) => script.test(author)) && right.some((author) => script.test(author)),
  );
  if (sharedScript && !authorMatches) return;

  return Math.min(titles.length, 2) + (authorMatches ? 4 : 0) + (target.year && candidate.year ? 2 : 0);
}

export async function findSourceTitle(source: Source, target: Manga, filter: CatalogFilter): Promise<Manga | undefined> {
  const tried = new Set<string>();
  const variants = [target.title, ...(target.altTitles || [])];
  const localized = source.lang === 'ru' ? variants.find((title) => /\p{Script=Cyrillic}/u.test(title)) : undefined;
  const titles = (localized ? [localized, ...variants] : variants).filter((title) => {
    const key = normalizeAniTitle(title);
    if (!key || tried.has(key)) return false;
    tried.add(key);
    return true;
  }).slice(0, 3);

  let successfulSearch = false;
  let failure: unknown;
  for (const title of titles) {
    let found: Manga[];
    try {
      found = await withParserTimeout(source.search(title, 1, filter), 10_000);
      successfulSearch = true;
    } catch (e) {
      if (e instanceof SourceAccessError || (e instanceof HttpError && (e.browserCheck || [401, 403, 429].includes(e.status)))) throw e;
      failure = e;
      continue;
    }
    const candidates = deduplicateManga(found).filter((candidate) =>
      matchEvidence({ ...target, author: undefined, year: undefined }, candidate) !== undefined,
    );
    if (!candidates.length || candidates.length > 4) continue;

    const matches = await Promise.all(candidates.map(async (candidate) => {
      const details = await withParserTimeout(source.detail(candidate.id), 7_000).catch(() => undefined);
      const manga: Manga = {
        ...candidate,
        ...details,
        sourceId: candidate.sourceId,
        id: candidate.id,
        isHentai: isExplicitManga(candidate) || Boolean(details?.isHentai),
        altTitles: Array.from(new Set([candidate.title, ...(candidate.altTitles || []), ...(details?.altTitles || [])])),
      };
      return { manga, score: matchEvidence(target, manga) };
    }));
    const verified = matches.filter((match): match is { manga: Manga; score: number } => match.score !== undefined)
      .sort((a, b) => b.score - a.score);
    if (verified.length === 1 || (verified.length > 1 && verified[0].score > verified[1].score)) {
      return verified[0].manga;
    }
  }
  if (!successfulSearch && failure) throw failure;
}
