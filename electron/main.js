'use strict';
const { app, BrowserWindow, ipcMain, shell, dialog, Menu, net, desktopCapturer, screen, clipboard, WebContentsView, session, protocol } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { parseDdgResults, parseBingResults, htmlToText } = require('../shared/search-parse');
const { parseSseBuffer } = require('../shared/openai-parse');
const { APP_NAME } = require('../shared/brand');
const { validateToolArgs, needsConfirm, isPathAllowed, parseOllamaToolCalls, mergeToolCallDeltas, finalizeToolCalls, makeDiff } = require('../shared/tools');
const { normalizeAddressInput, validateAgentUrl, isBlockedScheme, isSensitiveField } = require('../shared/browser-url');
const { validateMcpServers, robloxPresetCommand, ROBLOX_PRESET } = require('../shared/connectors');
const { createConnectorClient, McpStdioClient, mcpHttpRequest, mcpResultToText } = require('./connectors');
const { createGoogleClient } = require('./google');

const APP_VERSION = app.getVersion();
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

// ---- Portable mode: keep data beside the exe when possible -----------------
let portableDataDir = null;
if (process.env.PORTABLE_EXECUTABLE_DIR) {
  const candidate = path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'MindLoom-data');
  try {
    fs.mkdirSync(candidate, { recursive: true });
    const probe = path.join(candidate, '.write-test');
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    portableDataDir = candidate;
    app.setPath('userData', candidate);
  } catch {
    portableDataDir = null; // fall back to the normal per-user folder
  }
}
if (process.env.MINDLOOM_USER_DATA) {
  try { fs.mkdirSync(process.env.MINDLOOM_USER_DATA, { recursive: true }); app.setPath('userData', process.env.MINDLOOM_USER_DATA); } catch { /* ignore */ }
}

if (process.env.MINDLOOM_SMOKE) app.commandLine.appendSwitch('ignore-certificate-errors');
let mainWindow = null;
const activeChats = new Map(); // id -> AbortController
const activePulls = new Map(); // id -> AbortController
let autoStartTried = false;

function windowStateFile() { return path.join(app.getPath('userData'), 'window-state.json'); }
function loadWindowState() {
  try {
    const s = JSON.parse(fs.readFileSync(windowStateFile(), 'utf8'));
    if (s && s.width >= 800 && s.height >= 560) return s;
  } catch { /* first run */ }
  return { width: 1280, height: 860 };
}
function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const b = mainWindow.getBounds();
    fs.writeFileSync(windowStateFile(), JSON.stringify({ ...b, maximized: mainWindow.isMaximized() }));
  } catch { /* non-fatal */ }
}

// Artifact previews load from a private scheme so their inline scripts run
// under the artifact's own locked-down CSP (in a sandboxed, opaque-origin
// iframe) instead of inheriting the app CSP. No network, no app access.
try {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'mindloom-artifact', privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false } }
  ]);
} catch { /* already registered */ }
const artifactPreviews = new Map(); // token -> html
function registerArtifactProtocol() {
  protocol.handle('mindloom-artifact', (request) => {
    const token = new URL(request.url).pathname.replace(/^\//, '');
    const html = artifactPreviews.get(token);
    if (!html) return new Response('Artifact preview expired.', { status: 404, headers: { 'Content-Type': 'text/plain' } });
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"
      }
    });
  });
}
ipcMain.handle('artifact:preview', (_e, html) => {
  const token = Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  artifactPreviews.set(token, String(html || '').slice(0, 600000));
  while (artifactPreviews.size > 20) artifactPreviews.delete(artifactPreviews.keys().next().value);
  return { ok: true, url: 'mindloom-artifact://preview/' + token };
});

function createWindow() {
  const state = loadWindowState();
  mainWindow = new BrowserWindow({
    width: state.width, height: state.height,
    x: state.x, y: state.y,
    minWidth: 860, minHeight: 600,
    backgroundColor: '#0b0e1a',
    title: APP_NAME,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  if (state.maximized) mainWindow.maximize();
  Menu.setApplicationMenu(null);
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) { e.preventDefault(); if (/^https?:\/\//.test(url)) shell.openExternal(url); }
  });
  let saveTimer = null;
  const queueSave = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveWindowState, 400); };
  mainWindow.on('resize', queueSave);
  mainWindow.on('move', queueSave);
  mainWindow.on('close', saveWindowState);
  if (process.env.MINDLOOM_SMOKE) {
    mainWindow.webContents.once('did-finish-load', () => {
      require('./smoke').run(mainWindow).catch((err) => {
        console.error('SMOKE_FAIL', err && err.stack || err);
        app.exit(2);
      });
    });
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  });
  app.whenReady().then(() => { registerArtifactProtocol(); createWindow(); });
  app.on('window-all-closed', () => app.quit());
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}

// ---- helpers ----------------------------------------------------------------
function cleanHost(host) {
  const h = String(host || 'http://localhost:11434').trim().replace(/\/+$/, '');
  return /^https?:\/\/[^\s]+$/.test(h) ? h : 'http://localhost:11434';
}
async function fetchWithTimeout(url, opts, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms || 8000);
  try {
    return await fetch(url, { ...(opts || {}), signal: (opts && opts.signal) || ctrl.signal });
  } finally { clearTimeout(timer); }
}
// External HTTPS goes through Chromium's network stack (system proxy + certs).
// Local Ollama calls keep Node fetch for streaming.
async function externalFetch(url, opts, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms || 12000);
  const callerSignal = opts && opts.signal;
  const onCallerAbort = () => ctrl.abort();
  if (callerSignal) {
    if (callerSignal.aborted) ctrl.abort();
    else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }
  try {
    return await net.fetch(url, { ...(opts || {}), signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
    if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort);
  }
}
async function ollamaStatus(host) {
  const base = cleanHost(host);
  try {
    const [vRes, tRes] = await Promise.all([
      fetchWithTimeout(base + '/api/version', {}, 4000),
      fetchWithTimeout(base + '/api/tags', {}, 4000)
    ]);
    if (!tRes.ok) return { state: 'error', error: 'Ollama answered with HTTP ' + tRes.status, models: [] };
    const tags = await tRes.json().catch(() => ({}));
    let version = '';
    if (vRes.ok) { const v = await vRes.json().catch(() => ({})); version = v.version || ''; }
    const models = Array.isArray(tags.models) ? tags.models.map((m) => ({
      name: m.name || m.model || '',
      size: Number(m.size) || 0,
      modifiedAt: m.modified_at || '',
      parameterSize: (m.details && m.details.parameter_size) || '',
      quantization: (m.details && m.details.quantization_level) || ''
    })).filter((m) => m.name) : [];
    return { state: 'connected', version, models };
  } catch (err) {
    return { state: 'down', error: String(err && err.message || err), models: [] };
  }
}
function findOllamaBinary() {
  const candidates = process.platform === 'win32'
    ? ['ollama.exe', path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe')]
    : ['ollama', '/usr/local/bin/ollama', '/opt/homebrew/bin/ollama', '/Applications/Ollama.app/Contents/Resources/ollama'];
  const { execFileSync } = require('child_process');
  for (const c of candidates) {
    try {
      if (c.includes(path.sep)) { if (fs.existsSync(c)) return c; }
      else { execFileSync(process.platform === 'win32' ? 'where' : 'which', [c], { stdio: 'pipe', timeout: 3000 }); return c; }
    } catch { /* keep looking */ }
  }
  return null;
}
async function tryStartOllama(host) {
  const bin = findOllamaBinary();
  if (!bin) return { ok: false, reason: 'not-found' };
  try {
    const child = spawn(bin, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
  } catch (err) {
    return { ok: false, reason: String(err && err.message || err) };
  }
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 700));
    const s = await ollamaStatus(host);
    if (s.state === 'connected') return { ok: true, status: s };
  }
  return { ok: false, reason: 'started-but-not-answering' };
}
function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

