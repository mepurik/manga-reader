import { reqJson } from './http';
import { GENRES, type CatalogFilter } from '../sources/types';
import type {
  AniListCharacter,
  AniListRelation,
  Manga,
  UILang,
} from '../sources/types';

const API = 'https://graphql.anilist.co';
const TTL = 10 * 60 * 1000;
const MIN_INTERVAL = 2100;
const CACHE_CAPACITY = 48;

export interface AniListMedia {
  id: number;
  title?: { romaji?: string | null; english?: string | null; native?: string | null } | null;
  synonyms?: string[] | null;
  countryOfOrigin?: string | null;
  startDate?: { year?: number | null } | null;
  isAdult?: boolean;
  description?: string | null;
  averageScore?: number | null;
  meanScore?: number | null;
  popularity?: number | null;
  coverImage?: { extraLarge?: string | null; large?: string | null } | null;
  bannerImage?: string | null;
  genres?: string[] | null;
  status?: string | null;
  format?: string | null;
  characters?: {
    edges?: {
      role?: string | null;
      node?: {
        name?: { full?: string | null; native?: string | null } | null;
        image?: { large?: string | null; medium?: string | null } | null;
      } | null;
    }[] | null;
  } | null;
  relations?: {
    edges?: {
      relationType?: string | null;
      node?: {
        id: number;
        type?: string | null;
        isAdult?: boolean;
        title?: { romaji?: string | null; english?: string | null; native?: string | null } | null;
        coverImage?: { large?: string | null } | null;
      } | null;
    }[] | null;
  } | null;
  staff?: {
    edges?: { role?: string | null; node?: { name?: { full?: string | null } | null } | null }[] | null;
  } | null;
}

const CARD_FIELDS = `
  id
  title { romaji english native }
  synonyms
  isAdult
  countryOfOrigin
  startDate { year }
  averageScore
  meanScore
  coverImage { extraLarge large }
  genres
  status
  format
`;

const DETAIL_FIELDS = `
  ${CARD_FIELDS}
  description(asHtml: false)
  bannerImage
  characters(sort: [ROLE, RELEVANCE], perPage: 10) {
    edges { role node { name { full native } image { large medium } } }
  }
  relations {
    edges { relationType node { id type isAdult title { romaji english native } coverImage { large } } }
  }
  staff(perPage: 6) { edges { role node { name { full } } } }
`;

const CATALOG_QUERY = `
query Catalog($page: Int!, $search: String, $sort: [MediaSort], $country: CountryCode, $genres: [String], $tags: [String]) {
  Page(page: $page, perPage: 24) {
    pageInfo { hasNextPage }
    media(type: MANGA, isAdult: false, format_in: [MANGA, ONE_SHOT], search: $search,
          sort: $sort, countryOfOrigin: $country, genre_in: $genres, tag_in: $tags) {
      ${CARD_FIELDS}
    }
  }
}`;

const MEDIA_QUERY = `
query Media($id: Int!) {
  Media(id: $id, type: MANGA, isAdult: false) { ${DETAIL_FIELDS} }
}`;

const cache = new Map<string, { at: number; value: unknown }>();
const inFlight = new Map<string, Promise<unknown>>();

function cachedRequest<T>(key: string, fetchValue: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.value as T);
  const existing = inFlight.get(key);
  if (existing) return existing as Promise<T>;
  const pending = fetchValue().then((value) => {
    cache.delete(key);
    cache.set(key, { value, at: Date.now() });
    if (cache.size > CACHE_CAPACITY) cache.delete(cache.keys().next().value!);
    return value;
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, pending);
  return pending;
}

export const normalizeAniTitle = (s?: string): string =>
  (s || '').normalize('NFKC').toLowerCase().replace(/&amp;/g, '&').replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

let lastRequest = 0;
let tail: Promise<unknown> = Promise.resolve();

function limited<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(async () => {
    const wait = MIN_INTERVAL - (Date.now() - lastRequest);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastRequest = Date.now();
    return fn();
  });
  tail = run.catch(() => undefined);
  return run;
}

async function request<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  return limited(async () => {
    const json = await reqJson<{ data?: T; errors?: { message?: string }[] }>(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    if (!json?.data || json.errors?.length) throw new Error(json?.errors?.[0]?.message || 'AniList error');
    return json.data;
  });
}

export const ANILIST_ID = 'anilist';

