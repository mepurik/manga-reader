import { useEffect, useRef, useState } from 'react';
import { findSource, getActiveSources, getSource, isExplicitManga, mangaPresentation } from '../sources';
import { findSourceTitle, matchEvidence, withParserTimeout } from '../sources/match';
import { sourceReaderTarget } from '../sources/readerWindow';
import SourceReaderButton from '../components/SourceReaderButton';
import type { Chapter, Lang, Manga } from '../sources/types';
import type { Nav } from '../App';
import { downloadChapterToDisk, openDownloadsFolder, proxied, translateTextApi } from '../lib/http';
import { mkey, useStore } from '../lib/store';
import { getDisplayTitle, getSubtitle } from '../lib/i18n';
import { ANILIST_ID, getAniListMedia, searchAniList, toAniListManga } from '../lib/anilist';
import Icon from '../components/Icon';

const str = (v: any): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

interface SiteEntry {
  sourceId: string;
  sourceName: string;
  manga: Manga;
}

interface ChapterResult {
  chapters: Chapter[];
  error?: string;
}

const chapterRequestKey = (manga: Manga, lang: Lang) => JSON.stringify([manga.sourceId, manga.id, lang]);

export default function Detail({ manga, nav }: { manga: Manga; nav: Nav }) {
  const {
    inLibrary,
    toggleLibrary,
    replaceLibrarySource,
    history,
    settings,
    uiLang,
    t,
    isChapterRead,
    toggleChapterRead,
    markChaptersUpTo,
    markAllChapters,
    isChapterDownloaded,
    markChapterDownloaded,
  } = useStore();

  const directSource = findSource(manga.sourceId);
  const explicit = isExplicitManga(manga);
  const fromAniList = manga.sourceId === ANILIST_ID;
  const [discovered, setDiscovered] = useState<SiteEntry[]>([]);
  const [chosenSite, setChosenSite] = useState<string | null>(null);
  const [info, setInfo] = useState<Manga>(() => mangaPresentation(manga));
  const [infoReady, setInfoReady] = useState(false);
  const [lang, setLang] = useState<Lang>(settings.lang);
  const [searchingSites, setSearchingSites] = useState(true);
  const [sourceErrors, setSourceErrors] = useState<{ sourceId: string; message: string }[]>([]);
  const [chapterRetry, setChapterRetry] = useState(0);
  const [chapterLists, setChapterLists] = useState<Record<string, ChapterResult>>({});
  const pendingChapters = useRef(new Set<string>());
  const [err, setErr] = useState('');
  const [chapQuery, setChapQuery] = useState('');
  const [translation, setTranslation] = useState<{ key: string; text?: string } | null>(null);
  const pendingDownloads = useRef(new Set<string>());
  const [downloadingIds, setDownloadingIds] = useState<Record<string, boolean>>({});
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState('');

  useEffect(() => {
    let cancelled = false;
    const loadInfo = async () => {
      if (explicit) {
        const response = directSource
          ? await withParserTimeout(directSource.detail(manga.id)).catch(() => undefined)
          : undefined;
        if (!cancelled) {
          setInfo({ ...manga, ...response, id: manga.id, sourceId: manga.sourceId, isHentai: true });
          setInfoReady(true);
        }
        return;
      }

      let display = mangaPresentation(manga);
      if (manga.anilistId) {
        const media = await withParserTimeout(getAniListMedia(manga.anilistId)).catch(() => null);
        if (media) display = toAniListManga(media, uiLang);
      } else {
        const titles = [...new Set([manga.title, ...(manga.altTitles || [])])].slice(0, 3);
        for (const title of titles) {
          const media = await withParserTimeout(searchAniList(title)).catch(() => null);
          if (cancelled) return;
          if (!media) continue;
          const candidate = toAniListManga(media, uiLang);
          if (matchEvidence(manga, candidate) !== undefined) {
            display = candidate;
            break;
          }
        }
      }
      if (!cancelled) {
        setInfo(display);
        setInfoReady(true);
      }
    };
    void loadInfo();
    return () => { cancelled = true; };
  }, [manga, directSource, explicit, uiLang]);

  const searchTarget: Manga = explicit ? info : {
    ...manga, ...info,
    id: manga.id, sourceId: manga.sourceId,
    altTitles: [...new Set([manga.title, ...(manga.altTitles || []), ...(info.altTitles || [])])],
  };
  const explicitTarget = isExplicitManga(searchTarget);
  const adult = explicitTarget ? 'allow' : settings.adult;
  const eligible = getActiveSources({ ...settings, adult, hentai: explicitTarget ? 'only' : 'hide' })
    .filter((source) => source.id !== manga.sourceId && (lang === 'all' || source.lang === 'multi' || source.lang === lang)
      && (explicitTarget ? source.isHentaiSource || source.supportsExplicitCatalog : !source.isHentaiSource && (!source.isComicsSource || manga.isComics || directSource?.isComicsSource)));
  const eligibleIds = eligible.map((source) => source.id).join(',');
  const matcherKey = JSON.stringify([
    searchTarget.title, searchTarget.altTitles, searchTarget.author, searchTarget.year, searchTarget.kind, explicitTarget,
  ]);

  useEffect(() => {
    if (!infoReady) return;
    let cancelled = false;
    setDiscovered([]);
    setSourceErrors([]);
    setSearchingSites(eligible.length > 0);
    const filter = { lang, adult, hentai: explicitTarget ? 'only' : 'hide' } as const;

    const searches = eligible.map(async (source) => {
      try {
        const match = await findSourceTitle(source, searchTarget, filter);
        if (!cancelled && match) {
          setDiscovered((prev) => [...prev, { sourceId: source.id, sourceName: source.name, manga: match }]);
        }
      } catch (e) {
        if (!cancelled) {
          const message = e instanceof Error ? e.message : String(e);
          setSourceErrors((prev) => [...prev, {
            sourceId: source.id,
            message: message.startsWith(`${source.name}:`) ? message : `${source.name}: ${message}`,
          }]);
        }
      }
    });
    void Promise.all(searches).then(() => { if (!cancelled) setSearchingSites(false); });
    return () => { cancelled = true; };
  }, [infoReady, matcherKey, eligibleIds, lang, adult]);

  const sites = [
    ...(directSource ? [{ sourceId: directSource.id, sourceName: directSource.name, manga: explicit ? info : manga }] : []),
    ...[...discovered].sort((a, b) => eligible.findIndex((source) => source.id === a.sourceId) - eligible.findIndex((source) => source.id === b.sourceId)),
  ];

  const chapterTargets = JSON.stringify(sites.map((site) => [site.manga.sourceId, site.manga.id]));
  useEffect(() => {
    for (const site of sites) {
      const key = chapterRequestKey(site.manga, lang);
      if (pendingChapters.current.has(key)) continue;
      pendingChapters.current.add(key);
      const source = getSource(site.sourceId);
      void withParserTimeout(source.chapters(site.manga.id, lang)).then((chapters) => {
        const filtered = lang === 'all' ? chapters : chapters.filter((chapter) =>
          (chapter.lang || source.lang) === lang || (!chapter.lang && source.lang === 'multi'),
        );
        setChapterLists((prev) => ({ ...prev, [key]: { chapters: filtered } }));
      }).catch((e) => {
        setChapterLists((prev) => ({ ...prev, [key]: { chapters: [], error: e?.message || String(e) } }));
      });
    }
  }, [chapterTargets, lang, chapterRetry]);

  const previousReading = history.find((item) => sites.some((site) => mkey(site.manga) === mkey(item.manga)));
  const activeSite = sites.find((site) => site.sourceId === chosenSite)
    || (directSource && sites[0])
    || sites.find((site) => previousReading?.manga.sourceId === site.sourceId)
    || sites.find((site) => chapterLists[chapterRequestKey(site.manga, lang)]?.chapters.length)
    || sites[0];
  const activeSourceId = activeSite?.sourceId;
  const chapterList = activeSite ? chapterLists[chapterRequestKey(activeSite.manga, lang)] : undefined;
  const chapters = chapterList?.chapters || [];
  const loadingChapters = Boolean(activeSite && !chapterList);
  const chapterError = chapterList?.error;

  const displayManga = explicit ? activeSite?.manga || info : info;
  const activeManga: Manga = activeSite ? {
    ...displayManga,
    id: activeSite.manga.id,
    sourceId: activeSite.sourceId,
    isHentai: explicit,
  } : displayManga;
  const retired = !directSource && !fromAniList;
  const canRelink = retired && inLibrary(manga) && Boolean(activeSite);
  const libraryManga = fromAniList ? info : canRelink ? manga : activeManga;
  const description = str(displayManga.description);
  const translationKey = JSON.stringify([mkey(activeManga), uiLang, description]);
  const translatedDesc = translation?.key === translationKey ? translation.text : undefined;
  const translatingDesc = translation?.key === translationKey && translation.text === undefined;

  const saved = inLibrary(libraryManga);
  const last = history.find((h) => mkey(h.manga) === mkey(activeManga));
  const lastIdx = chapters.findIndex((c) => c.id === last?.chapterId);

  const readCount = chapters.filter((c) => isChapterRead(activeManga, c)).length;

  const nextUnreadIdx = (() => {
    for (let i = chapters.length - 1; i >= 0; i--) {
      if (!isChapterRead(activeManga, chapters[i])) return i;
    }
    return lastIdx >= 0 ? lastIdx : chapters.length - 1;
  })();

  const handleTranslateDesc = async () => {
    if (!description) return;
    if (translatedDesc) {
      setTranslation(null);
      return;
    }
    const request = { key: translationKey };
    setTranslation(request);
    try {
      const text = await translateTextApi(description, uiLang);
      setTranslation((current) => current === request ? { ...request, text } : current);
    } catch {
      setTranslation((current) => current === request ? null : current);
    }
  };

  const handleDownloadChapter = async (ch: Chapter) => {
    const key = JSON.stringify([mkey(activeManga), ch.id]);
    if (pendingDownloads.current.has(key)) return;
    pendingDownloads.current.add(key);
    setDownloadingIds((prev) => ({ ...prev, [key]: true }));
    try {
      const src = getSource(activeManga.sourceId);
      const pages = await src.pages(ch.id);
      if (!pages.length) throw new Error(t('no_pages'));
      const res = await downloadChapterToDisk(
        getDisplayTitle(activeManga, uiLang),
        ch.title || `Ch_${ch.number || ch.id}`,
        pages,
        settings.upscale,
      );
      if (!res.ok) throw new Error(res.error || t('download_failed'));
      markChapterDownloaded(activeManga, ch, res.dir);
    } catch (e: any) {
      setErr(e?.message || String(e));
    } finally {
      pendingDownloads.current.delete(key);
      setDownloadingIds((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleDownloadAll = async () => {
    if (downloadingAll || !chapters.length) return;
    setDownloadingAll(true);
    const ordered = [...chapters].reverse();
    for (let i = 0; i < ordered.length; i++) {
      const ch = ordered[i];
      setDownloadProgress(`${i + 1} / ${ordered.length}`);
      if (!isChapterDownloaded(activeManga, ch)) {
        await handleDownloadChapter(ch);
      }
    }
    setDownloadProgress('');
    setDownloadingAll(false);
  };

  const displayTitle = getDisplayTitle(displayManga, uiLang);
  const subtitle = getSubtitle(displayManga, uiLang);

  const visibleChapters = chapQuery.trim()
    ? chapters
        .map((c, idx) => ({ c, idx }))
        .filter(({ c }) => {
          const needle = chapQuery.trim().toLowerCase();
          return (
            str(c.title).toLowerCase().includes(needle) ||
            str(c.number).toLowerCase().includes(needle)
          );
        })
    : chapters.map((c, idx) => ({ c, idx }));

  return (
    <div>
      <button className="btn" onClick={nav.back}>
        <Icon name="back" size={16} /> {t('back')}
      </button>

      <div className="panel source-switcher">
        <div className="source-switcher-label">
          <Icon name="globe" size={18} />
          <span>{t('source_select_label')}</span>
        </div>
        <div className="chips" style={{ marginBottom: 0 }}>
          {sites.map((s) => {
            const isCurrent = s.sourceId === activeSourceId;
            return (
              <button
                key={s.sourceId}
                className={'chip' + (isCurrent ? ' on' : '')}
                onClick={() => { setChosenSite(s.sourceId); setErr(''); }}
              >
                {s.sourceName}
                {chapterLists[chapterRequestKey(s.manga, lang)]?.chapters.length !== undefined
                  ? ` (${chapterLists[chapterRequestKey(s.manga, lang)].chapters.length})` : ''}
              </button>
            );
          })}
          {searchingSites && <span className="muted" style={{ alignSelf: 'center' }}>{t('searching_sources')}</span>}
          {!searchingSites && !sites.length && <span className="muted">{t('sources_not_found')}</span>}
        </div>
      </div>

      {!directSource && !fromAniList && <p className="muted">{t('saved_source_removed')}</p>}
      {sourceErrors.length > 0 && (
        <details className="muted">
          <summary>{t('source_search_errors')} ({sourceErrors.length})</summary>
          <ul>{sourceErrors.map(({ sourceId, message }) => (
            <li key={sourceId}>
              {message}{' '}
              <SourceReaderButton target={sourceReaderTarget(sourceId, { query: displayTitle })} />
            </li>
          ))}</ul>
        </details>
      )}

      {!explicit && infoReady && !info.verifiedAniList && <p className="muted">{t('anilist_metadata_unavailable')}</p>}
      {displayManga.bannerImage && (
        <div className="detail-banner">
          <img src={proxied(displayManga.bannerImage)} alt="" />
        </div>
      )}

      <div className="detail panel">
        {displayManga.cover && (
          <img className="dcover" src={proxied(displayManga.cover, displayManga.coverReferer)} alt={displayTitle} />
        )}
        <div className="dinfo">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0 }}>{displayTitle}</h1>
            {displayManga.rating && displayManga.rating > 0 ? (
              <span className="rating-pill">
                <Icon name="star" size={15} /> {displayManga.rating.toFixed(1)}
              </span>
            ) : null}
            {activeManga.isHentai ? (
              <span className="tag nsfw-tag">HENTAI</span>
            ) : activeManga.isAdult ? (
              <span className="tag adult-tag">18+</span>
            ) : null}
            {displayManga.metaSource === 'anilist' && (
              <span className="tag meta-tag">{t('anilist_meta')}</span>
            )}
          </div>
          {subtitle && <div className="muted" style={{ marginTop: 4 }}>{subtitle}</div>}

          <div className="muted" style={{ marginTop: 6 }}>
            {[str(displayManga.author), str(displayManga.status), activeSite?.sourceName || (fromAniList ? 'AniList' : '')]
              .filter(Boolean)
              .join(' • ')}
          </div>
          <div className="muted" style={{ marginTop: 4, fontSize: 11 }}>ID: {mkey(activeManga)}</div>

          {displayManga.tags && displayManga.tags.length > 0 && (
            <div className="tags">
              {displayManga.tags.slice(0, 14).map((tg, idx) => (
                <span key={`${tg}-${idx}`} className="tag">
                  {str(tg)}
                </span>
              ))}
            </div>
          )}

          {displayManga.description && (
            <div>
              <p className="desc">{translatedDesc || str(displayManga.description)}</p>
              <button
                className="btn small-btn"
                onClick={handleTranslateDesc}
                disabled={translatingDesc}
                style={{ marginBottom: 8 }}
              >
                <Icon name="globe" size={14} />{' '}
                {translatingDesc
                  ? t('loading')
                  : translatedDesc
                  ? t('btn_show_orig_desc')
                  : t('btn_translate_desc')}
              </button>
            </div>
          )}

          {(displayManga.characters?.length || displayManga.relations?.length) ? (
            <div className="anilist-sections">
              {displayManga.characters?.length ? (
                <div className="panel anilist-section">
                  <h3 className="h">{t('anilist_characters')}</h3>
                  <div className="anilist-grid">
                    {displayManga.characters.map((c, i) => (
                      <div key={`${c.name}-${i}`} className="anilist-char">
                        {c.image && <img src={proxied(c.image)} alt="" loading="lazy" />}
                        <div>
                          <b>{c.name}</b>
                          {c.native && c.native !== c.name && <div className="muted">{c.native}</div>}
                          {c.role && <div className="muted">{c.role}</div>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {displayManga.relations?.length ? (
                <div className="panel anilist-section">
                  <h3 className="h">{t('anilist_relations')}</h3>
                  <div className="anilist-grid">
                    {displayManga.relations.map((r) => {
                      const content = (
                        <>
                          {r.cover && <img src={proxied(r.cover)} alt="" loading="lazy" />}
                          <div>
                            <b>{r.title}</b>
                            <div className="muted">{r.relationType.replace(/_/g, ' ').toLowerCase()}</div>
                          </div>
                        </>
                      );
                      return r.anilistId ? (
                        <a
                          key={`${r.anilistId}-${r.relationType}`}
                          className="anilist-char"
                          href={`https://anilist.co/manga/${r.anilistId}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {content}
                        </a>
                      ) : (
                        <div key={`${r.title}-${r.relationType}`} className="anilist-char">{content}</div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="actions">
            {chapters.length > 0 && (
              <button
                className="btn primary"
                onClick={() =>
                  nav.read(
                    activeManga,
                    chapters,
                    lastIdx >= 0 ? lastIdx : nextUnreadIdx,
                    lastIdx >= 0 ? last?.page : undefined,
                  )
                }
              >
                <Icon name="book" size={16} />{' '}
                {lastIdx >= 0
                  ? `${t('continue_reading')} (${last!.chapterTitle})`
                  : readCount > 0 && nextUnreadIdx >= 0
                  ? `${t('continue_reading')} (${chapters[nextUnreadIdx].title})`
                  : t('start_reading')}
              </button>
            )}

            <button
              className="btn"
              aria-pressed={saved}
              onClick={() => toggleLibrary(libraryManga)}
            >
              <Icon name="star" size={16} /> {saved ? t('in_library') : t('add_to_library')}
            </button>
            {canRelink && (
              <button className="btn" onClick={() => replaceLibrarySource(manga, activeManga)}>
                {t('replace_library_source')}
              </button>
            )}

            {chapters.length > 0 && (
              <button className="btn" onClick={handleDownloadAll} disabled={downloadingAll}>
                <Icon name="download" size={16} />{' '}
                {downloadingAll ? `${t('downloading')} (${downloadProgress})` : t('download_all')}
              </button>
            )}

            <button className="btn" onClick={() => openDownloadsFolder()}>
              <Icon name="folder" size={16} /> {t('open_downloads')}
            </button>

            <select className="select" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
              <option value="all">{t('lang_all')}</option>
              <option value="ru">{t('lang_ru')}</option>
              <option value="en">{t('lang_en')}</option>
            </select>
          </div>
        </div>
      </div>

      <div className="chapters-header">
        <h3 className="chapters-title">
          {t('chapters_title')} ({chapters.length})
          {chapters.length > 0 && (
            <span className="chapter-progress muted">
              {t('read_progress')}: {readCount} / {chapters.length}
            </span>
          )}
        </h3>
        {chapters.length > 0 && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <div className="searchbox" style={{ maxWidth: 260 }}>
              <Icon name="search" size={16} />
              <input
                type="text"
                placeholder={t('ch_search_placeholder')}
                value={chapQuery}
                onChange={(e) => setChapQuery(e.target.value)}
              />
              {chapQuery && (
                <button className="clearbtn" onClick={() => setChapQuery('')}>
                  ×
                </button>
              )}
            </div>
            <button
              className="btn small-btn"
              onClick={() => markAllChapters(activeManga, chapters, true)}
            >
              <Icon name="check" size={14} /> {t('mark_all_read')}
            </button>
            {readCount > 0 && (
              <button
                className="btn small-btn"
                onClick={() => markAllChapters(activeManga, chapters, false)}
              >
                {t('mark_all_unread')}
              </button>
            )}
          </div>
        )}
      </div>

      {(err || chapterError) && <div className="err" role="alert">{err || chapterError}</div>}
      {activeSite && !loadingChapters && (chapterError || !chapters.length) && (
        <div className="actions">
          {chapterError && (
            <button className="btn small-btn" onClick={() => {
              const key = chapterRequestKey(activeSite.manga, lang);
              pendingChapters.current.delete(key);
              setChapterLists(({ [key]: _, ...remaining }) => remaining);
              setChapterRetry((attempt) => attempt + 1);
            }}>
              {t('retry_source')}
            </button>
          )}
          <SourceReaderButton target={sourceReaderTarget(activeSite.sourceId, { titleId: activeSite.manga.id })} />
        </div>
      )}

      {loadingChapters && <div className="muted center">{t('loading')}</div>}

      {activeSite && !loadingChapters && chapters.length === 0 && !err && !chapterError && (
        <div className="panel muted center">{t('no_chapters_in_source')}</div>
      )}

      <div className="chlist">
        {visibleChapters.map(({ c, idx: i }) => {
          const isRead = isChapterRead(activeManga, c);
          const dlPath = isChapterDownloaded(activeManga, c);
          const isDlBusy = Boolean(downloadingIds[JSON.stringify([mkey(activeManga), c.id])]);

          return (
            <div
              key={c.id}
              className={'chrow' + (isRead ? ' ch-read' : '')}
              onClick={() => nav.read(activeManga, chapters, i)}
            >
              <div className="ch-summary">
                <button
                  className={'read-check-btn' + (isRead ? ' on' : '')}
                  title={t('mark_read_title')}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleChapterRead(activeManga, c);
                  }}
                >
                  <Icon name="check" size={14} />
                </button>
                <span className="ch-title-text">{str(c.title)}</span>
                {isRead && <span className="ch-badge read">{t('read_badge')}</span>}
                {dlPath && (
                  <span
                    className="ch-badge dl"
                    onClick={(e) => {
                      e.stopPropagation();
                      openDownloadsFolder(dlPath);
                    }}
                  >
                    {t('downloaded_badge')}
                  </span>
                )}
              </div>

              <div className="ch-actions">
                {!isRead && i < chapters.length - 1 && (
                  <button
                    className="ch-action-btn"
                    title={t('mark_up_to_here')}
                    onClick={(e) => {
                      e.stopPropagation();
                      markChaptersUpTo(activeManga, chapters, i);
                    }}
                  >
                    ↓ {t('read_badge')}
                  </button>
                )}
                <button
                  className="ch-action-btn"
                  title={t('download_chapter')}
                  disabled={isDlBusy}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (dlPath) openDownloadsFolder(dlPath);
                    else handleDownloadChapter(c);
                  }}
                >
                  <Icon name={dlPath ? 'folder' : 'download'} size={15} />
                  {isDlBusy ? '...' : ''}
                </button>
                <span className="muted" style={{ minWidth: 75, textAlign: 'right' }}>
                  {str(c.date)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
