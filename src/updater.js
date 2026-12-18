'use strict';
/**
 * Update checking against GitHub Releases.
 *
 * Deliberately *not* electron-updater: Squirrel.Mac refuses to update an app
 * that lacks a real Apple Developer ID signature, and this app ships unsigned.
 * So we check, tell the user, and send them to the release page. If you ever
 * buy a Developer ID, swap this for electron-updater and drop the dialog.
 */

const UA = 'tasks-for-mac-updater';

/** Compare two semver-ish strings. Returns true when `candidate` is newer. */
function isNewer(candidate, current) {
  const parse = (v) =>
    String(v)
      .replace(/^v/, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const a = parse(candidate);
  const b = parse(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

/** Owner/repo from a package.json repository field. */
function repoFrom(pkg) {
  const url = pkg?.repository?.url || pkg?.repository || '';
  const m = String(url).match(/github\.com[/:]([^/]+)\/([^/.]+)/i);
  return m ? { owner: m[1], repo: m[2] } : null;
}

/**
 * @returns {Promise<{update: boolean, version?: string, url?: string, notes?: string}>}
 */
async function check(pkg, currentVersion, fetchImpl = globalThis.fetch) {
  const r = repoFrom(pkg);
  if (!r) return { update: false, reason: 'no-repo' };

  const res = await fetchImpl(
    `https://api.github.com/repos/${r.owner}/${r.repo}/releases/latest`,
    { headers: { Accept: 'application/vnd.github+json', 'User-Agent': UA } }
  );
  if (res.status === 404) return { update: false, reason: 'no-releases' };
  if (!res.ok) throw new Error(`GitHub returned ${res.status}`);

  const rel = await res.json();
  if (rel.draft || rel.prerelease) return { update: false, reason: 'not-stable' };

  const tag = rel.tag_name || '';
  if (!isNewer(tag, currentVersion)) return { update: false, reason: 'current' };

  return {
    update: true,
    version: String(tag).replace(/^v/, ''),
    url: rel.html_url,
    notes: rel.body || '',
  };
}

module.exports = { check, isNewer, repoFrom };
