import { useEffect, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import { catalogSources } from '../sources';
import type { Manga } from '../sources/types';
import Icon from '../components/Icon';

function resizeImageToDataUrl(file: File, maxSize = 160): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = maxSize;
        canvas.height = maxSize;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas context unavailable'));
        // Center-crop square
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, maxSize, maxSize);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      };
      img.onerror = reject;
      img.src = String(reader.result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function Profiles() {
  const { profiles, profile, switchProfile, addProfile, updateProfileAvatar, deleteProfile, importLibrary, uiLang, t } = useStore();
  const [name, setName] = useState('');
  const [newAvatar, setNewAvatar] = useState<string | undefined>(undefined);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editFileRef = useRef<HTMLInputElement>(null);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [accountSource, setAccountSource] = useState('mangalib');
  const [candidates, setCandidates] = useState<Manga[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [accountMessage, setAccountMessage] = useState('');

  useEffect(() => {
    const onResult = (event: Event) => {
      try {
        const raw = (event as CustomEvent).detail;
        const result = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (result.sourceId !== accountSource || !Array.isArray(result.items)) return;
        const items = result.items.filter((m: any) =>
          m?.sourceId === accountSource && typeof m.id === 'string' &&
          typeof m.title === 'string' && typeof m.cover === 'string',
        ) as Manga[];
        setCandidates(items);
        setChosen(new Set(items.map((m) => m.id)));
        setAccountMessage(items.length
          ? (uiLang === 'ru' ? `Найдено на открытой странице: ${items.length}` : `Found on the open page: ${items.length}`)
          : (uiLang === 'ru' ? 'На открытой странице тайтлы не найдены. Перейдите в библиотеку аккаунта и повторите.' : 'No titles found. Open your account library and try again.'));
      } catch {
        setAccountMessage(uiLang === 'ru' ? 'Не удалось прочитать страницу аккаунта.' : 'Could not read the account page.');
      }
    };
    window.addEventListener('account-page-result', onResult);
    return () => window.removeEventListener('account-page-result', onResult);
  }, [accountSource, uiLang]);

  const accountAction = (action: string) => {
    if (!window.ipc) {
      setAccountMessage(uiLang === 'ru' ? 'Импорт доступен в Windows-приложении.' : 'Import is available in the Windows app.');
      return;
    }
    window.ipc.postMessage(JSON.stringify({ action, sourceId: accountSource }));
  };

  const onPickNewFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const dataUrl = await resizeImageToDataUrl(f);
      setNewAvatar(dataUrl);
    } catch {}
  };

  const onPickExistingFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f || !editingProfileId) return;
    try {
      const dataUrl = await resizeImageToDataUrl(f);
      updateProfileAvatar(editingProfileId, dataUrl);
    } catch {}
    setEditingProfileId(null);
  };

  const handleCreate = () => {
    if (!name.trim()) return;
    addProfile(name, newAvatar);
    setName('');
    setNewAvatar(undefined);
  };

  return (
    <div>
      <h2 className="h">{t('prof_title')}</h2>
      <p className="muted" style={{ marginTop: -6, marginBottom: 14 }}>
        {t('prof_desc')}
      </p>

      {/* Скрытые input type="file" */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={onPickNewFile}
      />
      <input
        ref={editFileRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={onPickExistingFile}
      />

      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div
            className="avatar-upload-preview"
            onClick={() => fileInputRef.current?.click()}
            title={t('prof_upload_avatar')}
          >
            {newAvatar ? (
              <img src={newAvatar} alt="" />
            ) : (
              <Icon name="upload" size={20} />
            )}
          </div>

          <button className="btn" onClick={() => fileInputRef.current?.click()}>
            <Icon name="upload" size={16} /> {t('prof_upload_avatar')}
          </button>

          <input
            className="input grow"
            placeholder={t('prof_name_placeholder')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
          />

          <button className="btn primary" onClick={handleCreate}>
            <Icon name="plus" size={18} /> {t('prof_create')}
          </button>
        </div>
      </div>

      <div className="list">
        {profiles.map((p) => {
          const active = p.id === profile.id;
          const initial = (p.name || 'U').trim().charAt(0).toUpperCase();
          return (
            <div key={p.id} className="panel row" style={active ? { borderColor: 'var(--accent)' } : undefined}>
              <div
                className="avatar big"
                onClick={() => {
                  setEditingProfileId(p.id);
                  editFileRef.current?.click();
                }}
                title={t('prof_change_avatar')}
                style={{ cursor: 'pointer' }}
              >
                {p.avatar ? <img src={p.avatar} alt={p.name} /> : <span>{initial}</span>}
              </div>
              <div className="grow">
                <b>{p.name}</b>
                {active && <div className="muted">{t('prof_active')}</div>}
              </div>
              <button
                className="btn small-btn"
                onClick={() => {
                  setEditingProfileId(p.id);
                  editFileRef.current?.click();
                }}
              >
                <Icon name="upload" size={14} /> {t('prof_change_avatar')}
              </button>
              {!active && (
                <button className="btn" onClick={() => switchProfile(p.id)}>
                  {t('prof_select')}
                </button>
              )}
              {profiles.length > 1 && (
                <button className="iconbtn" onClick={() => deleteProfile(p.id)}>
                  <Icon name="trash" size={18} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="panel" style={{ marginTop: 20 }}>
        <h3>{uiLang === 'ru' ? 'Перенос библиотеки с сайтов' : 'Import a site library'}</h3>
        <p className="muted">
          {uiLang === 'ru'
            ? 'Откройте сайт, войдите в аккаунт и перейдите на страницу своей библиотеки. Затем считайте открытые тайтлы и проверьте список перед импортом.'
            : 'Open a site, sign in, and go to your library page. Read the visible titles and review them before importing.'}
        </p>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <select className="select" value={accountSource} onChange={(e) => {
            setAccountSource(e.target.value);
            setCandidates([]);
            setAccountMessage('');
          }}>
            {catalogSources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <button className="btn" onClick={() => accountAction('open-account')}>
            {uiLang === 'ru' ? 'Открыть сайт и войти' : 'Open site and sign in'}
          </button>
          <button className="btn" onClick={() => accountAction('read-account-page')}>
            {uiLang === 'ru' ? 'Считать открытую страницу' : 'Read the open page'}
          </button>
        </div>
        {accountMessage && <p className="muted">{accountMessage}</p>}
        {candidates.length > 0 && <>
          <div style={{ maxHeight: 300, overflowY: 'auto', marginTop: 12 }}>
            {candidates.map((m) => <label key={m.id} className="row" style={{ gap: 8, padding: 5 }}>
              <input type="checkbox" checked={chosen.has(m.id)} onChange={() => setChosen((old) => {
                const next = new Set(old);
                if (next.has(m.id)) next.delete(m.id); else next.add(m.id);
                return next;
              })} />
              <span>{m.title}</span>
              <span className="muted">{m.sourceId}:{m.id}</span>
            </label>)}
          </div>
          <button className="btn primary" onClick={() => {
            const selected = candidates.filter((m) => chosen.has(m.id));
            importLibrary(selected);
            setAccountMessage(uiLang === 'ru' ? `Добавлено в библиотеку: ${selected.length}` : `Added to library: ${selected.length}`);
            setCandidates([]);
          }}>
            {uiLang === 'ru' ? `Импортировать выбранные (${chosen.size})` : `Import selected (${chosen.size})`}
          </button>
        </>}
      </div>
    </div>
  );
}