// ---- IPC: app ---------------------------------------------------------------
ipcMain.handle('app:info', () => ({
  version: APP_VERSION,
  platform: process.platform,
  portable: !!portableDataDir,
  defaultHost: process.env.MINDLOOM_OLLAMA_HOST || ''
}));
ipcMain.handle('app:open-external', async (_e, url) => {
  if (typeof url === 'string' && /^https?:\/\//.test(url)) { await shell.openExternal(url); return true; }
  return false;
});
ipcMain.handle('app:save-file', async (_e, { defaultName, content, base64 }) => {
  if (process.env.MINDLOOM_SMOKE && process.env.MINDLOOM_SMOKE_SAVE_DIR) {
    const target = path.join(process.env.MINDLOOM_SMOKE_SAVE_DIR, path.basename(defaultName || 'mindloom.txt'));
    try {
      if (base64) fs.writeFileSync(target, Buffer.from(String(base64).replace(/^data:[^,]+,/, ''), 'base64'));
      else fs.writeFileSync(target, String(content || ''), 'utf8');
      return { ok: true, path: target };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  }
  const res = await dialog.showSaveDialog(mainWindow, { defaultPath: defaultName || 'mindloom.txt' });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
    if (base64) fs.writeFileSync(res.filePath, Buffer.from(String(base64).replace(/^data:[^,]+,/, ''), 'base64'));
    else fs.writeFileSync(res.filePath, String(content || ''), 'utf8');
    return { ok: true, path: res.filePath };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});
ipcMain.handle('app:check-update', async () => {
  try {
    const res = await externalFetch('https://api.github.com/repos/Makerxm800/MindLoom/releases/latest',
      { headers: { 'User-Agent': 'MindLoom/' + APP_VERSION, Accept: 'application/vnd.github+json' } }, 10000);
    if (res.status === 404) return { ok: true, state: 'no-release', current: APP_VERSION };
    if (!res.ok) return { ok: false, error: 'GitHub answered HTTP ' + res.status };
    const rel = await res.json();
    const latest = String(rel.tag_name || '').replace(/^v/, '');
    const newer = compareVersions(latest, APP_VERSION) > 0;
    return { ok: true, state: newer ? 'update' : 'current', current: APP_VERSION, latest, url: rel.html_url || 'https://github.com/Makerxm800/MindLoom/releases' };
  } catch (err) {
    return { ok: false, error: 'Could not reach GitHub: ' + String(err && err.message || err) };
  }
});
function compareVersions(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
  return 0;
}

// ---- IPC: Ollama -------------------------------------------------------------
ipcMain.handle('ollama:status', async (_e, host) => {
  let status = await ollamaStatus(host);
  // Zero-friction first run: if the server is down but Ollama is installed,
  // try starting it once automatically before showing any install card.
  if (status.state === 'down' && !autoStartTried) {
    autoStartTried = true;
    const started = await tryStartOllama(host);
    if (started.ok) status = started.status;
    else status = { ...status, autoStart: started.reason };
  }
  return status;
});
ipcMain.handle('ollama:start', async (_e, host) => {
  autoStartTried = true;
  const started = await tryStartOllama(host);
  if (started.ok) return { ok: true, status: started.status };
  return { ok: false, reason: started.reason, status: await ollamaStatus(host) };
});
ipcMain.handle('ollama:show', async (_e, { host, model }) => {
  try {
    const res = await fetchWithTimeout(cleanHost(host) + '/api/show', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model })
    }, 10000);
    if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
    const data = await res.json().catch(() => ({}));
    return { ok: true, capabilities: Array.isArray(data.capabilities) ? data.capabilities : null };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});
ipcMain.handle('ollama:delete', async (_e, { host, model }) => {
  try {
    const res = await fetchWithTimeout(cleanHost(host) + '/api/delete', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model })
    }, 30000);
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      return { ok: false, error: 'Ollama could not delete it (HTTP ' + res.status + '). ' + t.slice(0, 200) };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});
ipcMain.handle('ollama:pull', async (_e, { id, host, model }) => {
  const ctrl = new AbortController();
  activePulls.set(id, ctrl);
  try {
    const res = await fetch(cleanHost(host) + '/api/pull', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, stream: true }), signal: ctrl.signal
    });
    if (!res.ok || !res.body) {
      const t = await res.text().catch(() => '');
      send('ollama:pull-event', { id, type: 'error', error: 'HTTP ' + res.status + ' ' + t.slice(0, 300) });
      return { ok: false };
    }
    await readNdjson(res.body, (obj) => {
      if (obj.error) send('ollama:pull-event', { id, type: 'error', error: String(obj.error) });
      else send('ollama:pull-event', {
        id, type: 'progress', status: obj.status || '',
        completed: Number(obj.completed) || 0, total: Number(obj.total) || 0,
        digest: obj.digest || ''
      });
    });
    send('ollama:pull-event', { id, type: 'done' });
    return { ok: true };
  } catch (err) {
    if (err && err.name === 'AbortError') send('ollama:pull-event', { id, type: 'canceled' });
    else send('ollama:pull-event', { id, type: 'error', error: String(err && err.message || err) });
    return { ok: false };
  } finally {
    activePulls.delete(id);
  }
});
ipcMain.handle('ollama:warmup', async (_e, { host, model, keepAlive }) => {
  try {
    const res = await fetchWithTimeout(cleanHost(host) + '/api/generate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: '', stream: false, keep_alive: keepAlive || '10m' })
    }, 120000);
    return { ok: res.ok };
  } catch { return { ok: false }; }
});
ipcMain.handle('ollama:pull-cancel', (_e, id) => {
  const ctrl = activePulls.get(id);
  if (ctrl) ctrl.abort();
  return !!ctrl;
});
async function readNdjson(body, onObj) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try { onObj(JSON.parse(line)); } catch { /* skip partial junk */ }
    }
  }
  const last = buf.trim();
  if (last) { try { onObj(JSON.parse(last)); } catch { /* ignore */ } }
}

// ---- IPC: chat streaming ------------------------------------------------------
ipcMain.handle('chat:start', async (_e, req) => {
  const { id, host, model, messages, think, options, keepAlive, tools } = req || {};
  const ctrl = new AbortController();
  activeChats.set(id, ctrl);
  const attempt = async (useThink) => {
    const payload = { model, messages, stream: true, options: options || {}, keep_alive: keepAlive || '10m' };
    if (useThink !== null && useThink !== undefined) payload.think = !!useThink;
    if (tools && tools.length) payload.tools = tools;
    const res = await fetch(cleanHost(host) + '/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: ctrl.signal
    });
    if (!res.ok || !res.body) {
      const t = await res.text().catch(() => '');
      const err = new Error(t.slice(0, 500) || ('HTTP ' + res.status));
      err.status = res.status;
      throw err;
    }
    let stats = null;
    let sawError = null;
    let toolCalls = [];
    await readNdjson(res.body, (obj) => {
      if (obj.error) { sawError = String(obj.error); return; }
      const msg = obj.message || {};
      const calls = parseOllamaToolCalls(msg);
      if (calls.length) toolCalls = calls;
      if (msg.thinking || msg.content) {
        send('chat:event', { id, type: 'chunk', thinking: msg.thinking || '', content: msg.content || '' });
      }
      if (obj.done) {
        stats = {
          tokens: Number(obj.eval_count) || 0,
          seconds: obj.eval_duration ? Number(obj.eval_duration) / 1e9 : 0,
          totalSeconds: obj.total_duration ? Number(obj.total_duration) / 1e9 : 0
        };
      }
    });
    if (sawError) throw new Error(sawError);
    if (toolCalls.length) send('chat:event', { id, type: 'tool-calls', toolCalls });
    return stats;
  };
  try {
    let stats;
    try {
      stats = await attempt(think);
    } catch (err) {
      // Some models reject the think flag — retry once without it.
      if (think !== null && think !== undefined && /think/i.test(String(err && err.message)) && !ctrl.signal.aborted) {
        send('chat:event', { id, type: 'notice', message: 'This model does not support the thinking switch — answering without it.' });
        stats = await attempt(null);
      } else throw err;
    }
    send('chat:event', { id, type: 'done', stats });
    return { ok: true };
  } catch (err) {
    if (err && err.name === 'AbortError') send('chat:event', { id, type: 'stopped' });
    else send('chat:event', { id, type: 'error', error: friendlyOllamaError(err, model) });
    return { ok: false };
  } finally {
    activeChats.delete(id);
  }
});
ipcMain.handle('chat:stop', (_e, id) => {
  const ctrl = activeChats.get(id);
  if (ctrl) ctrl.abort();
  return !!ctrl;
});
function friendlyOllamaError(err, model) {
  const msg = String(err && err.message || err);
  if (/not found|no such model|try pulling/i.test(msg)) {
    return 'The model "' + model + '" is not downloaded yet. Open Models and download it first.';
  }
  if (/fetch failed|ECONNREFUSED|network/i.test(msg)) {
    return 'Could not reach Ollama. Make sure Ollama is running, then try again.';
  }
  return 'Ollama error: ' + msg.slice(0, 300);
}

