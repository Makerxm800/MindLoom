(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const SEARCH_ENGINES = {
    duckduckgo: { label: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
    bing: { label: 'Bing', url: 'https://www.bing.com/search?q=' },
    google: { label: 'Google', url: 'https://www.google.com/search?q=' }
  };
  function searchUrl(query, engine) {
    const e = SEARCH_ENGINES[engine] || SEARCH_ENGINES.duckduckgo;
    return e.url + encodeURIComponent(String(query || '').trim());
  }
  function isBlockedScheme(input) {
    const s = String(input || '').trim();
    if (/^about:blank$/i.test(s)) return false;
    return /^(file|javascript|data|blob|chrome|devtools|view-source|ftp|ssh|tel|mailto|sms|intent|ms-[a-z-]+):/i.test(s);
  }
  // Address-bar input -> {ok, url, isSearch} or {ok:false, error}.
  // "example.com" becomes https://example.com; "how do magnets work" searches.
  function normalizeAddressInput(input, engine) {
    const raw = String(input || '').trim();
    if (!raw) return { ok: false, error: 'Type a web address or a search.' };
    if (/^about:blank$/i.test(raw)) return { ok: true, url: 'about:blank', isSearch: false };
    if (isBlockedScheme(raw)) {
      return { ok: false, error: 'For safety, the MindLoom browser only opens http:// and https:// pages.' };
    }
    if (/^https?:\/\/[^\s]+$/i.test(raw)) return { ok: true, url: raw, isSearch: false };
    // localhost / IP with optional port and path (also used by tests).
    if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?(\/\S*)?$/i.test(raw)) {
      return { ok: true, url: 'http://' + raw, isSearch: false };
    }
    // Looks like a domain: no spaces, has a dot, valid host characters.
    if (!/\s/.test(raw) && /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?(\/\S*)?$/i.test(raw)) {
      return { ok: true, url: 'https://' + raw, isSearch: false };
    }
    return { ok: true, url: searchUrl(raw, engine), isSearch: true };
  }
  // Agent browser_open: full http/https URL only (localhost allowed).
  function validateAgentUrl(input) {
    const raw = String(input || '').trim();
    if (isBlockedScheme(raw)) {
      return { ok: false, error: 'Blocked: the agent browser only opens http:// and https:// pages — not file://, javascript:, data: or other schemes.' };
    }
    if (!/^https?:\/\/[^\s]+$/i.test(raw)) {
      return { ok: false, error: 'browser_open needs a full http:// or https:// URL.' };
    }
    return { ok: true, url: raw };
  }
  // Fields the agent must never type into.
  function isSensitiveField(field) {
    if (!field || typeof field !== 'object') return true;
    const type = String(field.type || '').toLowerCase();
    if (type === 'password' || type === 'hidden' || type === 'file') return true;
    const hay = [field.name, field.id, field.placeholder, field.label, field.autocomplete]
      .map((x) => String(x || '').toLowerCase()).join(' ');
    return /password|passwd|one-time|otp|verification code|security code|cvv|cvc|card number|credit card|payment|pin code|auth code/.test(hay) ||
      /cc-|current-password|new-password|one-time-code/.test(hay);
  }
  return { SEARCH_ENGINES, searchUrl, isBlockedScheme, normalizeAddressInput, validateAgentUrl, isSensitiveField };
});
