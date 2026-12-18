'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { check, isNewer, repoFrom } = require('../src/updater.js');

const pkg = { repository: { url: 'https://github.com/tsing/tasks-for-mac.git' } };
const reply = (status, body) => async () => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

test('semver comparison', () => {
  assert.equal(isNewer('v1.1.0', '1.0.0'), true);
  assert.equal(isNewer('1.0.1', '1.0.0'), true);
  assert.equal(isNewer('2.0.0', '1.9.9'), true);
  assert.equal(isNewer('1.0.0', '1.0.0'), false);
  assert.equal(isNewer('0.9.0', '1.0.0'), false);
  assert.equal(isNewer('v1.0.0-beta', '1.0.0'), false);
  assert.equal(isNewer('1.10.0', '1.9.0'), true, 'numeric, not lexical');
});

test('parses owner/repo from several url shapes', () => {
  assert.deepEqual(repoFrom(pkg), { owner: 'tsing', repo: 'tasks-for-mac' });
  assert.deepEqual(repoFrom({ repository: 'git@github.com:a/b.git' }), { owner: 'a', repo: 'b' });
  assert.equal(repoFrom({}), null);
});

test('reports an available update', async () => {
  const r = await check(pkg, '1.0.0', reply(200, {
    tag_name: 'v1.2.0', html_url: 'https://example.com/r', body: 'notes',
  }));
  assert.equal(r.update, true);
  assert.equal(r.version, '1.2.0');
  assert.equal(r.url, 'https://example.com/r');
});

test('stays quiet when already current', async () => {
  const r = await check(pkg, '1.2.0', reply(200, { tag_name: 'v1.2.0' }));
  assert.equal(r.update, false);
  assert.equal(r.reason, 'current');
});

test('ignores drafts and prereleases', async () => {
  assert.equal((await check(pkg, '1.0.0', reply(200, { tag_name: 'v2.0.0', draft: true }))).update, false);
  assert.equal((await check(pkg, '1.0.0', reply(200, { tag_name: 'v2.0.0', prerelease: true }))).update, false);
});

test('a repo with no releases yet is not an error', async () => {
  const r = await check(pkg, '1.0.0', reply(404, {}));
  assert.equal(r.update, false);
  assert.equal(r.reason, 'no-releases');
});

test('other failures surface', async () => {
  await assert.rejects(() => check(pkg, '1.0.0', reply(500, {})), /500/);
});