// ---- IPC: free web search ------------------------------------------------------
ipcMain.handle('search:web', async (_e, { query }) => {
  const q = String(query || '').slice(0, 300).trim();
  if (!q) return { ok: false, error: 'Empty search.' };
  const headers = { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' };
  // Query engines in parallel; prefer DuckDuckGo, fall back to Bing.
  const attempts = [
    { name: 'DuckDuckGo', url: 'https://lite.duckduckgo.com/lite/?q=' + encodeURIComponent(q), parse: parseDdgResults },
    { name: 'DuckDuckGo', url: 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(q), parse: parseDdgResults },
    { name: 'Bing', url: 'https://www.bing.com/search?q=' + encodeURIComponent(q) + '&count=8', parse: parseBingResults }
  ];
  const settled = await Promise.all(attempts.map(async (a) => {
    try {
      const res = await externalFetch(a.url, { headers }, 12000);
      if (!res.ok) return null;
      const found = a.parse(await res.text(), 8);
      return found.length ? { engine: a.name, results: found } : null;
    } catch { return null; }
  }));
  const winner = settled.find(Boolean);
  const results = winner ? winner.results : [];
  const engine = winner ? winner.engine : '';
  if (!results.length) {
    return { ok: false, error: 'Web search could not get results right now (the search site may be blocking or you may be offline). Your message was not sent with search — try again, or turn Web search off.' };
  }
  // Fetch the top pages for real context (best effort, capped).
  const pages = [];
  for (const r of results.slice(0, 3)) {
    try {
      const res = await externalFetch(r.url, { headers }, 9000);
      if (!res.ok) continue;
      const type = res.headers.get('content-type') || '';
      if (!/text\/html|text\/plain/.test(type)) continue;
      const text = htmlToText(await res.text(), 5000);
      if (text.length > 200) pages.push({ title: r.title, url: r.url, text });
      if (pages.length >= 2) break;
    } catch { /* snippet still usable */ }
  }
  return { ok: true, engine, results, pages };
});

// ---- IPC: free image creation (Pollinations, online, no key) ------------------
ipcMain.handle('image:generate', async (_e, { prompt }) => {
  const p = String(prompt || '').slice(0, 500).trim();
  if (!p) return { ok: false, error: 'Describe the image first.' };
  const seed = Math.floor(Math.random() * 1000000);
  const url = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(p) +
    '?width=768&height=768&seed=' + seed;
  try {
    const res = await externalFetch(url, { headers: { 'User-Agent': UA } }, 120000);
    if (res.status === 429) {
      return { ok: false, error: 'The free image service is rate-limited right now (about one image every 45 seconds). Wait a little and try again.' };
    }
    if (!res.ok) return { ok: false, error: 'Image service answered HTTP ' + res.status + '. Try again in a moment.' };
    const type = res.headers.get('content-type') || '';
    if (!type.startsWith('image/')) return { ok: false, error: 'The image service did not return an image. Try a different description.' };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1000) return { ok: false, error: 'The image service returned an empty image. Try again.' };
    return { ok: true, dataUrl: 'data:' + type.split(';')[0] + ';base64,' + buf.toString('base64') };
  } catch (err) {
    return { ok: false, error: 'Could not reach the free image service (internet needed for image creation): ' + String(err && err.message || err) };
  }
});

// ---- IPC: OpenAI-compatible providers (LM Studio, Jan, OpenRouter, Claude, ...) ----
// Optional and secondary: the default AI stays the free local Ollama model, no key.
function providerHeaders(baseUrl, apiKey) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
  if (/api\.anthropic\.com/.test(baseUrl)) {
    if (apiKey) headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
  }
  if (/openrouter\.ai/.test(baseUrl)) {
    headers['HTTP-Referer'] = 'https://github.com/Makerxm800/MindLoom';
    headers['X-Title'] = 'MindLoom';
  }
  return headers;
}
function cleanBaseUrl(baseUrl) {
  const b = String(baseUrl || '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[^\s]+$/.test(b) ? b : '';
}
async function providerError(res, providerName) {
  let detail = '';
  try {
    const t = await res.text();
    try { const j = JSON.parse(t); detail = (j.error && (j.error.message || j.error)) || j.message || ''; }
    catch { detail = t.slice(0, 200); }
  } catch { /* ignore */ }
  if (res.status === 401 || res.status === 403) {
    return providerName + ' rejected the API key (HTTP ' + res.status + '). Check the key in Settings > Providers.' + (detail ? ' ' + detail : '');
  }
  if (res.status === 429) return providerName + ' rate limit reached (HTTP 429). Wait a little, or check your plan/quota.' + (detail ? ' ' + detail : '');
  if (res.status === 404) return providerName + ' could not find that model or endpoint (HTTP 404). Check the model name and base URL.' + (detail ? ' ' + detail : '');
  return providerName + ' error (HTTP ' + res.status + ').' + (detail ? ' ' + String(detail).slice(0, 300) : '');
}
ipcMain.handle('provider:models', async (_e, { baseUrl, apiKey, providerName }) => {
  const base = cleanBaseUrl(baseUrl);
  if (!base) return { ok: false, error: 'Base URL is not valid.' };
  try {
    const res = await externalFetch(base + '/models', { headers: providerHeaders(base, apiKey) }, 15000);
    if (!res.ok) return { ok: false, error: await providerError(res, providerName || 'Provider') };
    const data = await res.json().catch(() => ({}));
    const models = Array.isArray(data.data) ? data.data.map((m) => m.id).filter(Boolean) : [];
    return { ok: true, models };
  } catch (err) {
    return { ok: false, error: 'Could not reach ' + (providerName || 'the provider') + ' at ' + base + ' — is it running / are you online? (' + String(err && err.message || err) + ')' };
  }
});
ipcMain.handle('provider:test', async (_e, { baseUrl, apiKey, model, providerName }) => {
  const base = cleanBaseUrl(baseUrl);
  if (!base) return { ok: false, error: 'Base URL is not valid.' };
  // Prefer the models list; fall back to a tiny chat request.
  const modelsRes = await (async () => {
    try {
      const res = await externalFetch(base + '/models', { headers: providerHeaders(base, apiKey) }, 15000);
      if (!res.ok) return { ok: false, error: await providerError(res, providerName || 'Provider') };
      const data = await res.json().catch(() => ({}));
      const models = Array.isArray(data.data) ? data.data.map((m) => m.id).filter(Boolean) : [];
      return { ok: true, models };
    } catch (err) {
      return { ok: false, error: 'Could not reach ' + (providerName || 'the provider') + ' at ' + base + '. (' + String(err && err.message || err) + ')' };
    }
  })();
  if (modelsRes.ok) {
    const hasModel = !model || modelsRes.models.includes(model);
    return { ok: true, models: modelsRes.models, message: 'Connected. ' + modelsRes.models.length + ' model(s) listed.' + (model && !hasModel ? ' Note: "' + model + '" is not in the list — check the model name.' : '') };
  }
  return modelsRes;
});
ipcMain.handle('provider:chat', async (_e, req) => {
  const { id, baseUrl, apiKey, model, messages, temperature, providerName, tools, extra } = req || {};
  const base = cleanBaseUrl(baseUrl);
  const ctrl = new AbortController();
  activeChats.set(id, ctrl);
  const started = Date.now();
  try {
    if (!base) throw new Error('Base URL is not valid. Check Settings > Providers.');
    if (!model) throw new Error('No model name set for ' + (providerName || 'this provider') + '. Add one in Settings > Providers.');
    const res = await externalFetch(base + '/chat/completions', {
      method: 'POST',
      headers: providerHeaders(base, apiKey),
      body: JSON.stringify({
        model, messages, stream: true, temperature: temperature ?? 0.7,
        ...(extra && ['low','medium','high'].includes(extra.reasoning_effort) ? { reasoning_effort: extra.reasoning_effort } : {}),
        ...(tools && tools.length ? { tools, tool_choice: 'auto' } : {})
      }),
      signal: ctrl.signal
    }, 300000);
    if (!res.ok || !res.body) throw new Error(await providerError(res, providerName || 'Provider'));
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let usage = null;
    let toolCallAcc = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parsed = parseSseBuffer(buf);
      buf = parsed.rest;
      for (const ev of parsed.events) {
        if (ev.error) throw new Error((providerName || 'Provider') + ' error: ' + ev.error);
        if (ev.usage) usage = ev.usage;
        if (ev.toolCalls) toolCallAcc = mergeToolCallDeltas(toolCallAcc, ev.toolCalls);
        if (ev.thinking || ev.content) send('chat:event', { id, type: 'chunk', thinking: ev.thinking, content: ev.content });
      }
    }
    const toolCalls = finalizeToolCalls(toolCallAcc);
    if (toolCalls.length) send('chat:event', { id, type: 'tool-calls', toolCalls });
    send('chat:event', { id, type: 'done', stats: usage ? { tokens: usage.tokens, seconds: (Date.now() - started) / 1000 } : null });
    return { ok: true };
  } catch (err) {
    if (err && err.name === 'AbortError') send('chat:event', { id, type: 'stopped' });
    else send('chat:event', { id, type: 'error', error: String(err && err.message || err) });
    return { ok: false };
  } finally {
    activeChats.delete(id);
  }
});

