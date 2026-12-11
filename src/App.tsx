import { useEffect, useRef, useState } from 'react';
import type { Chapter, Manga, Page } from './sources/types';
import Browse from './pages/Browse';
import Library from './pages/Library';
import Offline from './pages/Offline';
import Updates from './pages/Updates';
import AppUpdate from './components/AppUpdate';
import { isAndroid } from './lib/android';
import History from './pages/History';
import Settings from './pages/Settings';
import Detail from './pages/Detail';
import Reader from './pages/Reader';
import Bookmarks from './pages/Bookmarks';
import Stats from './pages/Stats';
import Profiles from './pages/Profiles';
import Icon from './components/Icon';
import ErrorBoundary from './components/ErrorBoundary';
import { useStore } from './lib/store';
import { initAllhenAuth } from './lib/allhenAuth';
import type { I18nKey } from './lib/i18n';

export type Tab = 'browse' | 'hentai' | 'library' | 'offline' | 'updates' | 'bookmarks' | 'history' | 'stats' | 'profiles' | 'settings';

export type View =
  | { t: 'tab' }
  | { t: 'detail'; manga: Manga }
  | { t: 'reader'; manga: Manga; chapters: Chapter[]; index: number; page?: number; pages?: Page[] };

export interface Nav {
  open(m: Manga): void;
  read(m: Manga, chapters: Chapter[], index: number, page?: number): void;
  back(): void;
}

