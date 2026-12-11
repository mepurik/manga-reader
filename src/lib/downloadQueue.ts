import { useSyncExternalStore } from 'react';

interface Job {
  key: string;
  profileId: string;
  label: string;
  status: 'waiting' | 'running' | 'failed';
  error?: string;
  run(): Promise<void>;
}

let jobs: Job[] = [];
let paused = false;
let running = false;
let snapshot = { jobs, paused };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const publish = () => {
  snapshot = { jobs, paused };
  listeners.forEach((listener) => listener());
};

async function drain() {
  if (running || paused) return;
  const job = jobs.find((entry) => entry.status === 'waiting');
  if (!job) return;
  running = true;
  jobs = jobs.map((entry) => entry === job ? { ...job, status: 'running' } : entry);
  publish();
  try {
    await job.run();
    jobs = jobs.filter((entry) => entry.key !== job.key);
  } catch (error) {
    jobs = jobs.map((entry) => entry.key === job.key ? { ...job, status: 'failed', error: String(error) } : entry);
  } finally {
    running = false;
    publish();
    void drain();
  }
}

export function enqueueDownloads(entries: Omit<Job, 'status'>[]) {
  const keys = new Set(jobs.map((job) => job.key));
  const additions: Job[] = [];
  for (const entry of entries) {
    if (keys.has(entry.key)) continue;
    keys.add(entry.key);
    additions.push({ ...entry, status: 'waiting' });
  }
  jobs = [...jobs, ...additions];
  publish();
  void drain();
}

export function setDownloadsPaused(value: boolean) {
  paused = value;
  publish();
  void drain();
}

export function retryDownload(key: string) {
  jobs = jobs.map((job) => job.key === key && job.status === 'failed' ? { ...job, status: 'waiting', error: undefined } : job);
  publish();
  void drain();
}

export function removeDownload(key: string) {
  jobs = jobs.filter((job) => job.key !== key || job.status === 'running');
  publish();
}

export const useDownloadQueue = () => useSyncExternalStore(subscribe, () => snapshot);
