'use strict';
// OAuth 2.0 for an "installed" (desktop) Google client, using the loopback flow.
// The client secret stays in a gitignored file; tokens are written to the OS
// application-support directory, never into the repository.

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const SCOPE = 'https://www.googleapis.com/auth/tasks';

function findClientSecret(repoRoot) {
  if (process.env.GOOGLE_CLIENT_SECRET_FILE) return process.env.GOOGLE_CLIENT_SECRET_FILE;
  const candidates = fs
    .readdirSync(repoRoot)
    .filter((f) => f === 'credentials.json' || /^client_secret_.*\.json$/.test(f));
  if (!candidates.length) {
    throw new Error(
      'No OAuth client file found. Put your Google "Desktop app" credentials JSON in the ' +
        'project root as credentials.json (or client_secret_*.json). See README.md.'
    );
  }
  return path.join(repoRoot, candidates[0]);
}

function loadClient(repoRoot) {
  const raw = JSON.parse(fs.readFileSync(findClientSecret(repoRoot), 'utf8'));
  const cfg = raw.installed || raw.web;
  if (!cfg) throw new Error('Credentials file has neither an "installed" nor a "web" section.');
  if (!raw.installed) {
    throw new Error(
      'That looks like a "Web application" OAuth client. This app needs a "Desktop app" client.'
    );
  }
  return {
    clientId: cfg.client_id,
    clientSecret: cfg.client_secret,
    authUri: cfg.auth_uri || 'https://accounts.google.com/o/oauth2/auth',
    tokenUri: cfg.token_uri || 'https://oauth2.googleapis.com/token',
  };
}

class Auth {
  /**
   * @param {string} repoRoot  where the client secret lives
   * @param {string} tokenPath where to cache tokens (outside the repo)
   * @param {(url: string) => void} openBrowser
   */
  constructor(repoRoot, tokenPath, openBrowser) {
    this.repoRoot = repoRoot;
    this.tokenPath = tokenPath;
    this.openBrowser = openBrowser;
    this.tokens = null;
  }

  get signedIn() {
    return Boolean(this.tokens && this.tokens.refresh_token);
  }

  load() {
    try {
      this.tokens = JSON.parse(fs.readFileSync(this.tokenPath, 'utf8'));
    } catch {
      this.tokens = null;
    }
    return this.signedIn;
  }

  save() {
    fs.mkdirSync(path.dirname(this.tokenPath), { recursive: true });
    fs.writeFileSync(this.tokenPath, JSON.stringify(this.tokens, null, 2), { mode: 0o600 });
  }

  signOut() {
    this.tokens = null;
    try {
      fs.unlinkSync(this.tokenPath);
    } catch {
      /* already gone */
    }
  }

  /** Full consent flow. Resolves once tokens are stored. */
  async signIn() {
    const client = loadClient(this.repoRoot);
    const state = crypto.randomBytes(16).toString('hex');

    const { code, redirectUri } = await this._awaitCode(client, state);

    const body = new URLSearchParams({
      code,
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });
    const res = await fetch(client.tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) throw new Error(`Token exchange failed (${res.status}): ${await res.text()}`);

    const tok = await res.json();
    if (!tok.refresh_token) {
      throw new Error(
        'Google did not return a refresh token. Revoke this app at ' +
          'https://myaccount.google.com/permissions and sign in again.'
      );
    }
    this.tokens = { ...tok, expires_at: Date.now() + (tok.expires_in - 60) * 1000 };
    this.save();
  }

  _awaitCode(client, state) {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname !== '/') {
          res.writeHead(404).end();
          return;
        }
        const reply = (msg) => {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            `<!doctype html><meta charset="utf-8"><title>Tasks</title>` +
              `<body style="font:16px -apple-system,system-ui,sans-serif;display:grid;` +
              `place-items:center;height:100vh;margin:0;color:#1f1f1f">` +
              `<div style="text-align:center"><p>${msg}</p>` +
              `<p style="color:#5f6368;font-size:14px">You can close this tab.</p></div>`
          );
        };

        const err = url.searchParams.get('error');
        if (err) {
          reply('Sign-in was cancelled.');
          server.close();
          reject(new Error(`Authorization denied: ${err}`));
          return;
        }
        if (url.searchParams.get('state') !== state) {
          reply('Sign-in failed.');
          server.close();
          reject(new Error('State mismatch on the OAuth callback.'));
          return;
        }
        const code = url.searchParams.get('code');
        if (!code) {
          res.writeHead(400).end();
          return;
        }
        reply('Signed in. Tasks is ready.');
        server.close();
        resolve({ code, redirectUri: this._redirect });
      });

      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const port = server.address().port;
        this._redirect = `http://127.0.0.1:${port}`;
        const params = new URLSearchParams({
          client_id: client.clientId,
          redirect_uri: this._redirect,
          response_type: 'code',
          scope: SCOPE,
          access_type: 'offline',
          prompt: 'consent',
          state,
        });
        this.openBrowser(`${client.authUri}?${params}`);
      });

      setTimeout(() => {
        try {
          server.close();
        } catch {
          /* noop */
        }
        reject(new Error('Timed out waiting for Google sign-in.'));
      }, 5 * 60 * 1000).unref?.();
    });
  }

  /** A valid access token, refreshing if needed. */
  async accessToken() {
    if (!this.tokens) throw new Error('Not signed in.');
    if (this.tokens.access_token && Date.now() < (this.tokens.expires_at || 0)) {
      return this.tokens.access_token;
    }
    const client = loadClient(this.repoRoot);
    const res = await fetch(client.tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: client.clientId,
        client_secret: client.clientSecret,
        refresh_token: this.tokens.refresh_token,
        grant_type: 'refresh_token',
      }),
    });
    if (!res.ok) {
      this.signOut();
      throw new Error('Your Google sign-in expired. Please sign in again.');
    }
    const tok = await res.json();
    this.tokens = {
      ...this.tokens,
      ...tok,
      expires_at: Date.now() + (tok.expires_in - 60) * 1000,
    };
    this.save();
    return this.tokens.access_token;
  }
}

module.exports = { Auth, loadClient, findClientSecret, SCOPE };
