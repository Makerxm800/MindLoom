(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function inline(s) {
    // s is already HTML-escaped.
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" data-external="1" rel="noreferrer">$1</a>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    return s;
  }
  function renderMarkdown(src) {
    const text = String(src == null ? '' : src).replace(/\r\n/g, '\n');
    const blocks = [];
    // Pull fenced code blocks out first so their contents stay literal.
    const withoutCode = text.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)(?:```|$)/g, (m, lang, code) => {
      const i = blocks.length;
      blocks.push('<div class="codeblock"><div class="codehead"><span>' +
        escapeHtml(lang || 'code') + '</span><button type="button" class="copy-code" data-copy-code="' + i + '">Copy</button></div>' +
        '<pre><code>' + escapeHtml(code.replace(/\n$/, '')) + '</code></pre></div>');
      return '\n\u0001CODE' + i + '\u0001\n';
    });
    const lines = withoutCode.split('\n');
    const out = [];
    let list = null; // 'ul' | 'ol'
    let para = [];
    const flushPara = () => {
      if (para.length) { out.push('<p>' + inline(escapeHtml(para.join(' '))) + '</p>'); para = []; }
    };
    const closeList = () => { if (list) { out.push('</' + list + '>'); list = null; } };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const codeRef = line.trim().match(/^\u0001CODE(\d+)\u0001$/);
      if (codeRef) { flushPara(); closeList(); out.push(blocks[Number(codeRef[1])]); continue; }
      if (!line.trim()) { flushPara(); closeList(); continue; }
      // Table: header row followed by --- separator row.
      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
        flushPara(); closeList();
        const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(escapeHtml(c.trim())));
        let html = '<div class="tablewrap"><table><thead><tr>' + cells(line).map((c) => '<th>' + c + '</th>').join('') + '</tr></thead><tbody>';
        i += 2;
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          html += '<tr>' + cells(lines[i]).map((c) => '<td>' + c + '</td>').join('') + '</tr>';
          i++;
        }
        i--;
        out.push(html + '</tbody></table></div>');
        continue;
      }
      const heading = line.match(/^(#{1,4})\s+(.*)$/);
      if (heading) {
        flushPara(); closeList();
        const level = heading[1].length + 2; // h3..h6 inside a message
        out.push('<h' + level + '>' + inline(escapeHtml(heading[2])) + '</h' + level + '>');
        continue;
      }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { flushPara(); closeList(); out.push('<hr>'); continue; }
      if (/^\s*>\s?/.test(line)) {
        flushPara(); closeList();
        out.push('<blockquote>' + inline(escapeHtml(line.replace(/^\s*>\s?/, ''))) + '</blockquote>');
        continue;
      }
      const ul = line.match(/^\s*[-*+]\s+(.*)$/);
      const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (ul || ol) {
        flushPara();
        const kind = ul ? 'ul' : 'ol';
        if (list !== kind) { closeList(); out.push('<' + kind + '>'); list = kind; }
        out.push('<li>' + inline(escapeHtml((ul || ol)[1])) + '</li>');
        continue;
      }
      closeList();
      para.push(line.trim());
    }
    flushPara(); closeList();
    return out.join('\n');
  }
  return { escapeHtml, renderMarkdown };
});
