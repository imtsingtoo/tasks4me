'use strict';
// OAuth 2.0 for an "installed" (desktop) Google client, using the loopback flow.
// The client secret stays in a gitignored file; tokens are written to the OS
// application-support directory, never into the repository.

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const BUNDLED = path.join(__dirname, 'bundled-credentials.json');

const TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';
const SCOPE = `openid email profile ${TASKS_SCOPE}`;

/**
 * Pull name, email and avatar out of the id_token.
 *
 * The signature is deliberately not checked. Google's own guidance allows
 * skipping verification when the token comes straight back from their token
 * endpoint over TLS, as it does here -- there is no third party in between who
 * could have substituted it. Anything read out of this is used for display
 * only; nothing is authorised on the strength of it.
 */
function decodeIdToken(idToken) {
  if (typeof idToken !== 'string') return null;
  const part = idToken.split('.')[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return {
      email: claims.email || null,
      name: claims.name || null,
      picture: claims.picture || null,
    };
  } catch {
    return null;
  }
}

const b64url = (buf) =>
  buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * PKCE (RFC 7636). Google requires this for desktop clients, and it is what
 * actually protects the exchange — a secret shipped inside an app is not
 * secret (RFC 8252 section 8.5).
 */
function makePkce() {
  const verifier = b64url(crypto.randomBytes(64));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

/**
 * Look for the OAuth client in every plausible place, so this works both from
 * source and from a packaged .app (where the repo root is inside the bundle
 * and holds no credentials).
 *
 * @param {string[]} dirs search order
 * @returns {string|null}
 */
function findClientSecret(dirs) {
  if (process.env.GOOGLE_CLIENT_SECRET_FILE) {
    const p = process.env.GOOGLE_CLIENT_SECRET_FILE;
    return fs.existsSync(p) ? p : null;
  }
  for (const dir of dirs) {
    if (dir === BUNDLED && fs.existsSync(BUNDLED)) return BUNDLED;
    if (!dir) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue; // directory may not exist in a packaged app
    }
    const hit = entries
      .filter((f) => f === 'credentials.json' || /^client_secret_.*\.json$/.test(f))
      .sort()[0];
    if (hit) return path.join(dir, hit);
  }
  return null;
}

/** Validate a candidate file and return where it went wrong, or null if fine. */
function describeClientProblem(file) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return 'That file is not valid JSON.';
  }
  if (raw.web) {
    return 'That is a "Web application" client. Tasks needs a "Desktop app" client.';
  }
  if (!raw.installed) {
    return 'That JSON has no "installed" section, so it is not a Desktop app client.';
  }
  if (!raw.installed.client_id || !raw.installed.client_secret) {
    return 'That client is missing its id or secret.';
  }
  return null;
}

function loadClient(dirs) {
  const file = findClientSecret(dirs);
  if (!file) throw new Error('NO_CLIENT');
  const problem = describeClientProblem(file);
  if (problem) throw new Error(problem);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const cfg = raw.installed;
  return {
    clientId: cfg.client_id,
    clientSecret: cfg.client_secret,
    authUri: cfg.auth_uri || 'https://accounts.google.com/o/oauth2/auth',
    tokenUri: cfg.token_uri || 'https://oauth2.googleapis.com/token',
  };
}

class Auth {
  /**
   * @param {string[]} searchDirs  where to look for the client secret
   * @param {string} tokenPath where to cache tokens (outside the repo)
   * @param {(url: string) => void} openBrowser
   */
  constructor(searchDirs, tokenPath, openBrowser) {
    this.searchDirs = Array.isArray(searchDirs) ? searchDirs : [searchDirs];
    this.tokenPath = tokenPath;
    this.openBrowser = openBrowser;
    this.tokens = null;
  }