export function browseAniList(page: number, query: string, filter: CatalogFilter) {
  const search = query.trim() || undefined;
  const sortBy = { popular: 'POPULARITY_DESC', rating: 'SCORE_DESC', new: 'START_DATE_DESC', chapters: 'CHAPTERS_DESC' };
  const countries = { all: undefined, manga: 'JP', manhwa: 'KR', manhua: 'CN' };
  const genres = GENRES.filter((genre) => filter.genres?.includes(genre.id));
  const tagIds = new Set(['isekai', 'martial', 'school']);
  const variables = {
    page, search, sort: [search && filter.sort === 'popular' ? 'SEARCH_MATCH' : sortBy[filter.sort || 'popular']],
    country: countries[filter.kind || 'all'],
    genres: genres.filter((genre) => !tagIds.has(genre.id)).map((genre) => genre.id === 'slice' ? 'Slice of Life' : genre.nameEn),
    tags: genres.filter((genre) => tagIds.has(genre.id)).map((genre) => genre.id === 'school' ? 'School' : genre.nameEn),
  };
  return cachedRequest(`catalog:${JSON.stringify(variables)}`, async () => {
    const data = await request<{ Page?: { media?: AniListMedia[]; pageInfo?: { hasNextPage?: boolean } } }>(
      CATALOG_QUERY, { ...variables, genres: variables.genres.length ? variables.genres : undefined, tags: variables.tags.length ? variables.tags : undefined },
    );
    return {
      items: (data.Page?.media || []).filter((item) => item?.id && item.isAdult === false),
      hasMore: data.Page?.pageInfo?.hasNextPage === true,
    };
  });
}

export async function searchAniList(query: string): Promise<AniListMedia | null> {
  const title = normalizeAniTitle(query);
  if (!title) return null;
  const page = await browseAniList(1, query, { lang: 'all', sort: 'popular' });
  const matches = page.items.filter((candidate) =>
    [...Object.values(candidate.title || {}), ...(candidate.synonyms || [])]
      .some((name) => normalizeAniTitle(name || undefined) === title),
  );
  return matches.length === 1 ? getAniListMedia(matches[0].id) : null;
}

export function getAniListMedia(id: number): Promise<AniListMedia | null> {
  return cachedRequest(`detail:${id}`, async () => {
    const { Media } = await request<{ Media?: AniListMedia }>(MEDIA_QUERY, { id });
    return Media?.isAdult === false ? Media : null;
  });
}

export function toAniListManga(media: AniListMedia, uiLang: UILang): Manga {
  return applyAniListMeta({ id: String(media.id), sourceId: ANILIST_ID, title: '', cover: '' }, media, uiLang);
}

const statusLabel = (status?: string | null): string | undefined => {
  if (!status) return undefined;
  const names: Record<string, string> = {
    FINISHED: 'Completed',
    RELEASING: 'Ongoing',
    NOT_YET_RELEASED: 'Upcoming',
    CANCELLED: 'Cancelled',
    HIATUS: 'Hiatus',
  };
  return names[status] || status.replace(/_/g, ' ');
};

/** AniList is the single source of metadata; parser keeps only identity/pages. */
function applyAniListMeta(m: Manga, media: AniListMedia, uiLang: UILang): Manga {
  const t = media.title || {};
  const romaji = t.romaji?.trim() || '';
  const english = t.english?.trim() || '';
  const native = t.native?.trim() || '';
  const title =
    uiLang === 'en'
      ? english || romaji || native || m.title
      : romaji || native || english || m.title;

  const score = media.averageScore ?? media.meanScore;
  const rating = typeof score === 'number' && score > 0 ? Number((score / 10).toFixed(1)) : undefined;

  const characters: AniListCharacter[] = (media.characters?.edges || [])
    .filter((e) => e.node?.name?.full)
    .slice(0, 12)
    .map((e) => ({
      name: e.node!.name!.full!,
      native: e.node!.name!.native || undefined,
      image: e.node!.image?.large || e.node!.image?.medium || undefined,
      role: e.role || undefined,
    }));

  const relations: AniListRelation[] = (media.relations?.edges || [])
    .filter((e) => e.node?.id && e.node.isAdult === false)
    .map((e) => ({
      anilistId: e.node!.id,
      relationType: e.relationType || 'RELATED',
      title: e.node!.title?.romaji || e.node!.title?.english || e.node!.title?.native || '',
      type: e.node!.type || undefined,
      cover: e.node!.coverImage?.large || undefined,
    }));

  const staff = (media.staff?.edges || [])
    .filter((e) => e.node?.name?.full && /story|author|original/i.test(e.role || ''))
    .map((e) => e.node!.name!.full!);

  const kind: Manga['kind'] =
    media.countryOfOrigin === 'KR' ? 'manhwa'
      : media.countryOfOrigin === 'CN' || media.countryOfOrigin === 'TW' ? 'manhua'
      : media.countryOfOrigin === 'JP' ? 'manga' : m.kind;

  return {
    ...m,
    title,
    altTitles: Array.from(new Set([m.title, ...(m.altTitles || []), romaji, english, native, ...(media.synonyms || [])].filter(Boolean))),
    cover: media.coverImage?.extraLarge || media.coverImage?.large || m.cover,
    coverReferer: media.coverImage?.extraLarge || media.coverImage?.large ? '' : m.coverReferer,
    bannerImage: media.bannerImage || undefined,
    description: media.description?.trim() || m.description,
    rating: rating || m.rating,
    tags: media.genres?.length ? media.genres : m.tags,
    status: statusLabel(media.status) || m.status,
    author: staff[0] || m.author,
    kind,
    year: media.startDate?.year || m.year,
    anilistId: media.id,
    characters,
    relations,
    verifiedAniList: true,
    metaSource: 'anilist',
  };
}
