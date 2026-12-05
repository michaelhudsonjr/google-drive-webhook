const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
const now = Date.parse('2026-12-05T12:00:00Z');
function file(id, age = 0) {
  return {
    getId: () => id,
    getName: () => 'Example journal entry.txt',
    getUrl: () => 'https://drive.google.com/file/d/' + id + '/view',
    getBlob: () => ({ getContentType: () => 'text/plain' }),
    getDateCreated: () => new Date(now - 60000),
    getLastUpdated: () => new Date(now - age),
  };
}

function harness(files = []) {
  const state = { cache: new Map(), requests: [], logs: [], failFetch: false };
  const context = vm.createContext({
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } },
    console: { log: message => state.logs.push(message) },
    CacheService: { getScriptCache: () => ({
      get: key => state.cache.get(key)?.value ?? null,
      put: (key, value, ttl) => state.cache.set(key, { value, ttl }),
    }) },
    DriveApp: { getFolderById: folderId => {
      state.folderId = folderId;
      let index = 0;
      return { getFiles: () => ({
        hasNext: () => index < files.length,
        next: () => files[index++],
      }) };
    } },
    UrlFetchApp: { fetch: (url, options) => {
      state.requests.push({ url, ...options });
      if (state.failFetch) throw new Error('Fetch failed');
    } },
  });
  vm.runInContext(source, context);
  return { state, run: expression => vm.runInContext(expression, context) };
}

test('recent file sends metadata as a JSON POST to the configured URL', () => {
  const h = harness([file('EXAMPLE_FILE_ID')]);
  h.run('checkForNewFiles()');
  assert.equal(h.state.folderId, 'YOUR_FOLDER_ID');
  assert.equal(h.state.requests.length, 1);
  const request = h.state.requests[0];
  assert.equal(request.url, 'https://example.com/your-webhook');
  assert.equal(request.method, 'post');
  assert.equal(request.contentType, 'application/json');
  const example = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', 'payload.json')));
  assert.deepEqual(JSON.parse(request.payload), {
    ...example, createdTime: new Date(now - 60000).toISOString(),
  });
});

test('five-minute window excludes old files and the exact boundary', () => {
  const h = harness([file('recent', 299999), file('boundary', 300000), file('old', 300001)]);
  h.run('checkForNewFiles()');
  assert.equal(h.state.requests.length, 1);
  assert.equal(JSON.parse(h.state.requests[0].payload).fileId, 'recent');
});

test('missing file is ineligible', () => {
  assert.equal(harness().run('isRecentlyCreated(null)'), false);
});

test('cache uses file ID with a requested one-hour lifetime', () => {
  const h = harness([file('a')]);
  h.run('checkForNewFiles()');
  assert.deepEqual(h.state.cache.get('a'), { value: 'processed', ttl: 3600 });
  h.run('checkForNewFiles()');
  assert.equal(h.state.requests.length, 1);
});

test('an edit of a cached file is skipped; an uncached edited file qualifies', () => {
  const files = [file('a', 1000)];
  const h = harness(files);
  h.run('checkForNewFiles()');
  files[0] = file('a');
  h.run('checkForNewFiles()');
  assert.equal(h.state.requests.length, 1);
  h.state.cache.clear(); // Models early eviction; duplicates are possible.
  h.run('checkForNewFiles()');
  assert.equal(h.state.requests.length, 2);
});

test('failed fetch stops the run without caching the failed file', () => {
  const h = harness([file('a'), file('b')]);
  h.state.failFetch = true;
  assert.throws(() => h.run('checkForNewFiles()'), /Fetch failed/);
  assert.equal(h.state.requests.length, 1);
  assert.equal(h.state.cache.size, 0);
  h.state.failFetch = false;
  h.run('checkForNewFiles()');
  assert.equal(h.state.requests.length, 3);
  assert.equal(h.state.cache.size, 2);
});

test('empty folder reports no new files', () => {
  const h = harness();
  h.run('checkForNewFiles()');
  assert.equal(h.state.requests.length, 0);
  assert.deepEqual(h.state.logs, ['No new files found']);
});
