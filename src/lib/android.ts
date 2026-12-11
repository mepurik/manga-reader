declare global {
  interface Window {
    MangaAndroid?: { request(id: number, action: string, payload: string): void };
    mangaAndroidResult?: (id: number, payload: string) => void;
    mangaBack?: () => boolean;
    mangaAllhenSession?: (available: boolean) => void;
  }
}

export const isAndroid = () => typeof window !== 'undefined' && Boolean(window.MangaAndroid);
const pending = new Map<number, (payload: string) => void>();
let sequence = 0;

export function androidRequest<T>(action: string, params: object): Promise<T> {
  const bridge = window.MangaAndroid;
  if (!bridge) return Promise.reject(new Error('Android bridge unavailable'));
  window.mangaAndroidResult = (id, payload) => pending.get(id)?.(payload);
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const finish = () => { clearTimeout(timer); pending.delete(id); };
    const timer = setTimeout(() => { finish(); reject(new Error('Android request timed out')); }, action === 'download' ? 45 * 60_000 : 60_000);
    pending.set(id, (data) => {
      finish();
      try {
        const result = JSON.parse(data);
        if (result.error) reject(new Error(result.error));
        else resolve(result);
      } catch (error) { reject(error); }
    });
    try { bridge.request(id, action, JSON.stringify(params)); }
    catch (error) { finish(); reject(error); }
  });
}
