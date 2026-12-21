import { app, dialog, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const REPO = 'sagivo/textsnap';
const RELEASES_API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
const STARTUP_CHECK_DELAY_MS = 15 * 1000;

let onStatus = null;
let updateTimer = null;
let pendingUpdate = null; // { version, dmgPath }
let checking = false;

function setStatus(message) {
  if (onStatus) onStatus(message);
}

function parseVersion(v) {
  return String(v)
    .replace(/^v/, '')
    .split('.')
    .map((n) => {
      const num = parseInt(n, 10);
      return Number.isFinite(num) ? num : 0;
    });
}

function isNewerVersion(candidate, current) {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

async function fetchLatestRelease() {
  const res = await fetch(RELEASES_API_URL, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'TextSnap-Updater',
    },
  });
  if (!res.ok) {
    throw new Error(`GitHub API returned HTTP ${res.status}`);
  }
  return res.json();
}

function findDmgAsset(release) {
  return (release.assets ?? []).find(
    (asset) => asset.name.toLowerCase().endsWith('.dmg') && asset.state === 'uploaded',
  );
}

function downloadDestination(asset) {
  return path.join(app.getPath('downloads'), asset.name);
}

async function downloadDmg(asset) {
  const dest = downloadDestination(asset);
  const tmp = `${dest}.part`;

  // Reuse an already fully downloaded file if it exists.
  if (fs.existsSync(dest) && fs.statSync(dest).size === asset.size) {
    return dest;
  }

  const res = await fetch(asset.browser_download_url, {
    headers: { 'User-Agent': 'TextSnap-Updater' },
  });
  if (!res.ok) {
    throw new Error(`Download failed: HTTP ${res.status}`);
  }

  const total = Number(res.headers.get('content-length')) || asset.size;
  let received = 0;
  let lastReportedPct = -1;

  const counter = new TransformStream({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (total > 0) {
        const pct = Math.floor((received / total) * 100);
        if (pct !== lastReportedPct) {
          lastReportedPct = pct;
          setStatus(`Downloading update… ${pct}%`);
        }
      }
      controller.enqueue(chunk);
    },
  });

  try {
    // `counter` is a web TransformStream, so it has to be chained on the web
    // stream (pipeThrough) before converting to a Node stream. Calling Node's
    // .pipe() into it throws "dest.on is not a function".
    await pipeline(
      Readable.fromWeb(res.body.pipeThrough(counter)),
      fs.createWriteStream(tmp),
    );
    if (total > 0 && fs.statSync(tmp).size !== total) {
      throw new Error('Downloaded file is incomplete');
    }
    fs.renameSync(tmp, dest);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw e;
  }

  return dest;
}

async function promptRestart(version, dmgPath) {
  const { response } = await dialog.showMessageBox({
    type: 'info',
    buttons: ['Restart & Update', 'Later'],
    defaultId: 0,
    cancelId: 1,
    message: `TextSnap ${version} is ready to install`,
    detail: 'The update has been downloaded. TextSnap will quit and open the installer — drag TextSnap into Applications to finish updating.',
  });

  if (response === 0) {
    shell.openPath(dmgPath);
    app.quit();
  }
}

async function checkForUpdates({ interactive = false } = {}) {
  if (!app.isPackaged) {
    if (interactive) {
      dialog.showMessageBox({
        type: 'info',
        message: 'Updates are disabled while running from source.',
        detail: 'Build and package the app to enable update checks.',
      });
    }
    return;
  }

  if (checking) return;
  checking = true;

  try {
    const release = await fetchLatestRelease();
    const latestVersion = String(release.tag_name || '').replace(/^v/, '');
    const currentVersion = app.getVersion();

    if (!latestVersion || !isNewerVersion(latestVersion, currentVersion)) {
      setStatus(null);
      if (interactive) {
        dialog.showMessageBox({
          type: 'info',
          message: `You're up to date`,
          detail: `TextSnap ${currentVersion} is the latest version.`,
        });
      }
      return;
    }

    // Already downloaded this update — just re-prompt.
    if (pendingUpdate && pendingUpdate.version === latestVersion) {
      await promptRestart(latestVersion, pendingUpdate.dmgPath);
      return;
    }

    const asset = findDmgAsset(release);
    if (!asset) {
      if (interactive) {
        dialog.showMessageBox({
          type: 'warning',
          message: `Update ${latestVersion} is available, but no installer was found on the release page.`,
        });
      }
      return;
    }

    setStatus(`Downloading update ${latestVersion}…`);
    const dmgPath = await downloadDmg(asset);
    pendingUpdate = { version: latestVersion, dmgPath };
    setStatus(null);
    await promptRestart(latestVersion, dmgPath);
  } catch (e) {
    setStatus(null);
    console.error('Update check failed:', e.message);
    if (interactive) {
      dialog.showMessageBox({
        type: 'error',
        message: 'Update check failed',
        detail: e.message,
      });
    }
  } finally {
    checking = false;
  }
}

function startUpdateChecker() {
  if (!app.isPackaged || updateTimer) return;

  setTimeout(() => checkForUpdates(), STARTUP_CHECK_DELAY_MS);
  updateTimer = setInterval(() => checkForUpdates(), CHECK_INTERVAL_MS);
}

export function initUpdater(statusCallback) {
  onStatus = statusCallback;
}

export { checkForUpdates, startUpdateChecker };
