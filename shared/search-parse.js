(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  function decodeEntities(s) {
    return String(s || '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
      .replace(/&#(\d+);/g, (m, n) => { try { return String.fromCodePoint(Number(n)); } catch { return m; } })
      .replace(/&nbsp;/g, ' ');
  }
  function stripTags(html) {
    return decodeEntities(String(html || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  }
  function unwrapDdgUrl(href) {
    let url = decodeEntities(href || '');
    const m = url.match(/[?&]uddg=([^&]+)/);
    if (m) { try { url = decodeURIComponent(m[1]); } catch { /* keep original */ } }
    if (url.startsWith('//')) url = 'https:' + url;
    return url;
  }
  // Parses both DuckDuckGo Lite (result-link / result-snippet) and
  // DuckDuckGo HTML (result__a / result__snippet) result pages.
  function parseDdgResults(html, limit) {
    const max = limit || 8;
    const src = String(html || '');
    const results = [];
    const seen = new Set();
    const linkRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/g;
    let m;
    const links = [];
    while ((m = linkRe.exec(src)) !== null) {
      const attrs = m[1];
      if (!/(?:result-link|result__a)/.test(attrs)) continue;
      const hrefMatch = attrs.match(/href="([^"]+)"/) || attrs.match(/href='([^']+)'/);
      if (!hrefMatch) continue;
      links.push({ href: hrefMatch[1], title: stripTags(m[2]), index: m.index });
    }
    for (let i = 0; i < links.length && results.length < max; i++) {
      const url = unwrapDdgUrl(links[i].href);
      if (!/^https?:\/\//.test(url) || /duckduckgo\.com/.test(url)) continue;
      if (seen.has(url)) continue;
      seen.add(url);
      // Snippet: first snippet-class element after this link, before the next link.
      const from = links[i].index;
      const to = i + 1 < links.length ? links[i + 1].index : src.length;
      const slice = src.slice(from, to);
      const sn = slice.match(/class='[^']*(?:result-snippet|result__snippet)[^']*'[^>]*>([\s\S]*?)<\/(?:td|a|div)>/)
        || slice.match(/class="[^"]*(?:result-snippet|result__snippet)[^"]*"[^>]*>([\s\S]*?)<\/(?:td|a|div)>/);
      results.push({ title: links[i].title || url, url, snippet: sn ? stripTags(sn[1]) : '' });
    }
    return results;
  }
  function unwrapBingUrl(href) {
    const url = decodeEntities(href || '');
    const m = url.match(/[?&]u=a1([A-Za-z0-9_-]+)/);
    if (m) {
      try {
        const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
        const decoded = typeof Buffer !== 'undefined'
          ? Buffer.from(b64, 'base64').toString('utf8')
          : decodeURIComponent(escape(atob(b64)));
        if (/^https?:\/\//.test(decoded)) return decoded;
      } catch { /* fall through */ }
    }
    return url;
  }
  // Bing results, used as a fallback when DuckDuckGo blocks the request.
  function parseBingResults(html, limit) {
    const max = limit || 8;
    const src = String(html || '');
    const results = [];
    const seen = new Set();
    const blocks = src.split(/<li class="b_algo"/).slice(1);
    for (const block of blocks) {
      if (results.length >= max) break;
      const link = block.match(/<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
      if (!link) continue;
      const url = unwrapBingUrl(link[1]);
      if (!/^https?:\/\//.test(url) || /bing\.com|microsoft\.com/.test(url)) continue;
      if (seen.has(url)) continue;
      seen.add(url);
      const sn = block.match(/<p[^>]*>([\s\S]*?)<\/p>/);
      results.push({ title: stripTags(link[2]) || url, url, snippet: sn ? stripTags(sn[1]) : '' });
    }
    return results;
  }
  // Rough readable-text extraction from a fetched page.
  function htmlToText(html, cap) {
    const max = cap || 6000;
    let s = String(html || '');
    s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ');
    const body = s.match(/<body[\s\S]*?<\/body>/i);
    if (body) s = body[0];
    s = s.replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n');
    s = decodeEntities(s.replace(/<[^>]*>/g, ' '));
    s = s.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 1).join('\n');
    if (s.length > max) s = s.slice(0, max) + '…';
    return s;
  }
  return { decodeEntities, stripTags, unwrapDdgUrl, parseDdgResults, unwrapBingUrl, parseBingResults, htmlToText };
});
