import { useCallback, useEffect, useRef, useState } from 'react';
import { useDownloadQueue } from '../lib/downloadQueue';
import { useStore } from '../lib/store';

interface UpdateStatus {
  current?: string;
  update?: { version: string } | null;
  error?: string;
}

async function request<T>(action: 'check' | 'install', payload: object): Promise<T> {
  const response = await fetch(`http://mhttp.localhost/app-update/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export default function AppUpdate({ showSettings }: { showSettings: boolean }) {
  const { uiLang } = useStore();
  const { jobs } = useDownloadQueue();
  const ru = uiLang === 'ru';
  const [status, setStatus] = useState<UpdateStatus>();
  const [busy, setBusy] = useState<'check' | 'install'>();
  const [installError, setInstallError] = useState('');
  const [dismissed, setDismissed] = useState<string>();
  const operation = useRef(false);
  const check = useCallback(async () => {
    if (operation.current) return;
    operation.current = true;
    setBusy('check');
    setInstallError('');
    try {
      setStatus(await request<UpdateStatus>('check', {}));
    } catch (error) {
      setStatus({ error: String(error) });
    } finally {
      operation.current = false;
      setBusy(undefined);
    }
  }, []);

  useEffect(() => {
    if (!window.__RUST_BACKEND__) return;
    const startup = window.setTimeout(() => void check(), 3000);
    const interval = window.setInterval(() => void check(), 6 * 60 * 60 * 1000);
    return () => {
      window.clearTimeout(startup);
      window.clearInterval(interval);
    };
  }, [check]);

  if (!window.__RUST_BACKEND__) return null;
  const version = status?.update?.version;
  if (!showSettings && (!version || version === dismissed)) return null;
  const downloading = jobs.some((job) => job.status !== 'failed');
  const install = async () => {
    if (!version || operation.current || downloading) return;
    operation.current = true;
    setBusy('install');
    setInstallError('');
    try {
      const result = await request<{ ok?: boolean; error?: string }>('install', { version });
      if (result.ok) return;
      throw new Error(result.error || 'Update failed');
    } catch (error) {
      setInstallError(String(error));
      operation.current = false;
      setBusy(undefined);
    }
  };
  return <section className="panel" style={{ marginBottom: 16 }}>
    <div className="row" style={{ flexWrap: 'wrap' }}>
      <strong className="grow">{version ? (ru ? `Доступна версия ${version}` : `Version ${version} available`) :
        (ru ? 'Обновление приложения' : 'Application update')}</strong>
      {version && <button className="btn primary" disabled={Boolean(busy) || downloading} onClick={() => void install()}>
        {busy === 'install' ? (ru ? 'Загрузка обновления…' : 'Downloading update…') :
          (ru ? 'Обновить и перезапустить' : 'Update and restart')}
      </button>}
      {showSettings
        ? <button className="btn" disabled={Boolean(busy)} onClick={() => void check()}>
          {busy === 'check' ? (ru ? 'Проверка…' : 'Checking…') : (ru ? 'Проверить обновления' : 'Check for updates')}
        </button>
        : <button className="btn" disabled={busy === 'install'} onClick={() => setDismissed(version)}>
          {ru ? 'Позже' : 'Later'}
        </button>}
    </div>
    <div role="status">
      {showSettings && status?.current && <p className="muted">{ru ? 'Установленная версия' : 'Installed version'} {status.current}</p>}
      {showSettings && status && !status.error && !version && <p className="muted">{ru ? 'Установлена последняя версия.' : 'You are up to date.'}</p>}
      {version && downloading && <p className="muted">{ru ? 'Дождитесь завершения загрузок глав.' : 'Wait for chapter downloads to finish.'}</p>}
      {(installError || status?.error) && <p className="err">{ru ? 'Не удалось обновить приложение.' : 'Could not update the application.'} {installError || status?.error}</p>}
    </div>
  </section>;
}
