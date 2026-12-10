import { useEffect, useMemo, useRef, useState } from 'react';
import {
  deduplicateManga,
  filterMangaByContent,
  findSource,
  getActiveSources,
} from '../sources';
import {
  GENRES,
  type CatalogFilter,
  type Manga,
  type MangaKind,
  type SortBy,
} from '../sources/types';
import type { Nav } from '../App';
import MangaGrid from '../components/MangaGrid';
import Icon from '../components/Icon';
import { useStore } from '../lib/store';
import { getDisplayTitle, getSubtitle } from '../lib/i18n';
import { proxied } from '../lib/http';
import { ANILIST_ID, browseAniList, toAniListManga } from '../lib/anilist';
import { withParserTimeout } from '../sources/match';
import { sourceReaderTarget } from '../sources/readerWindow';
import SourceReaderButton from '../components/SourceReaderButton';

export default function Browse({ nav, explicit = false, active }: { nav: Nav; explicit?: boolean; active: boolean }) {
  const { settings, uiLang, t } = useStore();

  const [openPanel, setOpenPanel] = useState<'none' | 'genres'>('none');

  const [sort, setSort] = useState<SortBy>('popular');
  const [kind, setKind] = useState<MangaKind>('all');
  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);

  const [q, setQ] = useState('');
  const [submittedQ, setSubmittedQ] = useState('');
  const [suggestions, setSuggestions] = useState<Manga[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [loadingSuggest, setLoadingSuggest] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement>(null);

  const [rawItems, setRawItems] = useState<Manga[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errs, setErrs] = useState<{ sourceId?: string; message: string }[]>([]);
  const loadIdRef = useRef(0);

  const adult = explicit ? 'allow' : settings.adult;
  const hentai = explicit ? 'only' : 'hide';
  const content = { ...settings, adult, hentai } as const;
  const targetSources = explicit ? getActiveSources(content)
    .filter((source) => source.isHentaiSource || source.supportsExplicitCatalog) : [];

  const filter: CatalogFilter = {
    lang: settings.lang,
    sort,
    kind,
    genres: selectedGenres,
    adult,
    hentai,
  };

  // Close suggestions dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const catalogPage = async (p: number, query: string) => {
    const errors: { sourceId?: string; message: string }[] = [];
    if (!explicit) {
      try {
        const response = await withParserTimeout(browseAniList(p, query, filter));
        return { items: response.items.map((item) => toAniListManga(item, uiLang)), hasMore: response.hasMore, errors };
      } catch (e) {
        errors.push({ message: `AniList: ${e instanceof Error ? e.message : String(e)}` });
        return { items: [], hasMore: false, errors };
      }
    }

    const settled = await Promise.allSettled(targetSources.map((source) => withParserTimeout(
      query ? source.search(query, p, filter) : source.popular(p, filter),
    )));
    const lists = settled.map((result, index) => {
      if (result.status === 'fulfilled') return result.value;
      const source = targetSources[index];
      errors.push({ sourceId: source.id, message: `${source.name}: ${result.reason?.message || result.reason}` });
      return [];
    });
    const depth = Math.max(0, ...lists.map((list) => list.length));
    const merged = Array.from({ length: depth }, (_, i) => lists.flatMap((list) => list[i] ? [list[i]] : [])).flat();
    return {
      items: filterMangaByContent(merged, content),
      hasMore: depth > 0,
      errors,
    };
  };

  const sourceKey = targetSources.map((source) => source.id).join(',');
  const filterKey = JSON.stringify([sourceKey, filter, settings.hideComics, settings.comicsSourcesEnabled, uiLang]);

  useEffect(() => {
    const trimmed = q.trim();
    setSuggestions([]);
    setLoadingSuggest(false);
    if (!active || !showSuggestions || trimmed.length < 2) return;
    let cancelled = false;
    setLoadingSuggest(true);
    const timer = setTimeout(async () => {
      const result = await catalogPage(1, trimmed);
      if (cancelled) return;
      setSuggestions(deduplicateManga(result.items).slice(0, 7));
      setLoadingSuggest(false);
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [q, active, showSuggestions, filterKey]);

  const load = async (p: number, reset: boolean) => {
    const id = ++loadIdRef.current;
    setLoading(true);
    if (reset) {
      setErrs([]);
      setRawItems([]);
      setHasMore(false);
    }

    let result = await catalogPage(p, submittedQ);
    // Sources can have pages where every title is filtered out.
    for (let skipped = 0; id === loadIdRef.current && !result.items.length && result.hasMore && skipped < 2; skipped++) {
      result = await catalogPage(++p, submittedQ);
    }
    if (id !== loadIdRef.current) return;
    setRawItems((prev) => reset ? result.items : [...prev, ...result.items]);
    setErrs(result.errors);
    setHasMore(result.hasMore);
    // Keep the last successful page so retry repeats a failed AniList request.
    if (explicit || !result.errors.length) setPage(p);
    setLoading(false);
  };

  useEffect(() => {
    void load(1, true);
    return () => { loadIdRef.current++; };
  }, [filterKey, submittedQ]);

  const items = useMemo(() => {
    const all = deduplicateManga(rawItems);
    return sort === 'rating' ? [...all].sort((a, b) => (b.rating || 0) - (a.rating || 0)) : all;
  }, [rawItems, sort]);

  const toggleGenre = (gid: string) => {
    setSelectedGenres((prev) => (prev.includes(gid) ? prev.filter((x) => x !== gid) : [...prev, gid]));
  };

  const submitSearch = () => {
    setShowSuggestions(false);
    setSubmittedQ(q.trim());
  };

  const resetAllFilters = () => {
    setSort('popular');
    setKind('all');
    setSelectedGenres([]);
    setQ('');
    setSubmittedQ('');
  };

  return (
    <div>
      {/* Поисковая строка с автодополнением + основные селекторы */}
      <div className="toolbar">
        <div className="searchwrap" ref={searchWrapRef}>
          <div className="searchbox">
            <Icon name="search" size={18} />
            <input
              placeholder={t('search_placeholder')}
              value={q}
              onFocus={() => setShowSuggestions(true)}
              onChange={(e) => {
                setQ(e.target.value);
                setShowSuggestions(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitSearch();
                if (e.key === 'Escape') setShowSuggestions(false);
              }}
            />
            {q && (
              <button
                className="clearbtn"
                onClick={() => {
                  setQ('');
                  setSubmittedQ('');
                  setSuggestions([]);
                }}
              >
                ×
              </button>
            )}
          </div>

          {/* Выпадающие подсказки при вводе */}
          {showSuggestions && q.trim().length >= 2 && (
            <div className="suggest-dropdown">
              <div className="suggest-header">
                <span>{t('search_suggestions')}</span>
                {loadingSuggest && <span className="muted">{t('loading')}</span>}
              </div>
              {suggestions.map((m) => {
                const title = getDisplayTitle(m, uiLang);
                const sub = getSubtitle(m, uiLang);
                const siteCount = m.variants?.length || 1;
                return (
                  <div
                    key={`${m.sourceId}:${m.id}`}
                    className="suggest-item"
                    onClick={() => {
                      setShowSuggestions(false);
                      nav.open(m);
                    }}
                  >
                    <div className="suggest-Thumb">
                      {m.cover && <img src={proxied(m.cover, m.coverReferer)} alt="" />}
                    </div>
                    <div className="suggest-info">
                      <div className="suggest-title">{title}</div>
                      {sub && <div className="suggest-sub">{sub}</div>}
                      <div className="suggest-meta">
                        <span>{m.sourceId === ANILIST_ID ? 'AniList' : findSource(m.sourceId)?.name}{siteCount > 1 ? ` +${siteCount - 1}` : ''}</span>
                        {m.rating && m.rating > 0 ? <span>★ {m.rating.toFixed(1)}</span> : null}
                        {m.kind && <span>{m.kind.toUpperCase()}</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
              <button className="suggest-footer" onClick={submitSearch}>
                {t('search_show_all')}: «{q.trim()}»
              </button>
            </div>
          )}
        </div>

        <button className="btn primary" onClick={submitSearch}>
          {t('search_btn')}
        </button>

        {/* Сортировка */}
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value as SortBy)}>
          <option value="popular">{t('sort_popular')}</option>
          <option value="rating">{t('sort_rating')}</option>
          <option value="new">{t('sort_new')}</option>
          <option value="chapters">{t('sort_chapters')}</option>
        </select>

        {/* Тип (Манга / Манхва / Маньхуа) */}
        <select className="select" value={kind} onChange={(e) => setKind(e.target.value as MangaKind)}>
          <option value="all">{t('kind_all')}</option>
          <option value="manga">{t('kind_manga')}</option>
          <option value="manhwa">{t('kind_manhwa')}</option>
          <option value="manhua">{t('kind_manhua')}</option>
        </select>

        {/* Кнопка разворачивания Жанров (мультивыбор) */}
        <button
          className={'btn filter-toggle' + (openPanel === 'genres' || selectedGenres.length > 0 ? ' active-btn' : '')}
          onClick={() => setOpenPanel(openPanel === 'genres' ? 'none' : 'genres')}
        >
          <span>
            {t('btn_genres')}
            {selectedGenres.length > 0 ? ` (${selectedGenres.length})` : ''}
          </span>
          <Icon name="chevron" size={16} />
        </button>
      </div>

      {/* Раскрывающаяся панель мультивыбора Жанров */}
      {openPanel === 'genres' && (
        <div className="panel dropdown-panel">
          <div className="dropdown-panel-head">
            <b>{t('btn_genres')}</b>
            <div style={{ display: 'flex', gap: 8 }}>
              {selectedGenres.length > 0 && (
                <button className="btn small-btn" onClick={() => setSelectedGenres([])}>
                  {t('clear_selection')}
                </button>
              )}
              <button className="iconbtn" onClick={() => setOpenPanel('none')}>
                <Icon name="close" size={16} />
              </button>
            </div>
          </div>
          <div className="chips" style={{ marginBottom: 0 }}>
            {GENRES.map((g) => {
              const on = selectedGenres.includes(g.id);
              return (
                <button
                  key={g.id}
                  className={'chip' + (on ? ' on' : '')}
                  onClick={() => toggleGenre(g.id)}
                >
                  {on && <Icon name="check" size={13} />}{' '}
                  {uiLang === 'en' ? g.nameEn : g.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Активные теги выбранных жанров (для быстрого снятия) */}
      {selectedGenres.length > 0 && openPanel !== 'genres' && (
        <div className="chips" style={{ marginTop: 4 }}>
          {selectedGenres.map((gid) => {
            const g = GENRES.find((x) => x.id === gid);
            if (!g) return null;
            return (
              <button key={gid} className="chip on" onClick={() => toggleGenre(gid)}>
                {uiLang === 'en' ? g.nameEn : g.name} ×
              </button>
            );
          })}
          <button className="chip" onClick={() => setSelectedGenres([])}>
            {t('btn_reset')}
          </button>
        </div>
      )}

      <div className="catalog-heading">
        <h2>
          {submittedQ
            ? `${t('heading_search')}: «${submittedQ}»`
            : sort === 'rating'
            ? t('sort_rating')
            : sort === 'new'
            ? t('sort_new')
            : sort === 'chapters'
            ? t('sort_chapters')
            : t('sort_popular')}
        </h2>
        {(selectedGenres.length > 0 || kind !== 'all' || submittedQ) && (
          <button className="btn small-btn" onClick={resetAllFilters}>
            {t('btn_reset')}
          </button>
        )}
      </div>

      {errs.map(({ sourceId, message }) => (
        <div key={sourceId || 'anilist'} className="err">
          {message}{' '}
          {sourceId && <SourceReaderButton target={sourceReaderTarget(sourceId, { query: submittedQ })} />}
        </div>
      ))}

      {!explicit && errs.length > 0 && (
        <button className="btn" onClick={() => void load(items.length ? page + 1 : 1, items.length === 0)} disabled={loading}>
          {t('retry_source')}
        </button>
      )}

      {loading && items.length === 0 ? (
        <div className="catalog-loading" role="status" aria-label={t('loading')}>
          <span className="muted">{t('loading')}</span>
          <div className="grid" aria-hidden="true">
            {Array.from({ length: 10 }, (_, i) => <div key={i} className="cover" />)}
          </div>
        </div>
      ) : <MangaGrid items={items} onPick={nav.open} />}
      {loading && items.length > 0 && <div className="muted center" role="status">{t('loading')}</div>}
      {!loading && hasMore && (
        <div className="center">
          <button className="btn" onClick={() => load(page + 1, false)}>
            {t('load_more')}
          </button>
        </div>
      )}
      {!loading && items.length === 0 && !errs.length && (
        <div className="muted center">{t(explicit && !targetSources.length ? 'sources_disabled' : 'nothing_found')}</div>
      )}
    </div>
  );
}