// ---- IPC: agent actions + screenshot -------------------------------------------
// Safety model: read-only tools run automatically inside allowed folders only
// (Documents/Downloads/Desktop + user-allowed + the Agent project folder).
// Anything that opens, writes, creates, runs a command or captures the screen
// needs the user's confirmation in the UI first — enforced here too, so a
// renderer bug cannot skip it. Commands run only in the project folder, only
// after an exact-command confirmation, with timeout + output cap, no stdin.
const activeCommands = new Map(); // execId -> child
function defaultAllowedRoots() {
  const home = os.homedir();
  return ['Documents', 'Downloads', 'Desktop'].map((d) => path.join(home, d));
}
function agentRoots(opts) {
  const roots = [...defaultAllowedRoots()];
  if (opts && typeof opts.projectFolder === 'string' && opts.projectFolder) roots.push(opts.projectFolder);
  if (opts && Array.isArray(opts.allowedFolders)) {
    for (const f of opts.allowedFolders) if (typeof f === 'string' && f) roots.push(f);
  }
  if (process.env.MINDLOOM_AGENT_FOLDERS) {
    for (const f of process.env.MINDLOOM_AGENT_FOLDERS.split(path.delimiter)) if (f) roots.push(f);
  }
  return [...new Set(roots)];
}
// Resolve a model-supplied path inside the allowed roots, or return null.
// Relative paths resolve against the project folder first, then allowed
// folders, then home subfolders. Symlinks are resolved and re-checked.
function resolveAllowedPath(input, opts, mustExist) {
  const roots = agentRoots(opts);
  const raw = String(input || '').trim();
  if (!raw || raw.includes('\0')) return null;
  const candidates = [];
  if (path.isAbsolute(raw)) candidates.push(path.resolve(raw));
  else {
    if (opts && opts.projectFolder) candidates.push(path.resolve(opts.projectFolder, raw));
    for (const f of (opts && opts.allowedFolders) || []) candidates.push(path.resolve(f, raw));
    candidates.push(path.resolve(os.homedir(), raw));
    for (const r of defaultAllowedRoots()) candidates.push(path.resolve(r, raw));
  }
  for (const candidate of candidates) {
    if (!isPathAllowed(candidate, roots)) continue;
    let real = candidate;
    try { real = fs.realpathSync(candidate); } catch {
      if (mustExist) continue;
      // New file: the parent must exist (or be creatable inside a root) and
      // must itself resolve inside the roots (symlink escape check).
      let parent = path.dirname(candidate);
      let parentReal = null;
      for (let depth = 0; depth < 6; depth++) {
        try { parentReal = fs.realpathSync(parent); break; } catch { parent = path.dirname(parent); }
      }
      if (!parentReal || !isPathAllowed(parentReal, roots)) continue;
      real = path.join(parentReal, path.relative(parent, candidate));
      if (!isPathAllowed(real, roots)) continue;
    }
    if (!isPathAllowed(real, roots)) continue;
    return real;
  }
  return null;
}
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.next', '__pycache__', 'venv', '.venv']);
function walkFiles(root, maxDepth, budget) {
  const out = [];
  const stack = [{ dir: root, depth: 0 }];
  while (stack.length && budget.count > 0) {
    const { dir, depth } = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (budget.count-- <= 0) break;
      if (entry.name.startsWith('.') && entry.name !== '.env.example') {
        if (entry.isDirectory()) continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && depth < maxDepth) stack.push({ dir: full, depth: depth + 1 });
      } else if (entry.isFile()) out.push(full);
    }
  }
  return out;
}
async function captureScreenshot() {
  const primary = screen.getPrimaryDisplay();
  const scale = primary.scaleFactor || 1;
  const width = Math.min(1920, Math.round(primary.size.width * scale));
  const height = Math.min(1200, Math.round(primary.size.height * scale));
  let sources;
  try {
    sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } });
  } catch (err) {
    return { ok: false, error: 'Screenshot failed: ' + String(err && err.message || err) + screenshotHint() };
  }
  const source = sources.find((s) => String(s.display_id) === String(primary.id)) || sources[0];
  if (!source || !source.thumbnail || source.thumbnail.isEmpty()) {
    return { ok: false, error: 'The screenshot came back empty — MindLoom could not capture your screen.' + screenshotHint() };
  }
  let img = source.thumbnail;
  const size = img.getSize();
  if (size.width > 1600) img = img.resize({ width: 1600 });
  const jpeg = img.toJPEG(82);
  if (!jpeg || jpeg.length < 1000) {
    return { ok: false, error: 'The screenshot came back empty — MindLoom could not capture your screen.' + screenshotHint() };
  }
  return {
    ok: true,
    dataUrl: 'data:image/jpeg;base64,' + jpeg.toString('base64'),
    width: img.getSize().width, height: img.getSize().height,
    displays: screen.getAllDisplays().length
  };
}
function screenshotHint() {
  if (process.platform === 'darwin') {
    return ' On macOS, allow MindLoom in System Settings > Privacy & Security > Screen Recording, then restart MindLoom.';
  }
  if (process.platform === 'linux') {
    return ' On Linux this can happen on Wayland — try an X11 session, or attach a screenshot image manually instead.';
  }
  return '';
}
ipcMain.handle('agent:capture-screenshot', async () => captureScreenshot());
ipcMain.handle('agent:pick-folder', async () => {
  const res = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] });
  if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
  return { ok: true, path: res.filePaths[0] };
});
ipcMain.handle('agent:cancel', (_e, execId) => {
  const child = activeCommands.get(execId);
  if (child) { try { child.kill('SIGTERM'); } catch { /* already gone */ } return true; }
  return false;
});
ipcMain.handle('agent:execute', async (_e, req) => {
  const { execId, name, confirmed, overwriteConfirmed, projectFolder, allowedFolders, allowCommands } = req || {};
  const checked = validateToolArgs(name, req && req.args);
  if (!checked.ok) return { ok: false, error: checked.error };
  const args = checked.args;
  if (needsConfirm(name) && !confirmed) {
    return { ok: false, error: 'This action needs the user to confirm it in MindLoom first. It was not done.' };
  }
  const opts = { projectFolder, allowedFolders };
  const roots = agentRoots(opts);
  try {
    switch (name) {
      case 'get_system_info': {
        const cpus = os.cpus() || [];
        return { ok: true, result: {
          os: process.platform, release: os.release(), arch: os.arch(),
          cpu: cpus.length ? cpus[0].model : 'unknown', cpuCores: cpus.length,
          totalRamGB: Math.round(os.totalmem() / 1073741824 * 10) / 10,
          freeRamGB: Math.round(os.freemem() / 1073741824 * 10) / 10,
          uptimeHours: Math.round(os.uptime() / 360) / 10,
          dateTime: new Date().toString(),
          mindloomVersion: APP_VERSION
        } };
      }
      case 'search_files': {
        let searchRoots = roots;
        if (args.folder) {
          const folder = resolveAllowedPath(args.folder, opts, true);
          if (!folder) return { ok: false, error: 'That folder is not in the allowed folders. Allowed: Documents, Downloads, Desktop, the project folder and folders added in Settings > Agent.' };
          searchRoots = [folder];
        }
        const budget = { count: 6000 };
        const q = args.query.toLowerCase();
        const matches = [];
        for (const root of searchRoots) {
          if (!fs.existsSync(root)) continue;
          for (const file of walkFiles(root, 4, budget)) {
            if (path.basename(file).toLowerCase().includes(q)) {
              let size = 0;
              try { size = fs.statSync(file).size; } catch { /* ignore */ }
              matches.push({ path: file, size });
              if (matches.length >= 50) break;
            }
          }
          if (matches.length >= 50) break;
        }
        return { ok: true, result: { query: args.query, matches, truncated: matches.length >= 50 } };
      }
      case 'list_folder': {
        const folder = resolveAllowedPath(args.path, opts, true);
        if (!folder) return { ok: false, error: 'That folder is not in the allowed folders (Documents, Downloads, Desktop, project folder, or Settings > Agent folders).' };
        const stat = fs.statSync(folder);
        if (!stat.isDirectory()) return { ok: false, error: folder + ' is a file, not a folder.' };
        const entries = fs.readdirSync(folder, { withFileTypes: true }).slice(0, 200).map((e) => {
          let size = null;
          if (e.isFile()) { try { size = fs.statSync(path.join(folder, e.name)).size; } catch { /* ignore */ } }
          return { name: e.name, type: e.isDirectory() ? 'folder' : 'file', size };
        });
        return { ok: true, result: { folder, entries } };
      }
      case 'read_text_file': {
        const file = resolveAllowedPath(args.path, opts, true);
        if (!file) return { ok: false, error: 'That file is not in the allowed folders (Documents, Downloads, Desktop, project folder, or Settings > Agent folders).' };
        const stat = fs.statSync(file);
        if (!stat.isFile()) return { ok: false, error: file + ' is not a file.' };
        if (stat.size > 512 * 1024) return { ok: false, error: 'That file is too big to read here (' + Math.round(stat.size / 1024) + ' KB, limit 512 KB).' };
        const buf = fs.readFileSync(file);
        if (buf.includes(0)) return { ok: false, error: 'That looks like a binary file, not text — MindLoom will not read it as text.' };
        return { ok: true, result: { path: file, content: buf.toString('utf8').slice(0, 120000) } };
      }
      case 'search_code': {
        const base = args.folder ? resolveAllowedPath(args.folder, opts, true)
          : (projectFolder && fs.existsSync(projectFolder) ? fs.realpathSync(projectFolder) : null);
        if (!base) return { ok: false, error: 'No project folder is picked yet. Ask the user to pick a project folder in Agent mode, or search an allowed folder.' };
        if (!isPathAllowed(base, roots)) return { ok: false, error: 'That folder is not in the allowed folders.' };
        const budget = { count: 8000 };
        const matches = [];
        for (const file of walkFiles(base, 8, budget)) {
          if (matches.length >= 60) break;
          let stat;
          try { stat = fs.statSync(file); } catch { continue; }
          if (stat.size > 512 * 1024) continue;
          let text;
          try {
            const buf = fs.readFileSync(file);
            if (buf.includes(0)) continue;
            text = buf.toString('utf8');
          } catch { continue; }
          const lines = text.split('\n');
          for (let i = 0; i < lines.length && matches.length < 60; i++) {
            if (lines[i].includes(args.query)) {
              matches.push({ path: file, line: i + 1, text: lines[i].trim().slice(0, 240) });
            }
          }
        }
        return { ok: true, result: { query: args.query, folder: base, matches, truncated: matches.length >= 60 } };
      }
      case 'open_url': {
        await shell.openExternal(args.url);
        return { ok: true, result: { opened: args.url } };
      }
      case 'open_file_or_folder': {
        const target = resolveAllowedPath(args.path, opts, true);
        if (!target) return { ok: false, error: 'That path is not in the allowed folders.' };
        const err = await shell.openPath(target);
        if (err) return { ok: false, error: 'Could not open it: ' + err };
        return { ok: true, result: { opened: target } };
      }
      case 'open_app': {
        return await launchApp(args.app);
      }
      case 'write_text_file': {
        const file = resolveAllowedPath(args.path, opts, false);
        if (!file) return { ok: false, error: 'That path is not in the allowed folders (Documents, Downloads, Desktop, project folder, or Settings > Agent folders).' };
        if (fs.existsSync(file) && !overwriteConfirmed) {
          return { ok: false, needsOverwriteConfirm: true, path: file, error: 'That file already exists. Overwriting needs a second explicit confirmation.' };
        }
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, args.content, 'utf8');
        return { ok: true, result: { written: file, bytes: Buffer.byteLength(args.content) } };
      }
      case 'create_file': {
        const file = resolveAllowedPath(args.path, opts, false);
        if (!file) return { ok: false, error: 'That path is not in the allowed folders.' };
        if (fs.existsSync(file)) return { ok: false, error: 'That file already exists — use edit_file to change it, so nothing is silently overwritten.' };
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, args.content, 'utf8');
        return { ok: true, result: { created: file, bytes: Buffer.byteLength(args.content) } };
      }
      case 'create_folder': {
        const folder = resolveAllowedPath(args.path, opts, false);
        if (!folder) return { ok: false, error: 'That path is not in the allowed folders.' };
        if (fs.existsSync(folder)) return { ok: false, error: 'That folder already exists.' };
        fs.mkdirSync(folder, { recursive: true });
        return { ok: true, result: { created: folder } };
      }
      case 'edit_file': {
        const file = resolveAllowedPath(args.path, opts, true);
        if (!file) return { ok: false, error: 'That file is not in the allowed folders.' };
        const before = fs.readFileSync(file, 'utf8');
        let after;
        if (typeof args.content === 'string') {
          after = args.content;
        } else {
          const occurrences = before.split(args.oldText).length - 1;
          if (occurrences === 0) return { ok: false, error: 'The exact text to replace was not found in ' + file + '. Read the file first and copy the text exactly.' };
          if (occurrences > 1) return { ok: false, error: 'That exact text appears ' + occurrences + ' times in ' + file + ' — include more surrounding text so it matches exactly once.' };
          after = before.replace(args.oldText, args.newText);
        }
        // The renderer confirmed with this same diff; recompute guardedly.
        const diff = makeDiff(before, after);
        fs.writeFileSync(file, after, 'utf8');
        return { ok: true, result: { edited: file, diff: diff.slice(0, 4000) } };
      }
      case 'run_command': {
        if (allowCommands === false) {
          return { ok: false, error: 'Running commands is turned off in Settings > Agent, so the command was not run.' };
        }
        if (!projectFolder || !fs.existsSync(projectFolder)) {
          return { ok: false, error: 'No project folder is picked. Commands only run inside the picked project folder — ask the user to pick one in Agent mode.' };
        }
        const cwd = fs.realpathSync(projectFolder);
        return await runCommand(execId, args.command, cwd);
      }
      case 'git_status':
      case 'git_diff': {
        if (!projectFolder || !fs.existsSync(projectFolder)) {
          return { ok: false, error: 'No project folder is picked yet.' };
        }
        const cwd = fs.realpathSync(projectFolder);
        if (!fs.existsSync(path.join(cwd, '.git'))) {
          return { ok: false, error: 'The project folder is not a git repository (no .git folder), so git has nothing to report.' };
        }
        const gitArgs = name === 'git_status'
          ? ['status', '--short', '--branch']
          : ['diff', '--stat', ...(args.path ? ['--', args.path] : [])];
        const diffArgs = name === 'git_diff' ? ['diff', ...(args.path ? ['--', args.path] : [])] : null;
        const stat = await execFileText('git', gitArgs, cwd, 30000);
        if (!stat.ok) return { ok: false, error: 'git failed: ' + stat.output.slice(0, 500) };
        let output = stat.output;
        if (diffArgs) {
          const full = await execFileText('git', diffArgs, cwd, 30000);
          if (full.ok) output = (output ? output + '\n' : '') + full.output.slice(0, 16000);
        }
        return { ok: true, result: { folder: cwd, output: output || '(no changes)' } };
      }
      case 'copy_to_clipboard': {
        clipboard.writeText(args.text);
        return { ok: true, result: { copied: args.text.length + ' characters' } };
      }
      case 'take_screenshot': {
        const shot = await captureScreenshot();
        if (!shot.ok) return shot;
        return { ok: true, result: { screenshot: 'Captured the primary display (' + shot.width + 'x' + shot.height + '). The image is attached for you to look at.' }, imageDataUrl: shot.dataUrl };
      }
      case 'browser_open':
      case 'browser_read':
      case 'browser_click':
      case 'browser_type':
      case 'browser_scroll':
      case 'browser_screenshot':
      case 'browser_back':
      case 'browser_forward': {
        if (req.agentBrowserEnabled === false) {
          return { ok: false, error: 'Agent browsing is turned off in Settings > Browser, so the browser tool was not used.' };
        }
        return await browserTool(name, args, req.confirmedAction === true);
      }
      default:
        return { ok: false, error: 'Unknown tool.' };
    }
  } catch (err) {
    return { ok: false, error: String(err && err.message || err).slice(0, 500) };
  }
});
// Preview an edit (diff) without applying it, for the confirmation modal.
ipcMain.handle('agent:preview-edit', async (_e, req) => {
  const { args, projectFolder, allowedFolders } = req || {};
  const checked = validateToolArgs('edit_file', args);
  if (!checked.ok) return { ok: false, error: checked.error };
  const file = resolveAllowedPath(checked.args.path, { projectFolder, allowedFolders }, true);
  if (!file) return { ok: false, error: 'That file is not in the allowed folders.' };
  try {
    const before = fs.readFileSync(file, 'utf8');
    let after;
    if (typeof checked.args.content === 'string') after = checked.args.content;
    else {
      const occurrences = before.split(checked.args.oldText).length - 1;
      if (occurrences !== 1) {
        return { ok: false, error: occurrences === 0
          ? 'The exact text to replace was not found in ' + file + '.'
          : 'That exact text appears ' + occurrences + ' times — it must match exactly once.' };
      }
      after = before.replace(checked.args.oldText, checked.args.newText);
    }
    return { ok: true, path: file, diff: makeDiff(before, after) };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});
function launchApp(appName) {
  return new Promise((resolve) => {
    let cmd, cmdArgs;
    if (process.platform === 'darwin') { cmd = 'open'; cmdArgs = ['-a', appName]; }
    else if (process.platform === 'win32') { cmd = /\.(exe|bat|cmd)$/i.test(appName) ? appName : appName + '.exe'; cmdArgs = []; }
    else { cmd = appName.toLowerCase().replace(/\s+/g, '-'); cmdArgs = []; }
    let settled = false;
    const done = (result) => { if (!settled) { settled = true; resolve(result); } };
    try {
      const child = spawn(cmd, cmdArgs, { detached: true, stdio: 'ignore', windowsHide: false });
      child.on('error', (err) => done({ ok: false, error: 'Could not launch "' + appName + '": ' + err.message + '. Check the app name is installed.' }));
      child.unref();
      setTimeout(() => done({ ok: true, result: { launched: appName } }), 700);
    } catch (err) {
      done({ ok: false, error: 'Could not launch "' + appName + '": ' + String(err && err.message || err) });
    }
  });
}
function execFileText(cmd, args, cwd, timeoutMs) {
  return new Promise((resolve) => {
    const { execFile } = require('child_process');
    execFile(cmd, args, { cwd, timeout: timeoutMs, maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      const output = [stdout, stderr].filter(Boolean).join('\n').trim();
      resolve({ ok: !err, output: output || (err ? err.message : '') });
    });
  });
}
function runCommand(execId, command, cwd) {
  return new Promise((resolve) => {
    let output = '';
    let settled = false;
    const child = spawn(command, {
      cwd, shell: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      env: { ...process.env, CI: '1' }
    });
    if (execId) activeCommands.set(execId, child);
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch { /* gone */ }
      finish({ ok: false, error: 'Command timed out after 120 seconds and was stopped.\nOutput so far:\n' + output.slice(-6000) });
    }, 120000);
    const onData = (chunk) => {
      output += chunk.toString();
      if (output.length > 60000) output = output.slice(-60000);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => finish({ ok: false, error: 'Could not run the command: ' + err.message }));
    child.on('close', (code, signal) => {
      const trimmed = output.trim().slice(-16000);
      if (signal) finish({ ok: false, error: 'Command was stopped (' + signal + ').\n' + trimmed, result: { command, cwd, exitCode: code, output: trimmed } });
      else finish({ ok: true, result: { command, cwd, exitCode: code, output: trimmed || '(no output)' } });
    });
    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (execId) activeCommands.delete(execId);
      resolve(result);
    }
  });
}