const tabs: { id: Tab; labelKey: I18nKey; icon: string }[] = [
  { id: 'browse', labelKey: 'nav_browse', icon: 'home' },
  { id: 'hentai', labelKey: 'nav_hentai', icon: 'lock' },
  { id: 'library', labelKey: 'nav_library', icon: 'library' },
  { id: 'offline', labelKey: 'nav_offline', icon: 'download' },
  { id: 'updates', labelKey: 'nav_updates', icon: 'book' },
  { id: 'bookmarks', labelKey: 'nav_bookmarks', icon: 'bookmark' },
  { id: 'history', labelKey: 'nav_history', icon: 'history' },
  { id: 'stats', labelKey: 'nav_stats', icon: 'stats' },
  { id: 'profiles', labelKey: 'nav_profiles', icon: 'person' },
  { id: 'settings', labelKey: 'nav_settings', icon: 'settings' },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('browse');
  const [openedHentai, setOpenedHentai] = useState(false);
  const [stack, setStack] = useState<View[]>([{ t: 'tab' }]);
  const { profile, stats, settings, uiLang, updateSettings, t } = useStore();
  const mainRef = useRef<HTMLElement>(null);
  const scrollPositions = useRef<Record<string, number>>({});
  const view = stack[stack.length - 1];
  const android = isAndroid();
  const [mobileMenu, setMobileMenu] = useState(false);
  useEffect(() => {
    if (!android) return;
    window.mangaBack = () => {
      if (mobileMenu) { setMobileMenu(false); return true; }
      if (stack.length > 1) { setStack((current) => current.slice(0, -1)); return true; }
      if (tab !== 'browse') { setTab('browse'); return true; }
      return false;
    };
    return () => { delete window.mangaBack; };
  }, [android, mobileMenu, stack.length, tab]);
  const shellView = view.t === 'reader' ? stack[stack.length - 2] : view;
  const todayKey = new Date().toISOString().slice(0, 10);
  const today = stats.days[todayKey];
  useEffect(initAllhenAuth, []);

  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const sens = settings.scrollSensitivity ?? 1.0;
    if (Math.abs(sens - 1.0) < 0.05) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      // Do not hijack scroll inside nested scrollable elements (like description)
      const target = e.target as HTMLElement | null;
      if (target && target !== el && target.closest('.desc, .suggest-dropdown')) return;
      e.preventDefault();
      el.scrollTop += e.deltaY * sens;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [settings.scrollSensitivity, view.t]);

  // Restore the catalog/list scroll position after returning from a title.
  useEffect(() => {
    if (view.t !== 'tab') return;
    const el = mainRef.current;
    if (!el) return;
    const restore = () => {
      el.scrollTop = scrollPositions.current[tab] || 0;
    };
    restore();
    const raf = requestAnimationFrame(restore);
    const t1 = window.setTimeout(restore, 60);
    const t2 = window.setTimeout(restore, 260);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [tab, view.t]);

  const fmtTime = (sec: number) => {
    const m = Math.round(sec / 60);
    return m >= 60 ? `${Math.floor(m / 60)} ${t('time_h')} ${m % 60} ${t('time_m')}` : `${m} ${t('time_m')}`;
  };

  const push = (v: View) => {
    if (view.t === 'tab' && mainRef.current) scrollPositions.current[tab] = mainRef.current.scrollTop;
    setStack((s) => [...s, v]);
  };
  const nav: Nav = {
    open: (manga) => push({ t: 'detail', manga }),
    read: (manga, chapters, index, page) => {
      if (chapters[index]) push({ t: 'reader', manga, chapters, index, page });
    },
    back: () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)),
  };

  const reader = view.t === 'reader' && (
      <ErrorBoundary onReset={nav.back}>
        <Reader
          key={JSON.stringify([view.manga.sourceId, view.manga.id, view.chapters[view.index].id, view.index])}
          manga={view.manga}
          chapters={view.chapters}
          index={view.index}
          startPage={view.page}
          initialPages={view.pages}
          nav={nav}
          onSource={({ manga, chapters, index, pages }) => setStack((s) => {
            if (s[s.length - 1] !== view || !chapters[index]) return s;
            return [...s.slice(0, -1), { t: 'reader', manga, chapters, index, pages }];
          })}
          onChapter={(i) => setStack((s) => {
            const current = s[s.length - 1];
            if (current !== view || !current.chapters[i]) return s;
            return [...s.slice(0, -1), { ...current, index: i, page: undefined, pages: undefined }];
          })}
        />
      </ErrorBoundary>
  );

  const profileInitial = (profile.name || 'U').trim().charAt(0).toUpperCase();

  return (
    <>
    {reader}
    <div className={android ? 'shell android-shell' : 'shell'} style={reader ? { display: 'none' } : undefined}>
      <aside className="sidebar">
        <div className="logo">
          <svg width="32" height="32" viewBox="0 0 256 256" style={{ flexShrink: 0 }} aria-hidden>
            <defs>
              <linearGradient id="mMain" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#c382ff" />
                <stop offset="100%" stopColor="#7337f5" />
              </linearGradient>
              <linearGradient id="mDark" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#8246eb" />
                <stop offset="100%" stopColor="#501eb9" />
              </linearGradient>
              <linearGradient id="mAcc" x1="0" y1="0" x2="1" y2="0.5">
                <stop offset="0%" stopColor="#e1afff" />
                <stop offset="100%" stopColor="#9b55ff" />
              </linearGradient>
            </defs>
            <polygon points="26,226 74,30 112,30 134,118 106,142 88,76 64,226" fill="url(#mMain)" />
            <polygon points="178,164 214,146 230,226 190,226" fill="url(#mDark)" />
            <polygon points="152,30 190,30 210,112 240,128 96,196 124,138 174,114" fill="url(#mAcc)" />
          </svg>
          <span className="logotext">MangaReader</span>
        </div>

        <nav>
          {tabs.map((x) => (
            <button
              key={x.id}
              className={'navbtn' + (tab === x.id && view.t === 'tab' ? ' active' : '')}
              title={t(x.labelKey)}
              aria-current={tab === x.id && view.t === 'tab' ? 'page' : undefined}
              onClick={() => {
                if (view.t === 'tab' && mainRef.current) scrollPositions.current[tab] = mainRef.current.scrollTop;
                setTab(x.id);
                if (x.id === 'hentai') setOpenedHentai(true);
                setStack([{ t: 'tab' }]);
              }}
            >
              <span className="navicon">
                <Icon name={x.icon} />
              </span>
              <span className="navlabel">{t(x.labelKey)}</span>
            </button>
          ))}
        </nav>

        <div className="spacer" />

        {/* Быстрый переключатель языка интерфейса и названий RU / EN */}
        <div className="lang-switch">
          <button
            className={'lang-btn' + (uiLang === 'ru' ? ' active' : '')}
            onClick={() => updateSettings({ uiLang: 'ru' })}
          >
            RU
          </button>
          <button
            className={'lang-btn' + (uiLang === 'en' ? ' active' : '')}
            onClick={() => updateSettings({ uiLang: 'en' })}
          >
            EN
          </button>
        </div>

        <div className="widget">
          <div className="wlabel">{t('widget_today')}</div>
          <div className="wrow">
            <span className="wicon-label">
              <Icon name="clock" size={14} /> {t('widget_time')}
            </span>
            <b>{fmtTime(today?.sec || 0)}</b>
          </div>
          <div className="wrow">
            <span className="wicon-label">
              <Icon name="file" size={14} /> {t('widget_pages')}
            </span>
            <b>{today?.pages || 0}</b>
          </div>
        </div>

        <div className="widget">
          <div className="wlabel">{t('widget_total')}</div>
          <div className="wrow">
            <span className="wicon-label">
              <Icon name="book" size={14} /> {t('widget_chapters')}
            </span>
            <b>{stats.chapters}</b>
          </div>
          <div className="wrow">
            <span className="wicon-label">
              <Icon name="clock" size={14} /> {t('widget_time')}
            </span>
            <b>{fmtTime(stats.seconds)}</b>
          </div>
        </div>

        <button
          className="profilechip"
          onClick={() => {
            setTab('profiles');
            setStack([{ t: 'tab' }]);
          }}
        >
          <span className="avatar">
            {profile.avatar ? <img src={profile.avatar} alt={profile.name} /> : profileInitial}
          </span>
          <span className="profilename">{profile.name}</span>
        </button>
      </aside>

      {android && <nav className="android-nav" aria-label="MangaReader">
        {tabs.filter(({ id }) => ['browse', 'library', 'updates', 'offline'].includes(id)).map((item) =>
          <button key={item.id} aria-current={tab === item.id && view.t === 'tab' ? 'page' : undefined}
            onClick={() => { setTab(item.id); setStack([{ t: 'tab' }]); setMobileMenu(false); }}>
            <Icon name={item.icon} size={20} />{t(item.labelKey)}
          </button>)}
        <button aria-expanded={mobileMenu} onClick={() => setMobileMenu(!mobileMenu)}>
          <Icon name="settings" size={20} />{uiLang === 'ru' ? 'Ещё' : 'More'}
        </button>
        {mobileMenu && <div className="android-more panel">
          {tabs.filter(({ id }) => !['browse', 'library', 'updates', 'offline'].includes(id)).map((item) =>
            <button key={item.id} onClick={() => {
              setTab(item.id);
              if (item.id === 'hentai') setOpenedHentai(true);
              setStack([{ t: 'tab' }]);
              setMobileMenu(false);
            }}><Icon name={item.icon} size={20} />{t(item.labelKey)}</button>)}
          <button onClick={() => updateSettings({ uiLang: uiLang === 'ru' ? 'en' : 'ru' })}>
            {uiLang === 'ru' ? 'English' : 'Русский'}
          </button>
        </div>}
      </nav>}

      <main ref={mainRef} className="content">
        <ErrorBoundary onReset={nav.back}>
          <AppUpdate showSettings={tab === 'settings' && view.t === 'tab'} />
          {/* Keep tab content mounted while a title is open so catalogue
              state and scroll offsets survive "back". */}
          {shellView.t === 'detail' && (
            <ErrorBoundary key={JSON.stringify([shellView.manga.sourceId, shellView.manga.id])} onReset={nav.back}>
              <Detail manga={shellView.manga} nav={nav} />
            </ErrorBoundary>
          )}
          <div style={{ display: view.t === 'tab' ? 'block' : 'none' }}>
            <div style={{ display: tab === 'browse' ? 'block' : 'none' }}>
              <Browse nav={nav} active={tab === 'browse' && view.t === 'tab'} />
            </div>
            {openedHentai && (
              <div style={{ display: tab === 'hentai' ? 'block' : 'none' }}>
                <Browse nav={nav} explicit active={tab === 'hentai' && view.t === 'tab'} />
              </div>
            )}
            <div style={{ display: tab === 'library' ? 'block' : 'none' }}>
              <Library nav={nav} />
            </div>
            {tab === 'offline' && <Offline nav={nav} />}
            {tab === 'updates' && <Updates key={profile.id} nav={nav} />}
            <div style={{ display: tab === 'bookmarks' ? 'block' : 'none' }}>
              <Bookmarks nav={nav} active={tab === 'bookmarks' && view.t === 'tab'} />
            </div>
            <div style={{ display: tab === 'history' ? 'block' : 'none' }}>
              <History nav={nav} />
            </div>
            <div style={{ display: tab === 'stats' ? 'block' : 'none' }}>
              <Stats />
            </div>
            <div style={{ display: tab === 'profiles' ? 'block' : 'none' }}>
              <Profiles />
            </div>
            <div style={{ display: tab === 'settings' ? 'block' : 'none' }}>
              <Settings />
            </div>
          </div>
        </ErrorBoundary>
      </main>
    </div>
    </>
  );
}
