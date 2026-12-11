import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { discoverChapterAlternatives, loadChapterPages, type ChapterAlternative } from '../sources/chapterRecovery';
import { sourceFailure } from '../sources/sourceFailure';
import type { Chapter, Manga, Page } from '../sources/types';
import type { Nav } from '../App';
import { offlinePages, prepareChapter, proxied } from '../lib/http';
import {
  matchesBookmark,
  UPSCALE_OPTIONS,
  useStore,
  type ReadMode,
  type UpscaleMode,
} from '../lib/store';
import { getDisplayTitle } from '../lib/i18n';
import Icon from '../components/Icon';
import SourceReaderButton from '../components/SourceReaderButton';
import { sourceReaderTarget } from '../sources/readerWindow';
import { isAndroid } from '../lib/android';

function PageImage({
  pageItem,
  upscale,
  maxWidthStyle,
  widthStyle,
  maxHeightStyle,
  eager,
  failureMessage,
  onFailure,
}: {
  pageItem: Page;
  upscale: UpscaleMode;
  maxWidthStyle: string;
  widthStyle: string;
  maxHeightStyle?: string;
  eager?: boolean;
  failureMessage: string;
  onFailure: () => void;
}) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [original, setOriginal] = useState(false);
  const originalUrl = proxied(pageItem.url, pageItem.referer, 'off', pageItem.cookie);
  const imageUrl = original ? originalUrl : proxied(pageItem.url, pageItem.referer, upscale, pageItem.cookie);
  return (
    <div
      className={'page-wrap' + (status === 'ready' ? '' : ' page-placeholder')}
      style={{
        maxWidth: maxWidthStyle,
        width: widthStyle,
      }}
    >
      {status === 'failed' ? <p className="err" role="status">{failureMessage}</p> : <img
        src={imageUrl}
        alt=""
        loading={maxHeightStyle || eager ? 'eager' : 'lazy'}
        onLoad={() => setStatus('ready')}
        onError={() => {
          if (imageUrl !== originalUrl) {
            setOriginal(true);
            return;
          }
          setStatus('failed');
          onFailure();
        }}
        style={{
          width: '100%',
          maxHeight: maxHeightStyle,
          display: 'block',
          objectFit: 'contain',
        }}
      />}
    </div>
  );
}