// ---- Built-in browser (isolated partition, no preload/node in web content) ----
const BROWSER_PARTITION = 'persist:mindloom-browser';
const browserTabs = new Map(); // id -> WebContentsView
let activeBrowserTabId = null;
let browserPanelVisible = false;
let browserBounds = { x: 0, y: 0, width: 480, height: 700 };
let browserSessionReady = false;
function browserState() {
  const tabs = [...browserTabs.entries()].map(([id, view]) => {
    const wc = view.webContents;
    let canBack = false; let canForward = false;
    try {
      canBack = wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack();
      canForward = wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward();
    } catch { /* older electron */ }
    return {
      id,
      title: wc.getTitle() || 'New tab',
      url: wc.getURL() || 'about:blank',
      loading: wc.isLoading(),
      canBack, canForward
    };
  });
  return { tabs, activeId: activeBrowserTabId, visible: browserPanelVisible };
}
function sendBrowserState() { send('browser:state', browserState()); }
function layoutBrowserViews() {
  for (const [id, view] of browserTabs) {
    const show = browserPanelVisible && id === activeBrowserTabId;
    view.setVisible(show);
    if (show) view.setBounds(browserBounds);
  }
}
function ensureBrowserSession() {
  if (browserSessionReady) return;
  browserSessionReady = true;
  const ses = session.fromPartition(BROWSER_PARTITION);
  ses.on('will-download', async (_e, item) => {
    item.pause();
    const filename = item.getFilename() || 'download';
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Save download from the MindLoom browser?',
      defaultPath: path.join(app.getPath('downloads'), filename)
    });
    if (res.canceled || !res.filePath) {
      item.cancel();
      send('browser:notice', { message: 'Download canceled — nothing was saved.' });
      return;
    }
    item.setSavePath(res.filePath);
    item.resume();
    item.once('done', (_ev, state) => {
      send('browser:notice', { message: state === 'completed' ? 'Download saved to ' + res.filePath : 'Download ' + state + '.' });
    });
  });
}
function createBrowserTab(url) {
  ensureBrowserSession();
  const view = new WebContentsView({
    webPreferences: {
      partition: BROWSER_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  const id = 'tab-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  browserTabs.set(id, view);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.contentView.addChildView(view);
  const wc = view.webContents;
  wc.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target)) {
      createBrowserTab(target);
      send('browser:notice', { message: 'Opened the popup in a new MindLoom browser tab.' });
    } else {
      send('browser:notice', { message: 'Blocked a popup with an unsafe address.' });
    }
    return { action: 'deny' };
  });
  const guardNav = (e, target) => {
    if (!/^https?:\/\//i.test(target) && !/^about:blank$/i.test(target)) {
      e.preventDefault();
      send('browser:notice', { message: 'Blocked navigation to an unsafe address (only http/https pages open in the MindLoom browser).' });
    }
  };
  wc.on('will-navigate', guardNav);
  wc.on('will-redirect', guardNav);
  for (const ev of ['did-start-loading', 'did-stop-loading', 'page-title-updated', 'did-navigate', 'did-navigate-in-page', 'did-finish-load']) {
    wc.on(ev, () => sendBrowserState());
  }
  wc.on('did-fail-load', (_e, code, desc, failedUrl, isMainFrame) => {
    if (isMainFrame && code !== -3) {
      send('browser:notice', { message: 'Page failed to load: ' + desc + ' (' + failedUrl + ')' });
    }
    sendBrowserState();
  });
  activeBrowserTabId = id;
  layoutBrowserViews();
  wc.loadURL(url || 'about:blank').catch(() => { /* did-fail-load reports */ });
  sendBrowserState();
  return id;
}
function activeBrowserView() {
  if (activeBrowserTabId && browserTabs.has(activeBrowserTabId)) return browserTabs.get(activeBrowserTabId);
  const id = createBrowserTab('about:blank');
  return browserTabs.get(id);
}
ipcMain.handle('browser:show', (_e, opts) => {
  browserPanelVisible = true;
  if (!browserTabs.size) createBrowserTab((opts && opts.url) || 'about:blank');
  layoutBrowserViews();
  sendBrowserState();
  return browserState();
});
ipcMain.handle('browser:hide', () => {
  browserPanelVisible = false;
  layoutBrowserViews();
  sendBrowserState();
  return browserState();
});
ipcMain.handle('browser:set-bounds', (_e, bounds) => {
  if (bounds && bounds.width > 50 && bounds.height > 50) {
    browserBounds = {
      x: Math.round(bounds.x), y: Math.round(bounds.y),
      width: Math.round(bounds.width), height: Math.round(bounds.height)
    };
  }
  layoutBrowserViews();
  return true;
});
ipcMain.handle('browser:navigate', (_e, { input, engine }) => {
  const norm = normalizeAddressInput(input, engine);
  if (!norm.ok) return norm;
  browserPanelVisible = true;
  const view = activeBrowserView();
  layoutBrowserViews();
  view.webContents.loadURL(norm.url).catch(() => { /* reported via did-fail-load */ });
  sendBrowserState();
  return { ok: true, url: norm.url, isSearch: norm.isSearch };
});
ipcMain.handle('browser:new-tab', (_e, { url } = {}) => {
  browserPanelVisible = true;
  if (url) {
    const check = validateAgentUrl(url);
    if (!check.ok) return check;
    createBrowserTab(check.url);
  } else createBrowserTab('about:blank');
  layoutBrowserViews();
  return { ok: true, state: browserState() };
});
ipcMain.handle('browser:close-tab', (_e, id) => {
  const view = browserTabs.get(id);
  if (view) {
    browserTabs.delete(id);
    try { mainWindow.contentView.removeChildView(view); } catch { /* gone */ }
    try { view.webContents.close(); } catch { /* gone */ }
  }
  if (activeBrowserTabId === id) {
    activeBrowserTabId = browserTabs.size ? [...browserTabs.keys()][browserTabs.size - 1] : null;
  }
  if (!browserTabs.size) browserPanelVisible = false;
  layoutBrowserViews();
  sendBrowserState();
  return browserState();
});
ipcMain.handle('browser:activate-tab', (_e, id) => {
  if (browserTabs.has(id)) activeBrowserTabId = id;
  browserPanelVisible = true;
  layoutBrowserViews();
  sendBrowserState();
  return browserState();
});
ipcMain.handle('browser:nav-action', (_e, action) => {
  const wc = activeBrowserView().webContents;
  try {
    if (action === 'back') (wc.navigationHistory ? wc.navigationHistory.goBack() : wc.goBack());
    else if (action === 'forward') (wc.navigationHistory ? wc.navigationHistory.goForward() : wc.goForward());
    else if (action === 'reload') wc.reload();
    else if (action === 'stop') wc.stop();
  } catch { /* no history */ }
  sendBrowserState();
  return browserState();
});
ipcMain.handle('browser:open-system', async () => {
  const url = activeBrowserView().webContents.getURL();
  if (/^https?:\/\//i.test(url)) { await shell.openExternal(url); return { ok: true }; }
  return { ok: false, error: 'Nothing to open in the system browser yet.' };
});
ipcMain.handle('browser:clear-data', async () => {
  const ses = session.fromPartition(BROWSER_PARTITION);
  await ses.clearStorageData();
  await ses.clearCache();
  return { ok: true };
});
async function readBrowserPage() {
  const wc = activeBrowserView().webContents;
  const data = await wc.executeJavaScript(`(() => {
    const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
    const main = document.querySelector('main, article') || document.body;
    const text = clean(main ? main.innerText : '').slice(0, 12000);
    const links = [...document.querySelectorAll('a[href]')].slice(0, 80).map((a, i) => ({
      index: i, text: clean(a.innerText || a.getAttribute('aria-label') || '').slice(0, 120), url: a.href
    })).filter(l => /^https?:/.test(l.url));
    const fields = [...document.querySelectorAll('input, textarea, select')].slice(0, 40).map((el) => {
      let label = '';
      if (el.id) { const lab = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (lab) label = clean(lab.innerText); }
      if (!label && el.closest('label')) label = clean(el.closest('label').innerText);
      return {
        type: (el.getAttribute('type') || el.tagName).toLowerCase(),
        name: el.getAttribute('name') || '', id: el.id || '',
        placeholder: el.getAttribute('placeholder') || '',
        label: label.slice(0, 120),
        autocomplete: el.getAttribute('autocomplete') || ''
      };
    });
    return { title: document.title || '', url: location.href, text, links, fields };
  })()`, true);
  return data;
}
ipcMain.handle('browser:read', async () => {
  try { return { ok: true, page: await readBrowserPage() }; }
  catch (err) { return { ok: false, error: 'Could not read this page: ' + String(err && err.message || err) }; }
});
const SUBMIT_LIKE_RE = /^(buy|checkout|pay|purchase|place order|order now|sign in|log in|login|submit|confirm|continue to payment)/i;
async function browserTool(name, args, confirmedAction) {
  const view = activeBrowserView();
  const wc = view.webContents;
  const waitLoad = async () => {
    for (let i = 0; i < 40 && wc.isLoading(); i++) await new Promise((r) => setTimeout(r, 250));
    await new Promise((r) => setTimeout(r, 350));
  };
  switch (name) {
    case 'browser_open': {
      const check = validateAgentUrl(args.url);
      if (!check.ok) return check;
      browserPanelVisible = true;
      layoutBrowserViews();
      await wc.loadURL(check.url).catch((err) => { throw new Error('Page failed to load: ' + err.message); });
      await waitLoad();
      sendBrowserState();
      return { ok: true, result: { opened: wc.getURL(), title: wc.getTitle() } };
    }
    case 'browser_read': {
      await waitLoad();
      const page = await readBrowserPage();
      return { ok: true, result: page };
    }
    case 'browser_click': {
      const probe = await wc.executeJavaScript(`(() => {
        const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
        const wantedText = ${JSON.stringify(String(args.text || '').toLowerCase())};
        const wantedIndex = ${args.index === undefined ? 'null' : Number(args.index)};
        let el = null;
        if (wantedIndex !== null) {
          el = [...document.querySelectorAll('a[href]')][wantedIndex] || null;
        }
        if (!el && wantedText) {
          const candidates = [...document.querySelectorAll('a[href], button, [role="button"], input[type="submit"], input[type="button"]')];
          el = candidates.find(c => clean(c.innerText || c.value || c.getAttribute('aria-label')).toLowerCase() === wantedText)
            || candidates.find(c => clean(c.innerText || c.value || c.getAttribute('aria-label')).toLowerCase().includes(wantedText));
        }
        if (!el) return { found: false };
        const text = clean(el.innerText || el.value || el.getAttribute('aria-label') || '').slice(0, 120);
        const type = (el.getAttribute('type') || '').toLowerCase();
        const inForm = !!el.closest('form');
        window.__mindloomClickTarget = el;
        return { found: true, text, href: el.href || '', type, inForm, tag: el.tagName.toLowerCase() };
      })()`, true);
      if (!probe.found) return { ok: false, error: 'Could not find that link/button on the page. Use browser_read first to see what is there.' };
      const submitLike = probe.type === 'submit' || (probe.inForm && probe.tag === 'button') || SUBMIT_LIKE_RE.test(probe.text || '');
      if (submitLike && !confirmedAction) {
        return {
          ok: false, needsActionConfirm: true,
          description: 'The AI wants to click "' + (probe.text || probe.href) + '" on ' + wc.getURL() +
            '.\n\nThis looks like it submits a form, signs in, or buys/pays. Confirm only if that is what you want. ' +
            'MindLoom never enters passwords, codes or payment details for you.'
        };
      }
      await wc.executeJavaScript('window.__mindloomClickTarget && window.__mindloomClickTarget.click()', true);
      await waitLoad();
      sendBrowserState();
      return { ok: true, result: { clicked: probe.text || probe.href, nowAt: wc.getURL(), title: wc.getTitle() } };
    }
    case 'browser_type': {
      const probe = await wc.executeJavaScript(`(() => {
        const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim().toLowerCase();
        const wanted = ${JSON.stringify(String(args.field || '').toLowerCase())};
        const fields = [...document.querySelectorAll('input, textarea, [contenteditable="true"]')];
        const describe = (el) => {
          let label = '';
          if (el.id) { const lab = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (lab) label = lab.innerText; }
          if (!label && el.closest('label')) label = el.closest('label').innerText;
          return {
            type: (el.getAttribute('type') || el.tagName).toLowerCase(),
            name: el.getAttribute('name') || '', id: el.id || '',
            placeholder: el.getAttribute('placeholder') || '',
            label: clean(label), autocomplete: el.getAttribute('autocomplete') || ''
          };
        };
        const el = fields.find(f => {
          const d = describe(f);
          return [d.label, d.placeholder.toLowerCase(), d.name.toLowerCase(), d.id.toLowerCase()].some(v => v && (v === wanted || v.includes(wanted)));
        });
        if (!el) return { found: false };
        window.__mindloomTypeTarget = el;
        return { found: true, field: describe(el), inForm: !!el.closest('form') };
      })()`, true);
      if (!probe.found) return { ok: false, error: 'Could not find a field matching "' + args.field + '". Use browser_read to see the fields on this page.' };
      if (isSensitiveField(probe.field)) {
        return { ok: false, error: 'Refused: that is a password/code/payment field. The AI never types those — please enter it yourself in the browser panel, then tell the AI to continue.' };
      }
      if (args.submit && !confirmedAction) {
        return {
          ok: false, needsActionConfirm: true,
          description: 'The AI wants to type into "' + (probe.field.label || probe.field.placeholder || probe.field.name) +
            '" on ' + wc.getURL() + ' and submit the form:\n\n' + String(args.text).slice(0, 300)
        };
      }
      await wc.executeJavaScript(`(() => {
        const el = window.__mindloomTypeTarget;
        if (!el) return false;
        el.focus();
        if (el.isContentEditable) { el.textContent = ${JSON.stringify(String(args.text))}; }
        else {
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
          setter.call(el, ${JSON.stringify(String(args.text))});
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`, true);
      if (args.submit) {
        await wc.executeJavaScript(`(() => {
          const el = window.__mindloomTypeTarget;
          const form = el && el.closest('form');
          if (form) { if (form.requestSubmit) form.requestSubmit(); else form.submit(); return 'form'; }
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          return 'enter';
        })()`, true);
        await waitLoad();
      }
      sendBrowserState();
      return { ok: true, result: { typedInto: probe.field.label || probe.field.placeholder || probe.field.name, submitted: !!args.submit, nowAt: wc.getURL(), title: wc.getTitle() } };
    }
    case 'browser_scroll': {
      await wc.executeJavaScript('window.scrollBy(0, ' + (args.direction === 'up' ? '-700' : '700') + ')', true);
      await new Promise((r) => setTimeout(r, 300));
      return { ok: true, result: { scrolled: args.direction, url: wc.getURL() } };
    }
    case 'browser_screenshot': {
      const img = await wc.capturePage();
      if (!img || img.isEmpty()) return { ok: false, error: 'The page screenshot came back empty.' };
      let shot = img;
      if (shot.getSize().width > 1400) shot = shot.resize({ width: 1400 });
      return {
        ok: true,
        result: { screenshot: 'Captured the browser page "' + wc.getTitle() + '" (' + wc.getURL() + '). The image is attached for you to look at.' },
        imageDataUrl: 'data:image/jpeg;base64,' + shot.toJPEG(82).toString('base64')
      };
    }
    case 'browser_back':
    case 'browser_forward': {
      try {
        if (name === 'browser_back') (wc.navigationHistory ? wc.navigationHistory.goBack() : wc.goBack());
        else (wc.navigationHistory ? wc.navigationHistory.goForward() : wc.goForward());
      } catch { /* no history */ }
      await waitLoad();
      sendBrowserState();
      return { ok: true, result: { nowAt: wc.getURL(), title: wc.getTitle() } };
    }
    default:
      return { ok: false, error: 'Unknown browser tool.' };
  }
}

// ---- Connectors (token APIs) + custom MCP servers -----------------------------
const connectorClient = createConnectorClient((url, opts) => externalFetch(url, opts, 60000));
ipcMain.handle('connectors:test', async (_e, req) => {
  const { id, token, baseUrl } = req || {};
  return connectorClient.testConnector(id, { token, baseUrl });
});
ipcMain.handle('connectors:tool', async (_e, req) => {
  const { id, token, baseUrl, name, args } = req || {};
  return connectorClient.runConnectorTool(id, { token, baseUrl }, name, args || {});
});
// Google connectors: OAuth loopback with the user's own client ID/secret.
const googleClient = createGoogleClient((url, opts) => externalFetch(url, opts, 60000));
function cleanGoogleCfg(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  return {
    clientId: str(c.clientId, 300).trim(), clientSecret: str(c.clientSecret, 300),
    accessToken: str(c.accessToken, 2000), refreshToken: str(c.refreshToken, 2000),
    expiresAt: Number(c.expiresAt) || 0
  };
}
ipcMain.handle('google:connect', async (_e, req) => {
  const { serviceId, clientId, clientSecret } = req || {};
  return googleClient.connect({
    serviceId: String(serviceId || ''),
    clientId: String(clientId || '').slice(0, 300),
    clientSecret: String(clientSecret || '').slice(0, 300),
    openExternal: (url) => shell.openExternal(url)
  });
});
ipcMain.handle('google:test', async (_e, req) => {
  return googleClient.testService(String((req && req.serviceId) || ''), cleanGoogleCfg(req && req.cfg));
});
ipcMain.handle('google:tool', async (_e, req) => {
  const { serviceId, cfg, name, args } = req || {};
  return googleClient.runTool(String(serviceId || ''), cleanGoogleCfg(cfg), String(name || ''), args || {});
});
// Roblox Studio preset: resolve the official per-OS MCP launch command here so
// %LOCALAPPDATA% expands to the real path. Never fakes availability.
ipcMain.handle('connectors:roblox-preset', () => {
  const preset = robloxPresetCommand(process.platform, process.env);
  let fileExists = null;
  if (preset.available && process.platform === 'win32') {
    fileExists = fs.existsSync(preset.args[1]);
  } else if (preset.available && process.platform === 'darwin') {
    fileExists = fs.existsSync(preset.command);
  }
  return { ...preset, platform: process.platform, fileExists, steps: ROBLOX_PRESET.steps, name: ROBLOX_PRESET.name };
});

const mcpClients = new Map(); // serverId -> McpStdioClient
function cleanMcpServer(raw) {
  const list = validateMcpServers([raw]);
  return list.length ? list[0] : null;
}
function mcpClientFor(server) {
  let client = mcpClients.get(server.id);
  const key = JSON.stringify([server.command, server.args, server.env]);
  if (client && client._mindloomKey !== key) { client.stop(); mcpClients.delete(server.id); client = null; }
  if (!client) {
    client = new McpStdioClient(server);
    client._mindloomKey = key;
    mcpClients.set(server.id, client);
  }
  return client;
}
function mcpFriendlyError(server, err) {
  let msg = String(err && err.message || err);
  if (server && server.preset === 'roblox-studio') {
    msg += ' Roblox Studio must be open with its MCP server enabled: Assistant > … > Manage MCP Servers > turn on "Enable Studio as MCP server", keep Studio open, then Test again.';
  }
  return msg;
}
async function mcpListTools(server) {
  if (server.type === 'http') {
    if (!server.url) throw new Error('This MCP server has no URL yet.');
    await mcpHttpRequest(server, (u, o) => externalFetch(u, o, 60000), 'initialize', {
      protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'MindLoom', version: APP_VERSION }
    }).catch(() => null); // some HTTP servers skip initialize; tools/list is the real test
    const result = await mcpHttpRequest(server, (u, o) => externalFetch(u, o, 60000), 'tools/list', {});
    return Array.isArray(result && result.tools) ? result.tools : [];
  }
  if (!server.command) throw new Error('This MCP server has no command yet.');
  return mcpClientFor(server).listTools();
}
ipcMain.handle('mcp:list-tools', async (_e, raw) => {
  const server = cleanMcpServer(raw);
  if (!server) return { ok: false, error: 'That MCP server setup is not valid.' };
  try {
    const tools = await mcpListTools(server);
    return { ok: true, tools: tools.map((t) => ({
      name: String(t.name || ''), description: String(t.description || '').slice(0, 500),
      inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} }
    })).filter((t) => t.name) };
  } catch (err) {
    return { ok: false, error: mcpFriendlyError(server, err) };
  }
});
ipcMain.handle('mcp:call-tool', async (_e, req) => {
  const server = cleanMcpServer(req && req.server);
  if (!server) return { ok: false, error: 'That MCP server setup is not valid.' };
  const toolName = String((req && req.toolName) || '');
  if (!toolName) return { ok: false, error: 'No MCP tool name given.' };
  try {
    let result;
    if (server.type === 'http') {
      result = await mcpHttpRequest(server, (u, o) => externalFetch(u, o, 120000), 'tools/call',
        { name: toolName, arguments: (req && req.args) || {} });
    } else {
      result = await mcpClientFor(server).callTool(toolName, (req && req.args) || {});
    }
    const text = mcpResultToText(result);
    if (result && result.isError) return { ok: false, error: text };
    return { ok: true, result: text };
  } catch (err) {
    return { ok: false, error: mcpFriendlyError(server, err) };
  }
});
ipcMain.handle('mcp:stop', (_e, serverId) => {
  const client = mcpClients.get(String(serverId || ''));
  if (client) { client.stop(); mcpClients.delete(String(serverId)); }
  return { ok: true };
});
ipcMain.handle('mcp:restart', async (_e, raw) => {
  const server = cleanMcpServer(raw);
  if (!server) return { ok: false, error: 'That MCP server setup is not valid.' };
  const old = mcpClients.get(server.id);
  if (old) { old.stop(); mcpClients.delete(server.id); }
  try {
    const tools = await mcpListTools(server);
    return { ok: true, tools: tools.map((t) => ({
      name: String(t.name || ''), description: String(t.description || '').slice(0, 500),
      inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} }
    })).filter((t) => t.name) };
  } catch (err) {
    return { ok: false, error: mcpFriendlyError(server, err) };
  }
});
app.on('before-quit', () => {
  for (const client of mcpClients.values()) { try { client.stop(); } catch { /* gone */ } }
  mcpClients.clear();
});
