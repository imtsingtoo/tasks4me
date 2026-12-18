#!/usr/bin/env node
'use strict';
/**
 * Writes src/google/bundled-credentials.json from environment variables, so a
 * downloaded build can sign in without the user registering their own Google
 * project. Run by CI before packaging; the file is gitignored.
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

if (!id || !secret) {
  console.log('No GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET set — building without');
  console.log('bundled credentials. Users will be asked for their own client file.');
  process.exit(0);
}

fs.writeFileSync(
  out,
  JSON.stringify(
    {
      installed: {
        client_id: id,
        client_secret: secret,
        auth_uri: 'https://accounts.google.com/o/oauth2/auth',
        token_uri: 'https://oauth2.googleapis.com/token',
        redirect_uris: ['http://localhost'],
      },
    },
    null,
    2
  )
);
console.log(`Wrote ${path.relative(process.cwd(), out)}`);
