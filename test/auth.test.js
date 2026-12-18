'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { findClientSecret, describeClientProblem, makePkce } = require('../src/google/auth.js');

const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'auth-'));
const desktopClient = {
  installed: { client_id: 'id', client_secret: 'sec', auth_uri: 'a', token_uri: 't' },
};

test('PKCE verifier and challenge are correct', () => {
  const { verifier, challenge } = makePkce();
  assert.ok(verifier.length >= 43 && verifier.length <= 128, 'RFC 7636 length');
  assert.match(verifier, /^[A-Za-z0-9\-._~]+$/, 'url-safe, unpadded');
  assert.match(challenge, /^[A-Za-z0-9\-_]+$/);
  const expect = crypto
    .createHash('sha256').update(verifier).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.equal(challenge, expect, 'challenge is S256 of the verifier');
  assert.notEqual(makePkce().verifier, verifier, 'fresh each time');
});

test('finds credentials.json and prefers earlier directories', () => {
  const a = tmpdir(), b = tmpdir();
  fs.writeFileSync(path.join(b, 'credentials.json'), JSON.stringify(desktopClient));
  assert.equal(findClientSecret([a, b]), path.join(b, 'credentials.json'));

  fs.writeFileSync(path.join(a, 'credentials.json'), JSON.stringify(desktopClient));
  assert.equal(findClientSecret([a, b]), path.join(a, 'credentials.json'), 'first wins');
});

test('finds a client_secret_*.json too', () => {
  const d = tmpdir();
  fs.writeFileSync(path.join(d, 'client_secret_123.apps.googleusercontent.com.json'), '{}');
  assert.ok(findClientSecret([d]).endsWith('client_secret_123.apps.googleusercontent.com.json'));
});

test('missing directories are skipped, not thrown on', () => {
  const d = tmpdir();
  fs.writeFileSync(path.join(d, 'credentials.json'), JSON.stringify(desktopClient));
  assert.equal(findClientSecret(['/no/such/dir', null, d]), path.join(d, 'credentials.json'));
});

test('returns null when there is nothing anywhere', () => {
  assert.equal(findClientSecret([tmpdir()]), null);
});

test('rejects a web client with a useful message', () => {
  const d = tmpdir();
  const f = path.join(d, 'credentials.json');
  fs.writeFileSync(f, JSON.stringify({ web: { client_id: 'x' } }));
  assert.match(describeClientProblem(f), /Desktop app/);
});

test('rejects malformed json and incomplete clients', () => {
  const d = tmpdir();
  const bad = path.join(d, 'a.json');
  fs.writeFileSync(bad, 'not json');
  assert.match(describeClientProblem(bad), /not valid JSON/);

  const partial = path.join(d, 'b.json');
  fs.writeFileSync(partial, JSON.stringify({ installed: { client_id: 'only' } }));
  assert.match(describeClientProblem(partial), /missing its id or secret/);
});

test('accepts a proper desktop client', () => {
  const d = tmpdir();
  const f = path.join(d, 'credentials.json');
  fs.writeFileSync(f, JSON.stringify(desktopClient));
  assert.equal(describeClientProblem(f), null);
});
