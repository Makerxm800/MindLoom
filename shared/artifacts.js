(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const ARTIFACT_TYPES = ['html', 'code', 'markdown', 'svg', 'data'];
  // Artifact fence the model is taught to emit:
  // ```artifact type=html title="My page"
  // ...content...
  // ```
  const FENCE_RE = /```artifact[ \t]+([^\n`]*)\n([\s\S]*?)(?:\n```|$)/g;

  function parseAttrs(text) {
    const attrs = {};
    const re = /(\w+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/g;
    let m;
    while ((m = re.exec(text || ''))) attrs[m[1].toLowerCase()] = m[2] || m[3] || m[4] || '';
    return attrs;
  }
  function normalizeType(type, content) {
    const t = String(type || '').toLowerCase();
    if (ARTIFACT_TYPES.includes(t)) return t;
    if (t === 'md' || t === 'document' || t === 'doc') return 'markdown';
    if (t === 'table' || t === 'csv' || t === 'json') return 'data';
    const c = String(content || '').trim();
    if (/^<!doctype html|^<html[\s>]/i.test(c)) return 'html';
    if (/^<svg[\s>]/i.test(c)) return 'svg';
    return 'code';
  }
  // Extract artifacts; returns { text, artifacts } where text has fences
  // replaced by a placeholder line the renderer turns into a chip.
  function parseArtifacts(content) {
    const artifacts = [];
    const text = String(content || '').replace(FENCE_RE, (whole, attrText, body) => {
      const attrs = parseAttrs(attrText);
      const trimmed = String(body || '').replace(/\s+$/, '');
      if (!trimmed || trimmed === '```') return whole; // malformed/empty fence: leave chat untouched
      const type = normalizeType(attrs.type, trimmed);
      const title = (attrs.title || defaultTitle(type)).slice(0, 120);
      const index = artifacts.length;
      artifacts.push({ type, title, content: trimmed.slice(0, 300000) });
      return '\n[[artifact:' + index + ']]\n';
    });
    return { text, artifacts };
  }
  function defaultTitle(type) {
    return { html: 'Web page', code: 'Code', markdown: 'Document', svg: 'Image (SVG)', data: 'Data' }[type] || 'Artifact';
  }
  function extensionFor(artifact) {
    if (!artifact) return 'txt';
    if (artifact.type === 'html') return 'html';
    if (artifact.type === 'svg') return 'svg';
    if (artifact.type === 'markdown') return 'md';
    if (artifact.type === 'data') return /^\s*[{[]/.test(artifact.content || '') ? 'json' : 'csv';
    const first = String(artifact.content || '').slice(0, 400);
    if (/^\s*(import|from|def |print\()/.test(first)) return 'py';
    if (/function|const |let |=>/.test(first)) return 'js';
    return 'txt';
  }
  // Strip anything executable from an SVG before previewing it.
  function sanitizeSvg(svg) {
    let s = String(svg || '');
    s = s.replace(/<script[\s\S]*?<\/script\s*>/gi, '');
    s = s.replace(/<foreignObject[\s\S]*?<\/foreignObject\s*>/gi, '');
    s = s.replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    s = s.replace(/(href|xlink:href)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '$1="#"');
    s = s.replace(/url\(\s*['"]?\s*https?:[^)]*\)/gi, 'none');
    return s;
  }
  // Wrap artifact HTML for the sandboxed preview: CSP blocks all network.
  function buildArtifactHtml(content) {
    const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; ' +
      'style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; img-src data: blob:; ' +
      'font-src data:; connect-src \'none\'; form-action \'none\'; base-uri \'none\'">';
    let html = String(content || '');
    if (/<head[\s>]/i.test(html)) html = html.replace(/<head([^>]*)>/i, '<head$1>' + csp);
    else if (/<html[\s>]/i.test(html)) html = html.replace(/<html([^>]*)>/i, '<html$1><head>' + csp + '</head>');
    else html = '<!DOCTYPE html><html><head><meta charset="utf-8">' + csp + '</head><body>' + html + '</body></html>';
    return html;
  }
  function validateArtifacts(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const a of raw.slice(0, 100)) {
      if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !a.id) continue;
      const versions = [];
      if (Array.isArray(a.versions)) {
        for (const v of a.versions.slice(0, 50)) {
          if (!v || typeof v.content !== 'string') continue;
          versions.push({ content: v.content.slice(0, 300000), ts: Number(v.ts) || Date.now() });
        }
      }
      if (!versions.length) continue;
      out.push({
        id: a.id.slice(0, 80),
        type: normalizeType(a.type, versions[0].content),
        title: typeof a.title === 'string' && a.title.trim() ? a.title.trim().slice(0, 120) : defaultTitle(a.type),
        versions,
        createdAt: Number(a.createdAt) || Date.now(),
        updatedAt: Number(a.updatedAt) || Date.now()
      });
    }
    return out;
  }
  const ARTIFACT_GUIDANCE =
    'Artifacts: when you create a substantial standalone thing the user will want to keep, preview or download ' +
    '(a web page, a code file, a document, an SVG image, or a data table), put it in an artifact fence exactly like:\n' +
    '```artifact type=html title="Short title"\n...full content...\n```\n' +
    'Types: html, code, markdown, svg, data. One artifact per fence, complete and self-contained ' +
    '(HTML artifacts: inline CSS/JS only, no external files or network). ' +
    'Keep your chat text around it brief. For small snippets, normal code blocks are fine — do not overuse artifacts. ' +
    'When revising an earlier artifact, emit a new artifact fence with the same title and type; it becomes a new version.';
  return {
    ARTIFACT_TYPES, parseArtifacts, normalizeType, defaultTitle, extensionFor,
    sanitizeSvg, buildArtifactHtml, validateArtifacts, ARTIFACT_GUIDANCE
  };
});
