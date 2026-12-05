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
    getName: () => 'Example.txt',
    getUrl: () => 'https://drive.google.com/file/d/' + id + '/view',
    getMimeType: () => 'text/plain',
    getDateCreated: () => new Date(now - 60000),
    getLastUpdated: () => new Date(now - age),
  };
}

function harness(files = [], overrides = {}) {
  const state = {
    properties: { FOLDER_ID: 'TEST_FOLDER', WEBHOOK_URL: 'https://example.com/webhook' },
    requests: [], triggers: [], released: 0, locked: true, status: 200,
    logs: [], ...overrides,
  };
  const properties = {
    getProperty: key => state.properties[key] ?? null,
    getProperties: () => ({ ...state.properties }),
    setProperty: (key, value) => {
      if (state.failReceipt) throw new Error('Storage failed');
      state.properties[key] = value;
    },
    deleteProperty: key => { delete state.properties[key]; },
  };
  const lock = {
    tryLock: () => state.locked,
    waitLock: () => { if (!state.locked) throw new Error('Busy'); },
    releaseLock: () => { state.released++; },
  };
  const context = vm.createContext({
    Date: class extends Date { static now() { return now; } },
    console: {
      log: msg => state.logs.push(msg), error: msg => state.logs.push(msg),
    },
    PropertiesService: { getScriptProperties: () => properties },
    LockService: { getScriptLock: () => lock },
    DriveApp: { getFolderById: () => {
      if (state.folderError) throw new Error('Folder unavailable');
      return {
        getName: () => 'Test',
        getFiles: () => {
          let index = 0;
          return { hasNext: () => index < files.length, next: () => files[index++] };
        },
      };
    } },
    UrlFetchApp: { fetch: (url, options) => {
      state.requests.push({ url, ...options });
      if (state.networkError) throw new Error('Private URL: ' + url);
      return { getResponseCode: () => state.status };
    } },
    ScriptApp: {
      getProjectTriggers: () => [...state.triggers],
      deleteTrigger: trigger => { state.triggers = state.triggers.filter(t => t !== trigger); },
      newTrigger: handler => {
        const builder = {
          timeBased: () => builder,
          everyMinutes: minutes => { state.interval = minutes; return builder; },
          create: () => state.triggers.push({ getHandlerFunction: () => handler }),
        };
        return builder;
      },
    },
  });
  vm.runInContext(source, context);
  return { state, run: name => vm.runInContext(name + '()', context) };
}

test('recent files send the documented JSON; old files are skipped', () => {
  const h = harness([file('recent', 1000), file('old', 300001)]);
  h.run('checkForNewFiles');
  assert.equal(h.state.requests.length, 1);
  const request = h.state.requests[0];
  assert.equal(request.contentType, 'application/json');
  assert.equal(request.followRedirects, false);
  assert.deepEqual(JSON.parse(request.payload), {
    eventId: 'recent:' + (now - 1000), fileId: 'recent', fileName: 'Example.txt',
    fileUrl: 'https://drive.google.com/file/d/recent/view', mimeType: 'text/plain',
    createdTime: new Date(now - 60000).toISOString(),
    lastModified: new Date(now - 1000).toISOString(),
  });
  assert.equal(h.state.released, 1);
});

test('persisted receipts deduplicate unchanged versions across fresh runtimes', () => {
  const first = harness([file('a')]);
  first.run('checkForNewFiles');
  const second = harness([file('a')], { properties: first.state.properties });
  second.run('checkForNewFiles');
  assert.equal(second.state.requests.length, 0);
});

test('a later edit of the same file produces another event', () => {
  const files = [file('a', 1000)];
  const h = harness(files);
  h.run('checkForNewFiles');
  files[0] = file('a');
  h.run('checkForNewFiles');
  assert.equal(h.state.requests.length, 2);
});

for (const status of [302, 400, 429, 500]) {
  test('HTTP ' + status + ' does not mark delivery and can retry', () => {
    const h = harness([file('a')], { status });
    assert.throws(() => h.run('checkForNewFiles'), /1 file\(s\) failed/);
    assert.equal(Object.keys(h.state.properties).some(k => k.startsWith('DELIVERED:')), false);
    assert.equal(h.state.released, 1);
    h.state.status = 204;
    h.run('checkForNewFiles');
    h.run('checkForNewFiles');
    assert.equal(h.state.requests.length, 2);
  });
}

test('network errors do not expose URLs in logs or the thrown error', () => {
  const h = harness([file('a')], { networkError: true });
  assert.throws(() => h.run('checkForNewFiles'), /file\(s\) failed/);
  assert.equal(h.state.logs.join(' ').includes('example.com'), false);
});

test('receipt storage failure leaves an accepted request eligible for retry', () => {
  const h = harness([file('a')], { failReceipt: true });
  assert.throws(() => h.run('checkForNewFiles'), /file\(s\) failed/);
  h.state.failReceipt = false;
  h.run('checkForNewFiles');
  assert.equal(h.state.requests.length, 2);
});

test('one broken file does not prevent other deliveries', () => {
  const broken = file('broken');
  broken.getName = () => { throw new Error('Metadata unavailable'); };
  const h = harness([broken, file('good')]);
  assert.throws(() => h.run('checkForNewFiles'), /1 file\(s\) failed/);
  assert.equal(JSON.parse(h.state.requests[0].payload).fileId, 'good');
});

test('expired receipts are pruned without touching configuration or unrelated data', () => {
  const h = harness();
  h.state.properties['DELIVERED:old'] = String(now - 300001);
  h.state.properties.UNRELATED = 'keep';
  h.run('checkForNewFiles');
  assert.equal(h.state.properties['DELIVERED:old'], undefined);
  assert.equal(h.state.properties.UNRELATED, 'keep');
  assert.equal(h.state.properties.FOLDER_ID, 'TEST_FOLDER');
});

test('overlapping runs exit without fetching or releasing an unowned lock', () => {
  const h = harness([file('a')], { locked: false });
  h.run('checkForNewFiles');
  assert.equal(h.state.requests.length, 0);
  assert.equal(h.state.released, 0);
});

test('missing configuration and non-HTTPS endpoints fail before delivery', () => {
  for (const properties of [{}, { FOLDER_ID: 'test', WEBHOOK_URL: 'http://example.com' }]) {
    const h = harness([file('a')], { properties });
    assert.throws(() => h.run('checkForNewFiles'), /Script properties/);
    assert.equal(h.state.requests.length, 0);
    assert.equal(h.state.released, 1);
  }
});

test('folder access failure releases the lock and cannot install a trigger', () => {
  const h = harness([], { folderError: true });
  assert.throws(() => h.run('checkForNewFiles'), /Folder unavailable/);
  assert.throws(() => h.run('startMonitoring'), /Folder unavailable/);
  assert.equal(h.state.released, 2);
  assert.equal(h.state.triggers.length, 0);
});

test('start and main are repeat-safe; stop preserves unrelated triggers and config', () => {
  const h = harness();
  const other = { getHandlerFunction: () => 'otherJob' };
  h.state.triggers.push(other);
  h.run('startMonitoring');
  h.run('startMonitoring');
  h.run('main');
  assert.equal(h.state.triggers.length, 2);
  assert.equal(h.state.interval, 1);
  h.run('stopMonitoring');
  assert.deepEqual(h.state.triggers, [other]);
  assert.equal(h.state.properties.FOLDER_ID, 'TEST_FOLDER');
});

test('example event ID matches its ISO timestamp', () => {
  const payload = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', 'payload.json')));
  assert.equal(payload.eventId, payload.fileId + ':' + Date.parse(payload.lastModified));
});
