(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Google connectors (Gmail / Drive / Calendar) via real OAuth 2.0 loopback
  // with the USER'S OWN Google Cloud client ID/secret. MindLoom ships no
  // Google credentials and never fakes a connection: tokens come only from
  // Google's token endpoint and are stored only on this computer.
  const GOOGLE_SCOPES = {
    gmail: ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.send'],
    drive: ['https://www.googleapis.com/auth/drive.readonly'],
    calendar: ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.readonly']
  };
  const GOOGLE_SERVICES = [
    { id: 'gmail', name: 'Gmail', icon: 'mail', category: 'google',
      purpose: 'Search and read your email; send only with your confirmation.',
      permissions: ['Read your email (search + open messages)', 'Send email — MindLoom asks you to confirm the exact message first, every time'],
      tools: [
        { name: 'gmail_search', description: 'Search Gmail messages. Query uses Gmail search syntax (e.g. from:anna invoice). Returns subjects, senders and snippets. Read-only.',
          parameters: { type: 'object', properties: { query: { type: 'string', description: 'Gmail search query' }, maxResults: { type: 'number', description: 'Max messages (default 10)' } }, required: ['query'] } },
        { name: 'gmail_read', description: 'Read one Gmail message by id (from gmail_search). Read-only.',
          parameters: { type: 'object', properties: { id: { type: 'string', description: 'Message id' } }, required: ['id'] } },
        { name: 'gmail_send', description: 'Send an email from your Gmail. The user confirms the exact recipient, subject and text first, every time.',
          parameters: { type: 'object', properties: { to: { type: 'string', description: 'Recipient email address' }, subject: { type: 'string' }, body: { type: 'string', description: 'Plain-text body' } }, required: ['to', 'subject', 'body'] } }
      ] },
    { id: 'drive', name: 'Google Drive', icon: 'folder', category: 'google',
      purpose: 'Search and read files in your Drive. Read-only.',
      permissions: ['See and read files in your Google Drive (read-only — MindLoom never edits or deletes)'],
      tools: [
        { name: 'drive_search', description: 'Search Google Drive files by name or content words. Read-only.',
          parameters: { type: 'object', properties: { query: { type: 'string', description: 'Search words' } }, required: ['query'] } },
        { name: 'drive_read', description: 'Read a Google Drive file by id (Docs/Sheets exported as text, text files read directly). Read-only.',
          parameters: { type: 'object', properties: { id: { type: 'string', description: 'File id from drive_search' } }, required: ['id'] } }
      ] },
    { id: 'calendar', name: 'Google Calendar', icon: 'calendar', category: 'google',
      purpose: 'See your upcoming events; create events only with your confirmation.',
      permissions: ['Read your calendars and events', 'Create events — MindLoom asks you to confirm first, every time'],
      tools: [
        { name: 'calendar_list_events', description: 'List upcoming Google Calendar events (next 14 days by default). Read-only.',
          parameters: { type: 'object', properties: { days: { type: 'number', description: 'How many days ahead (default 14)' } } } },
        { name: 'calendar_create_event', description: 'Create a Google Calendar event. The user confirms the exact title and times first, every time.',
          parameters: { type: 'object', properties: {
            title: { type: 'string' },
            start: { type: 'string', description: 'Start time, ISO 8601 (e.g. 2026-12-20T15:00:00)' },
            end: { type: 'string', description: 'End time, ISO 8601' },
            description: { type: 'string' },
            location: { type: 'string' }
          }, required: ['title', 'start', 'end'] } }
      ] }
  ];
  function googleServiceById(id) { return GOOGLE_SERVICES.find((s) => s.id === id) || null; }
  function googleToolDefinitions(store) {
    const defs = [];
    for (const svc of GOOGLE_SERVICES) {
      const cfg = store && store[svc.id];
      if (!cfg || !cfg.enabled || !cfg.refreshToken) continue;
      for (const t of svc.tools) {
        defs.push({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } });
      }
    }
    return defs;
  }
  function isGoogleTool(name) { return GOOGLE_SERVICES.some((s) => s.tools.some((t) => t.name === name)); }
  function googleServiceForTool(name) { return GOOGLE_SERVICES.find((s) => s.tools.some((t) => t.name === name)) || null; }

  // ---- OAuth helpers (pure; network lives in electron/google.js) ----
  function buildGoogleAuthUrl({ clientId, redirectUri, scopes, state }) {
    const params = new URLSearchParams({
      client_id: String(clientId || ''),
      redirect_uri: String(redirectUri || ''),
      response_type: 'code',
      scope: (scopes || []).join(' '),
      access_type: 'offline',
      prompt: 'consent',
      state: String(state || '')
    });
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + params.toString();
  }
  function parseOAuthRedirect(url, expectedState) {
    let parsed;
    try { parsed = new URL(String(url || '')); } catch { return { ok: false, error: 'That redirect address is not valid.' }; }
    const error = parsed.searchParams.get('error');
    if (error) return { ok: false, error: 'Google sign-in was cancelled or refused (' + error + ').' };
    const code = parsed.searchParams.get('code');
    if (!code) return { ok: false, error: 'Google did not return an authorization code.' };
    if (expectedState && parsed.searchParams.get('state') !== expectedState) {
      return { ok: false, error: 'Sign-in state mismatch — for safety, MindLoom stopped. Please try connecting again.' };
    }
    return { ok: true, code };
  }
  function parseTokenResponse(data, nowMs) {
    if (!data || typeof data !== 'object') return { ok: false, error: 'Google returned an empty token response.' };
    if (data.error) {
      return { ok: false, error: 'Google token error: ' + (data.error_description || data.error) };
    }
    if (!data.access_token) return { ok: false, error: 'Google did not return an access token.' };
    const now = Number(nowMs) || Date.now();
    return {
      ok: true,
      accessToken: String(data.access_token),
      refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : '',
      expiresAt: now + Math.max(60, Number(data.expires_in) || 3600) * 1000,
      scope: typeof data.scope === 'string' ? data.scope : ''
    };
  }
  function tokenNeedsRefresh(cfg, nowMs) {
    if (!cfg || !cfg.accessToken) return true;
    const now = Number(nowMs) || Date.now();
    return !cfg.expiresAt || cfg.expiresAt - now < 60000;
  }
  // Store per service: {enabled, clientId, clientSecret, accessToken,
  // refreshToken, expiresAt, account}. Secrets/tokens stay on this computer.
  function validateGoogleStore(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const svc of GOOGLE_SERVICES) {
      const cfg = raw[svc.id];
      if (!cfg || typeof cfg !== 'object') continue;
      const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
      out[svc.id] = {
        enabled: cfg.enabled === true,
        clientId: str(cfg.clientId, 300).trim(),
        clientSecret: str(cfg.clientSecret, 300),
        accessToken: str(cfg.accessToken, 2000),
        refreshToken: str(cfg.refreshToken, 2000),
        expiresAt: Number(cfg.expiresAt) || 0,
        account: str(cfg.account, 200)
      };
    }
    return out;
  }

  // ---- API request shapes + response parsing (mock-tested) ----
  function gmailSearchUrl(query, maxResults) {
    const max = Math.min(25, Math.max(1, Number(maxResults) || 10));
    return 'https://gmail.googleapis.com/gmail/v1/users/me/messages?q=' +
      encodeURIComponent(String(query || '')) + '&maxResults=' + max;
  }
  function parseGmailMessage(data) {
    if (!data || typeof data !== 'object') return null;
    const headers = {};
    const payload = data.payload || {};
    for (const h of payload.headers || []) headers[String(h.name || '').toLowerCase()] = h.value || '';
    let body = '';
    const walk = (part) => {
      if (!part || body.length > 40000) return;
      if (part.mimeType === 'text/plain' && part.body && part.body.data) {
        body += decodeBase64Url(part.body.data) + '\n';
      }
      for (const child of part.parts || []) walk(child);
    };
    walk(payload);
    if (!body && payload.body && payload.body.data) body = decodeBase64Url(payload.body.data);
    return {
      id: data.id || '',
      from: headers.from || '', to: headers.to || '', subject: headers.subject || '(no subject)',
      date: headers.date || '', snippet: data.snippet || '',
      body: body.trim().slice(0, 40000)
    };
  }
  function decodeBase64Url(data) {
    const b64 = String(data || '').replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    if (typeof Buffer !== 'undefined') return Buffer.from(padded, 'base64').toString('utf8');
    const bin = atob(padded);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  function encodeBase64Url(text) {
    const s = String(text || '');
    if (typeof Buffer !== 'undefined') return Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const bytes = new TextEncoder().encode(s);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function buildGmailSendRaw({ to, subject, body }) {
    const cleanHeader = (v) => String(v || '').replace(/[\r\n]+/g, ' ').trim();
    const mime = 'To: ' + cleanHeader(to) + '\r\n' +
      'Subject: ' + cleanHeader(subject) + '\r\n' +
      'Content-Type: text/plain; charset="UTF-8"\r\n\r\n' + String(body || '');
    return encodeBase64Url(mime);
  }
  function driveSearchUrl(query) {
    const q = String(query || '').replace(/['\\]/g, ' ').trim();
    const driveQuery = "trashed = false and (name contains '" + q + "' or fullText contains '" + q + "')";
    return 'https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(driveQuery) +
      '&fields=' + encodeURIComponent('files(id,name,mimeType,modifiedTime,size,webViewLink)') + '&pageSize=20';
  }
  function parseDriveFiles(data) {
    return ((data && data.files) || []).map((f) => ({
      id: f.id, name: f.name, mimeType: f.mimeType || '',
      modifiedTime: f.modifiedTime || '', size: f.size ? Number(f.size) : null,
      url: f.webViewLink || ''
    }));
  }
  function driveReadPlan(file) {
    const mime = (file && file.mimeType) || '';
    if (mime === 'application/vnd.google-apps.document' || mime === 'application/vnd.google-apps.presentation') {
      return { kind: 'export', mimeType: 'text/plain' };
    }
    if (mime === 'application/vnd.google-apps.spreadsheet') return { kind: 'export', mimeType: 'text/csv' };
    if (/^text\/|json|xml|csv|markdown/.test(mime)) return { kind: 'download' };
    return { kind: 'unsupported', reason: 'MindLoom can read Google Docs/Sheets and text files from Drive. This file (' + (mime || 'unknown type') + ') is not readable as text.' };
  }
  function calendarListUrl(days, nowMs) {
    const now = new Date(Number(nowMs) || Date.now());
    const until = new Date(now.getTime() + Math.min(60, Math.max(1, Number(days) || 14)) * 86400000);
    return 'https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime' +
      '&timeMin=' + encodeURIComponent(now.toISOString()) +
      '&timeMax=' + encodeURIComponent(until.toISOString()) + '&maxResults=50';
  }
  function parseCalendarEvents(data) {
    return ((data && data.items) || []).map((e) => ({
      id: e.id || '', title: e.summary || '(no title)',
      start: (e.start && (e.start.dateTime || e.start.date)) || '',
      end: (e.end && (e.end.dateTime || e.end.date)) || '',
      location: e.location || '', description: String(e.description || '').slice(0, 1000),
      url: e.htmlLink || ''
    }));
  }
  function buildCalendarEvent({ title, start, end, description, location, timeZone }) {
    const event = {
      summary: String(title || '').slice(0, 300),
      start: { dateTime: String(start || ''), timeZone: timeZone || undefined },
      end: { dateTime: String(end || ''), timeZone: timeZone || undefined }
    };
    if (description) event.description = String(description).slice(0, 4000);
    if (location) event.location = String(location).slice(0, 300);
    return event;
  }
  const GOOGLE_SETUP_STEPS = [
    'Open Google Cloud Console (link below) and create or pick a project — free, no billing needed for these APIs.',
    'In "APIs & Services → Library", enable: Gmail API, Google Drive API, and Google Calendar API.',
    'In "APIs & Services → OAuth consent screen", choose External, fill the app name/email, and add your own Google account as a test user.',
    'In "APIs & Services → Credentials", create an OAuth client ID of type "Desktop app".',
    'Copy the Client ID and Client secret into MindLoom below, then press Connect. Your browser opens Google sign-in; approve, and MindLoom finishes automatically.',
    'Your client secret and tokens are stored only on this computer and sent only to Google.'
  ];
  return {
    GOOGLE_SCOPES, GOOGLE_SERVICES, googleServiceById, googleToolDefinitions,
    isGoogleTool, googleServiceForTool, buildGoogleAuthUrl, parseOAuthRedirect,
    parseTokenResponse, tokenNeedsRefresh, validateGoogleStore,
    gmailSearchUrl, parseGmailMessage, buildGmailSendRaw, encodeBase64Url, decodeBase64Url,
    driveSearchUrl, parseDriveFiles, driveReadPlan,
    calendarListUrl, parseCalendarEvents, buildCalendarEvent, GOOGLE_SETUP_STEPS
  };
});
