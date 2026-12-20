'use strict';
/* Google connectors backend: real OAuth 2.0 loopback flow with the user's
   own Google Cloud client ID/secret, token refresh, and Gmail/Drive/Calendar
   API calls. Fetch + browser-open are injected so tests can mock the network.
   Tokens are never logged and only sent to Google. */
const http = require('http');
const crypto = require('crypto');
const {
  GOOGLE_SCOPES, buildGoogleAuthUrl, parseOAuthRedirect, parseTokenResponse,
  tokenNeedsRefresh, gmailSearchUrl, parseGmailMessage, buildGmailSendRaw,
  driveSearchUrl, parseDriveFiles, driveReadPlan, calendarListUrl,
  parseCalendarEvents, buildCalendarEvent
} = require('../shared/google');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';

function createGoogleClient(fetchFn) {
  const doFetch = fetchFn || ((url, opts) => fetch(url, opts));
  async function callJson(url, opts) {
    const res = await doFetch(url, opts || {});
    const text = await res.text().catch(() => '');
    let data = null;
    try { data = JSON.parse(text); } catch { /* non-JSON */ }
    return { status: res.status, ok: res.ok, data, text };
  }
  function googleError(service, r) {
    const detail = r.data && r.data.error && (r.data.error.message || r.data.error);
    if (r.status === 401) return service + ' sign-in expired or was revoked. Reconnect it in Settings → Connectors.' + (detail ? ' ' + detail : '');
    if (r.status === 403) return service + ' refused (HTTP 403). Check the API is enabled in your Google Cloud project and the account has access.' + (detail ? ' ' + String(detail).slice(0, 240) : '');
    return service + ' error (HTTP ' + r.status + ').' + (detail ? ' ' + String(detail).slice(0, 240) : '');
  }

  async function exchangeCode({ clientId, clientSecret, code, redirectUri }) {
    const body = new URLSearchParams({
      code, client_id: clientId, client_secret: clientSecret,
      redirect_uri: redirectUri, grant_type: 'authorization_code'
    });
    const r = await callJson(TOKEN_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString()
    });
    if (!r.ok && !(r.data && r.data.access_token)) {
      const parsed = parseTokenResponse(r.data || { error: 'HTTP ' + r.status });
      return { ok: false, error: parsed.error || googleError('Google', r) };
    }
    return parseTokenResponse(r.data);
  }
  async function refreshTokens(cfg) {
    const body = new URLSearchParams({
      refresh_token: cfg.refreshToken, client_id: cfg.clientId,
      client_secret: cfg.clientSecret, grant_type: 'refresh_token'
    });
    const r = await callJson(TOKEN_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString()
    });
    const parsed = parseTokenResponse(r.data);
    if (!parsed.ok) return parsed;
    // Google usually does not return a new refresh token on refresh.
    if (!parsed.refreshToken) parsed.refreshToken = cfg.refreshToken;
    return parsed;
  }
  // Ensure a fresh access token; returns {ok, cfg, refreshed} where cfg may
  // carry new tokens the renderer must persist.
  async function ensureFresh(cfg) {
    if (!cfg || !cfg.refreshToken) return { ok: false, error: 'Not connected yet. Connect it in Settings → Connectors first.' };
    if (!tokenNeedsRefresh(cfg)) return { ok: true, cfg, refreshed: false };
    const parsed = await refreshTokens(cfg);
    if (!parsed.ok) return { ok: false, error: 'Google token refresh failed: ' + parsed.error + ' Reconnect in Settings → Connectors.' };
    return {
      ok: true, refreshed: true,
      cfg: { ...cfg, accessToken: parsed.accessToken, refreshToken: parsed.refreshToken, expiresAt: parsed.expiresAt }
    };
  }
  function authHeaders(cfg) { return { Authorization: 'Bearer ' + cfg.accessToken }; }

  async function accountLabel(cfg) {
    // Gmail profile / Calendar list both identify the account; Gmail is the
    // most direct. Failure is non-fatal (label stays blank, never faked).
    const r = await callJson('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: authHeaders(cfg) });
    if (r.ok && r.data && r.data.emailAddress) return r.data.emailAddress;
    const c = await callJson('https://www.googleapis.com/calendar/v3/calendars/primary', { headers: authHeaders(cfg) });
    if (c.ok && c.data && c.data.id) return c.data.id;
    return '';
  }

  async function runTool(serviceId, rawCfg, name, args) {
    const fresh = await ensureFresh(rawCfg || {});
    if (!fresh.ok) return fresh;
    const cfg = fresh.cfg;
    const done = (result) => ({ ok: true, result, tokens: fresh.refreshed ? tokenPatch(cfg) : undefined });
    const fail = (error) => ({ ok: false, error, tokens: fresh.refreshed ? tokenPatch(cfg) : undefined });
    try {
      if (name === 'gmail_search') {
        const list = await callJson(gmailSearchUrl(args.query, args.maxResults), { headers: authHeaders(cfg) });
        if (!list.ok) return fail(googleError('Gmail', list));
        const ids = ((list.data && list.data.messages) || []).map((m) => m.id).slice(0, 10);
        const messages = [];
        for (const id of ids) {
          const r = await callJson('https://gmail.googleapis.com/gmail/v1/users/me/messages/' + encodeURIComponent(id) +
            '?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date', { headers: authHeaders(cfg) });
          if (r.ok) { const m = parseGmailMessage(r.data); if (m) messages.push({ id: m.id, from: m.from, subject: m.subject, date: m.date, snippet: m.snippet }); }
        }
        return done({ messages });
      }
      if (name === 'gmail_read') {
        const id = encodeURIComponent(String(args.id || ''));
        if (!id) return fail('gmail_read needs a message id from gmail_search.');
        const r = await callJson('https://gmail.googleapis.com/gmail/v1/users/me/messages/' + id + '?format=full', { headers: authHeaders(cfg) });
        if (!r.ok) return fail(googleError('Gmail', r));
        const m = parseGmailMessage(r.data);
        return m ? done(m) : fail('Gmail returned a message MindLoom could not read.');
      }
      if (name === 'gmail_send') {
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(args.to || '').trim())) return fail('gmail_send needs a valid recipient email address.');
        const r = await callJson('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
          method: 'POST',
          headers: { ...authHeaders(cfg), 'Content-Type': 'application/json' },
          body: JSON.stringify({ raw: buildGmailSendRaw(args) })
        });
        if (!r.ok) return fail(googleError('Gmail', r));
        return done({ sent: true, id: r.data && r.data.id, to: args.to, subject: args.subject });
      }
      if (name === 'drive_search') {
        const r = await callJson(driveSearchUrl(args.query), { headers: authHeaders(cfg) });
        if (!r.ok) return fail(googleError('Google Drive', r));
        return done({ files: parseDriveFiles(r.data) });
      }
      if (name === 'drive_read') {
        const id = encodeURIComponent(String(args.id || ''));
        if (!id) return fail('drive_read needs a file id from drive_search.');
        const meta = await callJson('https://www.googleapis.com/drive/v3/files/' + id +
          '?fields=' + encodeURIComponent('id,name,mimeType,modifiedTime,size,webViewLink'), { headers: authHeaders(cfg) });
        if (!meta.ok) return fail(googleError('Google Drive', meta));
        const plan = driveReadPlan(meta.data);
        if (plan.kind === 'unsupported') return fail(plan.reason);
        const url = plan.kind === 'export'
          ? 'https://www.googleapis.com/drive/v3/files/' + id + '/export?mimeType=' + encodeURIComponent(plan.mimeType)
          : 'https://www.googleapis.com/drive/v3/files/' + id + '?alt=media';
        const res = await doFetch(url, { headers: authHeaders(cfg) });
        const text = await res.text().catch(() => '');
        if (!res.ok) return fail(googleError('Google Drive', { status: res.status, data: null, text }));
        return done({ id: meta.data.id, name: meta.data.name, mimeType: meta.data.mimeType, text: text.slice(0, 60000) });
      }
      if (name === 'calendar_list_events') {
        const r = await callJson(calendarListUrl(args.days), { headers: authHeaders(cfg) });
        if (!r.ok) return fail(googleError('Google Calendar', r));
        return done({ events: parseCalendarEvents(r.data) });
      }
      if (name === 'calendar_create_event') {
        const event = buildCalendarEvent({ ...args, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
        if (!event.summary || !event.start.dateTime || !event.end.dateTime) {
          return fail('calendar_create_event needs a title, start and end time (ISO 8601).');
        }
        const r = await callJson('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
          method: 'POST',
          headers: { ...authHeaders(cfg), 'Content-Type': 'application/json' },
          body: JSON.stringify(event)
        });
        if (!r.ok) return fail(googleError('Google Calendar', r));
        return done({ created: true, id: r.data && r.data.id, title: event.summary, url: (r.data && r.data.htmlLink) || '' });
      }
      return fail('Unknown Google tool.');
    } catch (err) {
      return fail('Google request failed: ' + String(err && err.message || err));
    }
  }
  function tokenPatch(cfg) {
    return { accessToken: cfg.accessToken, refreshToken: cfg.refreshToken, expiresAt: cfg.expiresAt };
  }
  async function testService(serviceId, rawCfg) {
    const fresh = await ensureFresh(rawCfg || {});
    if (!fresh.ok) return fresh;
    const cfg = fresh.cfg;
    const probes = {
      gmail: 'https://gmail.googleapis.com/gmail/v1/users/me/profile',
      drive: 'https://www.googleapis.com/drive/v3/about?fields=user',
      calendar: 'https://www.googleapis.com/calendar/v3/calendars/primary'
    };
    const names = { gmail: 'Gmail', drive: 'Google Drive', calendar: 'Google Calendar' };
    const r = await callJson(probes[serviceId] || probes.gmail, { headers: authHeaders(cfg) });
    if (!r.ok) return { ok: false, error: googleError(names[serviceId] || 'Google', r), tokens: fresh.refreshed ? tokenPatch(cfg) : undefined };
    const account = (r.data && (r.data.emailAddress || (r.data.user && r.data.user.emailAddress) || r.data.id)) || '';
    return {
      ok: true, account,
      message: 'Connected to ' + (names[serviceId] || 'Google') + (account ? ' as ' + account : '') + '.',
      tokens: fresh.refreshed ? tokenPatch(cfg) : undefined
    };
  }

  // Full connect flow: loopback HTTP server on 127.0.0.1 (random port),
  // open Google sign-in in the user's browser, wait for the redirect,
  // exchange the code. openExternal + timeout injectable for tests.
  async function connect({ serviceId, clientId, clientSecret, openExternal, timeoutMs }) {
    if (!GOOGLE_SCOPES[serviceId]) return { ok: false, error: 'Unknown Google service.' };
    if (!String(clientId || '').trim() || !String(clientSecret || '').trim()) {
      return { ok: false, error: 'Paste your Google Cloud Client ID and Client secret first (setup steps are in the connect window).' };
    }
    const state = crypto.randomBytes(16).toString('hex');
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { server.close(); } catch { /* already closed */ }
        resolve(result);
      };
      const server = http.createServer(async (req, res) => {
        const url = 'http://127.0.0.1' + req.url;
        const parsed = parseOAuthRedirect(url, state);
        const page = (title, body) => '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + title +
          '</title></head><body style="font-family:system-ui;background:#0b0e1a;color:#eef0ff;text-align:center;padding:60px 20px">' +
          '<h1>' + title + '</h1><p>' + body + '</p></body></html>';
        if (!parsed.ok) {
          res.writeHead(400, { 'Content-Type': 'text/html' });
          res.end(page('MindLoom: sign-in not completed', parsed.error + ' You can close this tab and try again in MindLoom.'));
          finish({ ok: false, error: parsed.error });
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(page('Connected to MindLoom', 'Google sign-in worked. You can close this tab and go back to MindLoom.'));
        const port = server.address().port;
        const exchanged = await exchangeCode({
          clientId, clientSecret, code: parsed.code,
          redirectUri: 'http://127.0.0.1:' + port + '/oauth2callback'
        }).catch((err) => ({ ok: false, error: 'Token exchange failed: ' + String(err && err.message || err) }));
        if (!exchanged.ok) { finish(exchanged); return; }
        if (!exchanged.refreshToken) {
          finish({ ok: false, error: 'Google did not return a refresh token. Remove MindLoom from your Google account permissions, then connect again so Google asks for consent.' });
          return;
        }
        const cfg = {
          clientId, clientSecret, accessToken: exchanged.accessToken,
          refreshToken: exchanged.refreshToken, expiresAt: exchanged.expiresAt
        };
        const account = await accountLabel(cfg).catch(() => '');
        finish({ ok: true, ...cfg, account });
      });
      const timer = setTimeout(() => {
        finish({ ok: false, error: 'Google sign-in timed out. Press Connect again and finish signing in in your browser.' });
      }, timeoutMs || 300000);
      server.on('error', (err) => finish({ ok: false, error: 'Could not start the local sign-in listener: ' + err.message }));
      server.listen(0, '127.0.0.1', async () => {
        const port = server.address().port;
        const redirectUri = 'http://127.0.0.1:' + port + '/oauth2callback';
        const authUrl = buildGoogleAuthUrl({
          clientId, redirectUri, scopes: GOOGLE_SCOPES[serviceId], state
        });
        try {
          await openExternal(authUrl);
        } catch (err) {
          finish({ ok: false, error: 'Could not open your browser for Google sign-in: ' + String(err && err.message || err) });
        }
      });
    });
  }

  return { connect, runTool, testService, exchangeCode, refreshTokens, ensureFresh };
}

module.exports = { createGoogleClient };
