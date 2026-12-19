#!/usr/bin/env node
'use strict';
/**
 * Writes src/google/bundled-credentials.json so a build can sign in without the
 * user registering their own Google project.
 *
 * Two sources, in order:
 *   1. GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET  -- what CI uses, from repo secrets
 *   2. a client_secret_*.json or credentials.json in the repo root -- what a
 *      local `npm run pack` or `npm run dist` uses
 *
 * The second case matters because a packaged app cannot see the repo: its
 * search path is userData and its own resources, so without this step a local
 * build lands on the "choose your credentials file" screen even though the
 * client file is sitting right there. The output is gitignored either way.
 *
 * Google treats a Desktop client's secret as non-confidential (public client),
 * and PKCE is what protects the exchange — but Google's terms still say not to
 * embed developer credentials in an open source *project*, which is why this
 * is injected at build time rather than committed.
 */
const fs = require('fs');
const path = require('path');

const id = process.env.GOOGLE_CLIENT_ID;
const secret = process.env.GOOGLE_CLIENT_SECRET;
const out = path.join(__dirname, '..', 'src', 'google', 'bundled-credentials.json');

/** The repo-root client file, if the developer has one lying about. */
function localClientFile() {
  const root = path.join(__dirname, '..');
  let names;
  try {
    names = fs.readdirSync(root);
  } catch {
    return null;
  }
  const hit = names
    .filter((f) => f === 'credentials.json' || /^client_secret_.*\.json$/.test(f))
    .sort()[0];
  return hit ? path.join(root, hit) : null;
}

let installed = null;
let source = null;

if (id && secret) {
  installed = {
    client_id: id,
    client_secret: secret,
    auth_uri: 'https://accounts.google.com/o/oauth2/auth',
    token_uri: 'https://oauth2.googleapis.com/token',
    redirect_uris: ['http://localhost'],
  };
  source = 'environment';
} else {
  const file = localClientFile();
  if (file) {
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      console.error(`${path.basename(file)} is not valid JSON — building without it.`);
      process.exit(0);
    }
    if (!raw.installed || !raw.installed.client_id || !raw.installed.client_secret) {
      console.error(`${path.basename(file)} is not a complete "Desktop app" client —`);
      console.error('building without bundled credentials.');
      process.exit(0);
    }
    installed = raw.installed;
    source = path.basename(file);
  }
}

if (!installed) {
  console.log('No GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET and no client file in the');
  console.log('repo root — building without bundled credentials. Users will be asked');
  console.log('for their own client file.');
  process.exit(0);
}

fs.writeFileSync(out, JSON.stringify({ installed }, null, 2));
console.log(`Wrote ${path.relative(process.cwd(), out)} from ${source}`);