  /** Is an OAuth client available at all? */
  get hasClient() {
    try {
      return Boolean(findClientSecret(this.searchDirs));
    } catch {
      return false;
    }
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

  /** Display-only identity from the last sign-in, or null on an older token. */
  get profile() {
    return (this.tokens && this.tokens.profile) || null;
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
    const client = loadClient(this.searchDirs);
    const state = crypto.randomBytes(16).toString('hex');
    const pkce = makePkce();

    const { code, redirectUri } = await this._awaitCode(client, state, pkce.challenge);

    const body = new URLSearchParams({
      code,
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: pkce.verifier,
    });
    const res = await fetch(client.tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) throw new Error(`Token exchange failed (${res.status}): ${await res.text()}`);

    const tok = await res.json();

    // Asking for the sign-in scopes alongside tasks puts tasks behind its own
    // checkbox on Google's granular consent screen, and clicking through
    // without ticking it grants sign-in but no access to any task. Catch that
    // here: a token with no tasks scope is worthless to this app, so refuse it
    // rather than store it and let a 403 surface later as
    // "Request had insufficient authentication scopes".
    const granted = String(tok.scope || '').split(' ');
    if (!granted.includes(TASKS_SCOPE)) {
      throw new Error(
        'You did not grant access to your tasks. Sign in again and tick the ' +
          'Google Tasks checkbox on the permissions screen.'
      );
    }

    if (!tok.refresh_token) {
      throw new Error(
        'Google did not return a refresh token. Revoke this app at ' +
          'https://myaccount.google.com/permissions and sign in again.'
      );
    }
    this.tokens = {
      ...tok,
      expires_at: Date.now() + (tok.expires_in - 60) * 1000,
      profile: decodeIdToken(tok.id_token),
    };
    this.save();
  }

  _awaitCode(client, state, codeChallenge) {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname !== '/') {
          res.writeHead(404).end();
          return;
        }
        // The tab Google hands back is the last thing the user sees before
        // returning, so it is dressed as the app rather than left blank. The
        // flow has to run in a real browser -- Google blocks OAuth in embedded
        // webviews -- but the handoff does not have to look like an accident.
        const reply = (title, sub) => {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            `<!doctype html><meta charset="utf-8"><title>tasks4me</title>` +
              `<body style="margin:0;height:100vh;display:grid;place-items:center;` +
              `background:#28496b;color:#eff1f3;` +
              `font:16px/1.5 -apple-system,BlinkMacSystemFont,system-ui,sans-serif">` +
              `<div style="text-align:center;padding:0 24px">` +
              `<svg width="104" height="104" viewBox="0 0 24 24" fill="none" ` +
              `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
              `<path stroke="#EFF1F3" stroke-width="2.16" d="M9.34 9.68 L12.00 13.75 Q13.50 8.57 18.23 6.00"/>` +
              `<circle cx="12.00" cy="17.44" r="1.41" fill="#D8B4A0"/></svg>` +
              `<p style="font-size:21px;margin:18px 0 6px">${title}</p>` +
              `<p style="color:rgba(239,241,243,.62);font-size:14px;margin:0">${sub}</p>` +
              `</div>`
          );
        };

        const err = url.searchParams.get('error');
        if (err) {
          reply('Sign-in cancelled', 'Nothing changed. You can close this tab.');
          server.close();
          reject(new Error(`Authorization denied: ${err}`));
          return;
        }
        if (url.searchParams.get('state') !== state) {
          reply('Sign-in failed', 'Something did not line up. Close this tab and try again.');
          server.close();
          reject(new Error('State mismatch on the OAuth callback.'));
          return;
        }
        const code = url.searchParams.get('code');
        if (!code) {
          res.writeHead(400).end();
          return;
        }
        reply('You are signed in', 'Close this tab — tasks4me is already up.');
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
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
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
    const client = loadClient(this.searchDirs);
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

module.exports = {
  Auth, loadClient, findClientSecret, describeClientProblem,
  makePkce, decodeIdToken, BUNDLED, SCOPE, TASKS_SCOPE,
};