export default function Reader({
  manga,
  chapters,
  index,
  startPage = 0,
  initialPages,
  nav,
  onChapter,
  onSource,
}: {
  manga: Manga;
  chapters: Chapter[];
  index: number;
  startPage?: number;
  initialPages?: Page[];
  nav: Nav;
  onChapter: (i: number) => void;
  onSource: (alternative: ChapterAlternative) => void;
}) {
  const {
    settings,
    isChapterDownloaded,
    updateSettings,
    recordHistory,
    recordStats,
    bookmarks,
    toggleBookmark,
    completeChapter,
    uiLang,
    t,
  } = useStore();
  const ch = chapters[index];

  const [pages, setPages] = useState<Page[]>(initialPages || []);
  const [page, setPage] = useState(startPage);
  const [mode, setMode] = useState<ReadMode>(settings.mode);
  const [upscale, setUpscale] = useState<UpscaleMode>(settings.upscale || 'rust_manga_hq');
  const [bar, setBar] = useState(true);
  const [loading, setLoading] = useState(!initialPages);
  const [attempt, setAttempt] = useState(0);
  const [err, setErr] = useState('');
  const [imageFailed, setImageFailed] = useState(false);
  const [alternatives, setAlternatives] = useState<ChapterAlternative[]>([]);
  const [checkingSources, setCheckingSources] = useState(false);
  const readingFailed = !loading && (Boolean(err) || imageFailed || !pages.length);
  const recoveryLang = settings.lang !== 'all' && (ch.lang === 'ru' || ch.lang === 'en') ? ch.lang : settings.lang;
  const sourceRecoveryKey = [recoveryLang, ...settings.selectedSources].join(',');
  const scroller = useRef<HTMLDivElement>(null);
  const seenPages = useRef(new Set<number>());
  const resumePage = useRef(startPage);
  const offlinePath = isChapterDownloaded(manga, ch);

  useEffect(() => {
    if (initialPages && attempt === 0) return;
    let active = true;
    const local = offlinePath ? offlinePages(offlinePath).catch(() => []) : Promise.resolve([]);
    local.then((pages) => pages.length ? pages : loadChapterPages(manga.sourceId, ch.id))
      .then((list) => {
        if (!active) return;
        const initial = Math.min(Math.max(0, Math.trunc(resumePage.current) || 0), Math.max(0, list.length - 1));
        resumePage.current = initial;
        setPage(initial);
        setPages(list);
      })
      .catch((e) => { if (active) setErr(sourceFailure(e, uiLang)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [manga.sourceId, ch.id, initialPages, attempt, offlinePath]);

  const retryChapter = () => {
    resumePage.current = page;
    setLoading(true);
    setErr('');
    setPages([]);
    setImageFailed(false);
    setAlternatives([]);
    setAttempt((value) => value + 1);
  };

  useEffect(() => {
    if (!readingFailed) return;
    let active = true;
    setAlternatives([]);
    setCheckingSources(true);
    void discoverChapterAlternatives(manga, ch, settings, recoveryLang, (alternative) => {
      if (active) setAlternatives((items) => [...items, alternative]);
    }, () => active).finally(() => {
      if (active) setCheckingSources(false);
    });
    return () => { active = false; };
  }, [readingFailed, manga, ch, sourceRecoveryKey]);

  useEffect(() => {
    if (pages.length && !pages[0].url.startsWith('http://mimg.localhost/offline?')) {
      void prepareChapter(pages.slice(resumePage.current + 1, resumePage.current + 5), upscale);
    }
  }, [pages, upscale]);

  useLayoutEffect(() => {
    if (mode === 'webtoon' && pages.length) {
      scroller.current?.children[resumePage.current]?.scrollIntoView({ block: 'start' });
    }
  }, [mode, pages, upscale]);

  // Custom mouse wheel sensitivity handler
  useEffect(() => {
    const el = scroller.current;
    if (!el || mode !== 'webtoon') return;
    const sens = settings.scrollSensitivity ?? 1.0;
    if (Math.abs(sens - 1.0) < 0.05) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      e.preventDefault();
      el.scrollTop += e.deltaY * sens;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [mode, settings.scrollSensitivity]);

  useEffect(() => {
    if (loading || !pages.length) return;
    const timer = setInterval(() => {
      if (document.hasFocus() && document.visibilityState === 'visible') recordStats(manga, 0, 5);
    }, 5000);
    return () => clearInterval(timer);
  }, [ch.id, loading, pages.length]);

  const step = mode === 'double' ? 2 : 1;
  useEffect(() => {
    if (loading || !pages.length) return;
    resumePage.current = page;
    recordHistory({ manga, chapterId: ch.id, chapterTitle: ch.title, page, at: Date.now() });
    let added = 0;
    for (let i = page; i < Math.min(page + step, pages.length); i++) {
      if (seenPages.current.has(i)) continue;
      seenPages.current.add(i);
      added++;
    }
    if (added) recordStats(manga, added, 0);
  }, [page, pages.length, loading, step]);

  const prevChapter = () => index < chapters.length - 1 && onChapter(index + 1);
  const nextChapter = () => {
    if (index <= 0 || !pages.length || loading || readingFailed) return;
    completeChapter(manga, ch);
    onChapter(index - 1);
  };

  const prev = () => (page > 0 ? setPage(Math.max(0, page - step)) : prevChapter());
  const finishChapter = () => {
    if (!pages.length || loading || readingFailed) return;
    completeChapter(manga, ch);
    if (index > 0) onChapter(index - 1);
    else nav.back();
  };
  const next = () => (page + step < pages.length ? setPage(page + step) : finishChapter());

  /** Move one page and keep the webtoon scroller in sync. */
  const goPage = (delta: number) => {
    if (!pages.length) return;
    const target = Math.max(0, Math.min(pages.length - 1, page + delta));
    if (target === page) return;
    if (mode === 'webtoon') {
      scroller.current?.children[target]?.scrollIntoView({ block: 'start' });
    } else setPage(target);
  };

  // Arrow keys: right/left = next/previous chapter, up/down = previous/next page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;

      switch (e.key) {
        case 'ArrowRight':
          e.preventDefault();
          nextChapter();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          prevChapter();
          break;
        case 'ArrowUp':
          e.preventDefault();
          goPage(-1);
          break;
        case 'ArrowDown':
          e.preventDefault();
          goPage(1);
          break;
        case ' ':
          if (mode !== 'webtoon') {
            e.preventDefault();
            next();
          }
          break;
        case 'Escape':
          nav.back();
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, page, pages.length, index, chapters.length, loading, nav]);

  const bookmarked = bookmarks.some((b) => matchesBookmark(b, manga, ch.id, page));

  return (
    <div className="reader">
      <div className={'rbar' + (bar ? '' : ' hidden')}>
        <button className="btn" onClick={nav.back}>
          <Icon name="back" size={16} /> {t('back')}
        </button>
        <div className="rtitle">
          {getDisplayTitle(manga, uiLang)} — {ch.title}
        </div>
        <span className="muted">
          {pages.length ? `${page + 1} / ${pages.length}` : ''}
        </span>

        {/* Переключатель режима апскейлера */}
        <select
          className="select"
          value={upscale}
          onChange={(e) => {
            const v = e.target.value as UpscaleMode;
            setUpscale(v);
            updateSettings({ upscale: v });
          }}
        >
          {UPSCALE_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>
              {t(o.labelKey)}
            </option>
          ))}
        </select>

        <select
          className="select"
          value={mode}
          onChange={(e) => {
            const value = e.target.value as ReadMode;
            setMode(value);
            updateSettings({ mode: value });
          }}
        >
          <option value="webtoon">{t('mode_webtoon')}</option>
          <option value="single">{t('mode_single')}</option>
          <option value="double">{t('mode_double')}</option>
        </select>

        <button
          className={'btn' + (bookmarked ? ' primary' : '')}
          disabled={loading || !pages.length}
          onClick={() =>
            toggleBookmark({
              manga,
              chapterId: ch.id,
              chapterTitle: ch.title,
              chapterIndex: index,
              page,
            })
          }
        >
          <Icon name="bookmark" size={15} /> {t('bookmark_btn')}
        </button>
        <button className="btn" disabled={index >= chapters.length - 1} onClick={prevChapter}>
          {t('prev_ch')}
        </button>
        <button className="btn" disabled={index <= 0 || loading || !pages.length || readingFailed} onClick={nextChapter}>
          {t('next_ch')}
        </button>
      </div>

      {loading && <div className="muted center" style={{ marginTop: 80 }}>{t('loading_pages')}</div>}
      {!loading && !err && !pages.length && <div className="muted center" style={{ marginTop: 80 }}>{t('no_pages')}</div>}
      {readingFailed && (
        <div className="reader-source-action panel">
          <div className="err" role="alert">
            {err ? `${t('reader_chapter_failed')} · ${err}` : t(imageFailed ? 'page_load_error' : 'no_pages')}
          </div>
          <button className="btn small-btn" onClick={retryChapter}>{t('reader_retry_chapter')}</button>
          <SourceReaderButton target={sourceReaderTarget(manga.sourceId, { titleId: manga.id, chapterId: ch.id })} />
          {(manga.sourceId === 'allhen' || manga.sourceId === 'hentailib') &&
            <SourceReaderButton external target={sourceReaderTarget(manga.sourceId, { titleId: manga.id, chapterId: ch.id })} />}
          {manga.sourceId === 'allhen' &&
            <SourceReaderButton external titlePage target={sourceReaderTarget(manga.sourceId, { titleId: manga.id })} />}
          {alternatives.map((alternative) => (
            <button key={alternative.manga.sourceId} className="btn small-btn" onClick={() => onSource(alternative)}>
              {t(alternative.manga.sourceId === manga.sourceId ? 'reader_updated_chapter' : 'reader_same_chapter')} · {alternative.sourceName}
              {alternative.chapters[alternative.index].lang ? ` (${alternative.chapters[alternative.index].lang!.toUpperCase()})` : ''}
            </button>
          ))}
          {!alternatives.length && <span className="muted" role="status">
            {t(checkingSources ? 'reader_checking_sources' : 'reader_no_alternatives')}
          </span>}
        </div>
      )}
      {!readingFailed && !loading && isAndroid() && manga.sourceId === 'allhen' && (
        <div className="reader-source-action panel">
          <SourceReaderButton target={sourceReaderTarget(manga.sourceId, { titleId: manga.id, chapterId: ch.id })} />
        </div>
      )}

      {mode === 'webtoon' ? (
        <div
          ref={scroller}
          className="scroller"
          onClick={() => setBar((b) => !b)}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (!pages.length) return;
            const anchor = el.getBoundingClientRect().top + el.clientHeight / 3;
            let first = 0;
            let last = pages.length - 1;
            while (first < last) {
              const mid = Math.floor((first + last) / 2);
              if (el.children[mid].getBoundingClientRect().bottom <= anchor) first = mid + 1;
              else last = mid;
            }
            if (first !== page) setPage(first);
          }}
        >
          {pages.map((p, i) => (
            <PageImage
              key={`${i}-${upscale}`}
              pageItem={p}
              eager={i === 0 || i === resumePage.current}
              failureMessage={t('page_load_error')}
              onFailure={() => setImageFailed(true)}
              upscale={upscale}
              maxWidthStyle={settings.fitWidth ? `${settings.maxWidth}px` : 'none'}
              widthStyle={settings.fitWidth ? '100%' : 'auto'}
            />
          ))}
          {pages.length > 0 && (
            <div className="center" style={{ padding: 40, display: 'flex', justifyContent: 'center', gap: 12 }}>
              <button className="btn" disabled={index >= chapters.length - 1} onClick={(e) => { e.stopPropagation(); prevChapter(); }}>
                {t('prev_ch')}
              </button>
              <button className="btn primary" disabled={readingFailed} onClick={(e) => { e.stopPropagation(); finishChapter(); }}>
                {t(index > 0 ? 'next_ch' : 'finish_ch')}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div
          className="paged"
          onClick={(e) => {
            const w = e.currentTarget.clientWidth;
            if (e.clientX < w * 0.35) prev();
            else if (e.clientX > w * 0.65) next();
            else setBar((b) => !b);
          }}
        >
          {pages.slice(page, page + step).map((p, i) => (
            <PageImage
              key={`${page + i}-${upscale}`}
              pageItem={p}
              failureMessage={t('page_load_error')}
              onFailure={() => setImageFailed(true)}
              upscale={upscale}
              maxWidthStyle={mode === 'double' ? '49%' : '100%'}
              widthStyle="auto"
              maxHeightStyle="100vh"
            />
          ))}
        </div>
      )}
    </div>
  );
}
