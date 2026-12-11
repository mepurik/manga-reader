import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'vite';

const [bundle] = await build({ configFile: false, logLevel: 'silent', build: {
  write: false, lib: { entry: 'src/lib/readingBackup.ts', formats: ['es'] },
} });
const { readBackup, writeBackup } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.output[0].code).toString('base64')
);

test('reading backups preserve chapter IDs and exclude device-local downloads', () => {
  const data = { library: [{ id: 'one', sourceId: 'mangalib', title: 'One', cover: '' }],
    history: [], bookmarks: [], readChapters: { 'mangalib:one': { 'vol1/ch2': 123 } } };
  assert.deepEqual(readBackup(writeBackup({ ...data, downloadedChapters: { one: 'local path' } })), data);
  assert.throws(() => readBackup('{"format":"MangaReader","version":2,"data":{}}'));
  assert.throws(() => readBackup(writeBackup({ ...data, readChapters: JSON.parse('{"__proto__":{"chapter":1}}') })));
});
