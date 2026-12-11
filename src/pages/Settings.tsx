import { useEffect, useState } from 'react';
import {
  UPSCALE_OPTIONS,
  useStore,
  type ReadMode,
  type UpscaleMode,
} from '../lib/store';
import type { ContentFilter, Lang, UILang } from '../sources/types';
import { catalogSources } from '../sources';
import {
  hasAllhenSession,
  openAllhenAccount,
  readAllhenCookies,
  subscribeAllhenAuth,
} from '../lib/allhenAuth';
import { clearImageCache, configureCache, getCacheStats } from '../lib/http';
import Icon from '../components/Icon';
import { isAndroid } from '../lib/android';

export default function Settings() {
  const { settings, uiLang, updateSettings, t } = useStore();
  const scrollSens = settings.scrollSensitivity ?? 1.0;
  const [allhenLoggedIn, setAllhenLoggedIn] = useState(hasAllhenSession());
  const [allhenError, setAllhenError] = useState('');
  const [cacheStats, setCacheStats] = useState({ bytes: 0, files: 0 });
  const [cacheMsg, setCacheMsg] = useState('');

  useEffect(() => {
    let active = true;
    void configureCache(settings.cacheLimitMb, settings.cacheTtlDays)
      .then(getCacheStats)
      .then((stats) => { if (active) setCacheStats(stats); });
    return () => { active = false; };
  }, [settings.cacheLimitMb, settings.cacheTtlDays]);

  useEffect(() => {
    return subscribeAllhenAuth(setAllhenLoggedIn);
  }, []);

  return (
    <div style={{ maxWidth: 880 }}>
      <h2 className="h">{t('set_title')}</h2>

      <div className="panel settings-card">
        {/* Язык интерфейса и названий */}
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">{t('set_ui_lang')}</div>
            <div className="setting-sub">{t('set_ui_lang_desc')}</div>
          </div>
          <div className="seg-group">
            {(['ru', 'en'] as UILang[]).map((l) => (
              <button
                key={l}
                className={'seg-btn' + ((settings.uiLang || 'ru') === l ? ' active' : '')}
                onClick={() => updateSettings({ uiLang: l })}
              >
                {l === 'ru' ? 'Русский (RU)' : 'English (EN)'}
              </button>
            ))}
          </div>
        </div>

        {/* Язык перевода глав */}
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">{t('set_content_lang')}</div>
          </div>
          <div className="seg-group">
            {(['all', 'ru', 'en'] as Lang[]).map((l) => (
              <button
                key={l}
                className={'seg-btn' + (settings.lang === l ? ' active' : '')}
                onClick={() => updateSettings({ lang: l })}
              >
                {l === 'all' ? t('lang_all') : l === 'ru' ? t('lang_ru') : t('lang_en')}
              </button>
            ))}
          </div>
        </div>

        {/* Автоперевод — заглушка */}
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">{t('set_auto_translate_soon')}</div>
          </div>
          <div className="seg-group">
            <button className="seg-btn" disabled>
              {t('set_auto_translate_soon')}
            </button>
          </div>
        </div>

        {/* Чувствительность прокрутки колесика мыши */}
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">{t('set_scroll_sens')}</div>
            <div className="setting-sub">{t('set_scroll_sens_desc')}</div>
          </div>
          <div className="scroll-sens-control">
            <input
              type="range"
              className="range-slider"
              min={0.2}
              max={3.0}
              step={0.1}
              value={scrollSens}
              onChange={(e) => updateSettings({ scrollSensitivity: Number(e.target.value) })}
            />
            <span className="sens-badge">{scrollSens.toFixed(1)}x</span>
            <div className="seg-group">
              {[0.5, 1.0, 1.5, 2.0].map((v) => (
                <button
                  key={v}
                  className={'seg-btn' + (Math.abs(scrollSens - v) < 0.05 ? ' active' : '')}
                  onClick={() => updateSettings({ scrollSensitivity: v })}
                >
                  {v.toFixed(1)}x
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Возрастной рейтинг 18+ */}
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">{t('set_adult')}</div>
          </div>
          <div className="seg-group">
            {(['hide', 'allow', 'only'] as ContentFilter[]).map((v) => (
              <button
                key={v}
                className={'seg-btn' + ((settings.adult || 'allow') === v ? ' active' : '')}
                onClick={() => updateSettings({ adult: v })}
              >
                {v === 'hide' ? t('adult_hide') : v === 'allow' ? t('adult_allow') : t('adult_only')}
              </button>
            ))}
          </div>
        </div>

        {/* Только азиатская манга */}
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">{t('set_comics')}</div>
            <div className="setting-sub">{t('set_comics_desc')}</div>
          </div>
          <div className="seg-group">
            <button
              className={'seg-btn' + (settings.hideComics !== false ? ' active' : '')}
              onClick={() => updateSettings({ hideComics: true, comicsSourcesEnabled: [] })}
            >
              {t('yes')}
            </button>
            <button
              className={'seg-btn' + (settings.hideComics === false ? ' active' : '')}
              onClick={() =>
                updateSettings({
                  hideComics: false,
                  comicsSourcesEnabled: catalogSources.filter((s) => s.isComicsSource).map((s) => s.id),
                })
              }
            >
              {t('no')}
            </button>
          </div>
        </div>

        {/* Источники каталога */}
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">{t('set_sources')}</div>
            <div className="setting-sub">{t('set_sources_desc')}</div>
          </div>
          <div className="seg-group">
            <button
              className="seg-btn"
              onClick={() =>
                updateSettings({
                  selectedSources: catalogSources.map((s) => s.id),
                  comicsSourcesEnabled: catalogSources.filter((s) => s.isComicsSource).map((s) => s.id),
                })
              }
            >
              {t('select_all')}
            </button>
            <button
              className="seg-btn"
              onClick={() =>
                updateSettings({
                  selectedSources: catalogSources.map((s) => s.id),
                  comicsSourcesEnabled: catalogSources.filter((s) => s.isComicsSource).map((s) => s.id),
                })
              }
            >
              {t('btn_reset')}
            </button>
          </div>
          <div className="chips" style={{ width: '100%', marginTop: 8, marginBottom: 0 }}>
            {catalogSources.map((s) => {
              const selected = settings.selectedSources ?? catalogSources.map((x) => x.id);
              const on = selected.includes(s.id);
              return (
                <button
                  key={s.id}
                  className={'chip' + (on ? ' on' : '')}
                  onClick={() => {
                    const next = on
                      ? selected.length > 1
                        ? selected.filter((x) => x !== s.id)
                        : selected
                      : [...selected, s.id];
                    const enabledComics = new Set(settings.comicsSourcesEnabled || []);
                    if (s.isComicsSource) {
                      if (on && next.includes(s.id)) enabledComics.delete(s.id);
                      else if (!on) enabledComics.add(s.id);
                    }
                    updateSettings({ selectedSources: next, comicsSourcesEnabled: [...enabledComics] });
                  }}
                >
                  {on && <Icon name="check" size={13} />}
                  <span>{s.name}</span>
                  {s.isHentaiSource ? (
                    <span className="muted" style={{ fontSize: 11 }}>({t('source_tag_hentai')})</span>
                  ) : s.isAdultSource ? (
                    <span className="muted" style={{ fontSize: 11 }}>({t('source_tag_adult')})</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {/* Аккаунт AllHentai (сессия только в памяти) */}
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">{t('set_allhen')}</div>
            <div className="setting-sub">{isAndroid()
              ? (uiLang === 'ru' ? 'Войдите на сайте и вернитесь в MangaReader.' : 'Sign in on the website, then return to MangaReader.')
              : t('set_allhen_desc')}</div>
            <div className="setting-sub">
              {isAndroid() && allhenLoggedIn
                ? (uiLang === 'ru' ? 'Данные сессии доступны' : 'Session data available')
                : allhenLoggedIn ? t('allhen_status_on') : t('allhen_status_off')}
            </div>
            {allhenError && <p role="alert">{allhenError}</p>}
          </div>
          <div className="seg-group">
            <button className="seg-btn" onClick={() => {
              setAllhenError('');
              void openAllhenAccount(uiLang === 'ru').catch(() =>
                setAllhenError(uiLang === 'ru' ? 'Не удалось открыть AllHentai.' : 'Could not open AllHentai.'));
            }}>
              {t('allhen_login')}
            </button>
            <button className="seg-btn" onClick={readAllhenCookies}>
              {t('allhen_refresh')}
            </button>
          </div>
        </div>

        {/* Режим чтения */}
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">{t('set_mode')}</div>
          </div>
          <div className="seg-group">
            {(['webtoon', 'single', 'double'] as ReadMode[]).map((m) => (
              <button
                key={m}
                className={'seg-btn' + (settings.mode === m ? ' active' : '')}
                onClick={() => updateSettings({ mode: m })}
              >
                {m === 'webtoon' ? t('mode_webtoon') : m === 'single' ? t('mode_single') : t('mode_double')}
              </button>
            ))}
          </div>
        </div>

        {/* Растягивать по ширине */}
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">{t('set_FitWidth')}</div>
          </div>
          <div className="seg-group">
            <button
              className={'seg-btn' + (settings.fitWidth ? ' active' : '')}
              onClick={() => updateSettings({ fitWidth: true })}
            >
              {t('yes')}
            </button>
            <button
              className={'seg-btn' + (!settings.fitWidth ? ' active' : '')}
              onClick={() => updateSettings({ fitWidth: false })}
            >
              {t('no')}
            </button>
          </div>
        </div>

        {/* Макс. ширина страницы */}
        <div className="setting-row" style={{ borderBottom: 0 }}>
          <div className="setting-info">
            <div className="setting-title">{t('set_MaxWidth')}</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              className="input number-input"
              type="number"
              min={500}
              max={1800}
              step={40}
              value={settings.maxWidth}
              onChange={(e) => updateSettings({ maxWidth: Number(e.target.value) || 920 })}
            />
            <div className="seg-group">
              {[760, 920, 1120, 1400].map((w) => (
                <button
                  key={w}
                  className={'seg-btn' + (settings.maxWidth === w ? ' active' : '')}
                  onClick={() => updateSettings({ maxWidth: w })}
                >
                  {w}px
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <h3>{t('set_upscale_title')}</h3>
      <p className="muted" style={{ marginTop: -4, marginBottom: 12 }}>
        {t('set_upscale_desc')}
      </p>
      <div className="list">
        {UPSCALE_OPTIONS.map((o) => {
          const active = (settings.upscale || 'rust_manga_hq') === o.id;
          return (
            <div
              key={o.id}
              className={'panel row upscale-card' + (active ? ' active' : '')}
              onClick={() => updateSettings({ upscale: o.id as UpscaleMode })}
            >
              <div className="grow">
                <b>{t(o.labelKey)}</b>
                <div className="muted" style={{ marginTop: 3 }}>
                  {t(o.descKey)}
                </div>
              </div>
              <span className={'radio-dot' + (active ? ' on' : '')} />
            </div>
          );
        })}
      </div>

      <h3 style={{ marginTop: 24 }}>{t('set_cache')}</h3>
      <p className="muted" style={{ marginTop: -4, marginBottom: 12 }}>
        {t('set_cache_desc')}
      </p>
      <div className="panel settings-card">
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">{t('cache_limit')}</div>
          </div>
          <input
            className="input number-input"
            type="number"
            min={500}
            max={10000}
            step={256}
            value={settings.cacheLimitMb}
            onChange={(e) => {
              const n = Math.max(500, Math.min(10000, Number(e.target.value) || 2048));
              updateSettings({ cacheLimitMb: Math.round(n) });
            }}
          />
        </div>
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-title">{t('cache_ttl')}</div>
          </div>
          <input
            className="input number-input"
            type="number"
            min={0}
            max={365}
            step={1}
            value={settings.cacheTtlDays}
            onChange={(e) => {
              const n = Math.max(0, Math.min(365, Number(e.target.value) || 0));
              updateSettings({ cacheTtlDays: Math.round(n) });
            }}
          />
        </div>
        <div className="setting-row" style={{ borderBottom: 0 }}>
          <div className="setting-info">
            <div className="setting-title">{t('cache_size')}</div>
            <div className="setting-sub">
              {(cacheStats.bytes / 1024 / 1024).toFixed(1)} MB · {cacheStats.files} files
              {cacheMsg ? ` · ${cacheMsg}` : ''}
            </div>
          </div>
          <button
            className="btn"
            onClick={async () => {
              setCacheStats(await clearImageCache());
              setCacheMsg(t('cache_cleared'));
            }}
          >
            {t('cache_clear')}
          </button>
        </div>
      </div>
    </div>
  );
}
