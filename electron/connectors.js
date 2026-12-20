'use strict';
/* Token connector API clients + custom MCP client (stdio JSON-RPC + HTTP).
   Tokens come from the user's own settings, are sent only to that service,
   and are never logged. Fetch is injected so tests can mock the network. */
const { spawn } = require('child_process');

function trimText(s, n) { return String(s || '').slice(0, n || 12000); }

function createConnectorClient(fetchFn) {
  const doFetch = fetchFn || ((url, opts) => fetch(url, opts));
  async function callJson(url, opts) {
    const res = await doFetch(url, opts || {});
    let data = null;
    const text = await res.text().catch(() => '');
    try { data = JSON.parse(text); } catch { /* non-JSON */ }
    return { status: res.status, ok: res.ok, data, text };
  }
  function httpError(service, r) {
    const detail = r.data && (r.data.message || (r.data.error && (r.data.error.message || r.data.error)));
    if (r.status === 401 || r.status === 403) {
      return service + ' rejected the token (HTTP ' + r.status + '). Check the token and its permissions in Settings > Connectors.' + (detail ? ' ' + detail : '');
    }
    return service + ' error (HTTP ' + r.status + ').' + (detail ? ' ' + String(detail).slice(0, 300) : '');
  }

  async function github(cfg, name, args) {
    const base = (cfg.baseUrl || 'https://api.github.com').replace(/\/+$/, '');
    const headers = {
      Authorization: 'Bearer ' + cfg.token,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'MindLoom'
    };
    const repo = String(args.repo || '');
    const checkRepo = () => /^[\w.-]+\/[\w.-]+$/.test(repo) ? null : 'repo must look like owner/repo.';
    switch (name) {
      case 'github_list_repos': {
        const r = await callJson(base + '/user/repos?per_page=50&sort=updated', { headers });
        if (!r.ok) return { ok: false, error: httpError('GitHub', r) };
        const repos = (Array.isArray(r.data) ? r.data : []).map((x) => ({
          fullName: x.full_name, description: x.description || '', language: x.language || '',
          private: !!x.private, updatedAt: x.updated_at, url: x.html_url
        }));
        return { ok: true, result: { repos } };
      }
      case 'github_read_file': {
        const bad = checkRepo(); if (bad) return { ok: false, error: bad };
        const pathPart = String(args.path || '').split('/').map(encodeURIComponent).join('/');
        const r = await callJson(base + '/repos/' + repo + '/contents/' + pathPart, { headers });
        if (!r.ok) return { ok: false, error: httpError('GitHub', r) };
        if (!r.data || r.data.type !== 'file' || !r.data.content) {
          return { ok: false, error: 'That path is not a readable file in ' + repo + '.' };
        }
        const content = Buffer.from(String(r.data.content).replace(/\n/g, ''), 'base64').toString('utf8');
        return { ok: true, result: { repo, path: args.path, content: trimText(content, 60000) } };
      }
      case 'github_list_issues':
      case 'github_list_prs': {
        const bad = checkRepo(); if (bad) return { ok: false, error: bad };
        const kind = name === 'github_list_issues' ? 'issues' : 'pulls';
        const r = await callJson(base + '/repos/' + repo + '/' + kind + '?state=open&per_page=30', { headers });
        if (!r.ok) return { ok: false, error: httpError('GitHub', r) };
        const items = (Array.isArray(r.data) ? r.data : [])
          .filter((x) => kind === 'pulls' || !x.pull_request)
          .map((x) => ({
            number: x.number, title: x.title, state: x.state,
            author: x.user && x.user.login, url: x.html_url, updatedAt: x.updated_at
          }));
        return { ok: true, result: { repo, [kind]: items } };
      }
      case 'github_search_code': {
        const bad = checkRepo(); if (bad) return { ok: false, error: bad };
        const q = encodeURIComponent(String(args.query || '') + ' repo:' + repo);
        const r = await callJson(base + '/search/code?q=' + q + '&per_page=20', { headers });
        if (!r.ok) return { ok: false, error: httpError('GitHub', r) };
        const items = ((r.data && r.data.items) || []).map((x) => ({ path: x.path, url: x.html_url }));
        return { ok: true, result: { repo, query: args.query, matches: items } };
      }
      default:
        return { ok: false, error: 'Unknown GitHub tool.' };
    }
  }

  function notionHeaders(cfg) {
    return {
      Authorization: 'Bearer ' + cfg.token,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json'
    };
  }
  function notionTitle(page) {
    const props = page.properties || {};
    for (const value of Object.values(props)) {
      if (value && value.type === 'title' && Array.isArray(value.title)) {
        return value.title.map((t) => t.plain_text || '').join('') || '(untitled)';
      }
    }
    if (Array.isArray(page.title)) return page.title.map((t) => t.plain_text || '').join('');
    return '(untitled)';
  }
  function blockText(block) {
    const type = block.type;
    const body = block[type] || {};
    const rich = body.rich_text || body.text || [];
    const text = rich.map((t) => t.plain_text || (t.text && t.text.content) || '').join('');
    if (!text) return '';
    if (type.startsWith('heading')) return '\n## ' + text;
    if (type === 'bulleted_list_item' || type === 'numbered_list_item') return '- ' + text;
    if (type === 'to_do') return '- [' + (body.checked ? 'x' : ' ') + '] ' + text;
    if (type === 'code') return '```\n' + text + '\n```';
    return text;
  }
  async function notion(cfg, name, args) {
    const base = (cfg.baseUrl || 'https://api.notion.com/v1').replace(/\/+$/, '');
    const headers = notionHeaders(cfg);
    if (name === 'notion_search') {
      const r = await callJson(base + '/search', {
        method: 'POST', headers,
        body: JSON.stringify({ query: String(args.query || ''), page_size: 20, filter: { value: 'page', property: 'object' } })
      });
      if (!r.ok) return { ok: false, error: httpError('Notion', r) };
      const pages = ((r.data && r.data.results) || []).map((p) => ({
        id: p.id, title: notionTitle(p), url: p.url || '', lastEdited: p.last_edited_time || ''
      }));
      return { ok: true, result: { pages } };
    }
    if (name === 'notion_read_page') {
      const id = String(args.pageId || '').replace(/[^a-zA-Z0-9-]/g, '');
      if (!id) return { ok: false, error: 'notion_read_page needs a page id from notion_search.' };
      const r = await callJson(base + '/blocks/' + id + '/children?page_size=100', { headers });
      if (!r.ok) return { ok: false, error: httpError('Notion', r) };
      const lines = ((r.data && r.data.results) || []).map(blockText).filter(Boolean);
      return { ok: true, result: { pageId: id, text: trimText(lines.join('\n'), 40000) } };
    }
    return { ok: false, error: 'Unknown Notion tool.' };
  }

  async function slack(cfg, name, args) {
    const base = (cfg.baseUrl || 'https://slack.com/api').replace(/\/+$/, '');
    const headers = { Authorization: 'Bearer ' + cfg.token, 'Content-Type': 'application/json; charset=utf-8' };
    const check = (r) => {
      if (!r.ok) return httpError('Slack', r);
      if (r.data && r.data.ok === false) {
        return 'Slack error: ' + (r.data.error || 'unknown') +
          (/invalid_auth|not_authed|account_inactive/.test(r.data.error || '') ? ' — check the token in Settings > Connectors.' : '');
      }
      return null;
    };
    if (name === 'slack_list_channels') {
      const r = await callJson(base + '/conversations.list?limit=100&types=public_channel,private_channel', { headers });
      const err = check(r); if (err) return { ok: false, error: err };
      const channels = ((r.data && r.data.channels) || []).map((c) => ({
        id: c.id, name: c.name, private: !!c.is_private, members: c.num_members || null
      }));
      return { ok: true, result: { channels } };
    }
    if (name === 'slack_read_messages') {
      const channel = encodeURIComponent(String(args.channel || ''));
      const r = await callJson(base + '/conversations.history?channel=' + channel + '&limit=30', { headers });
      const err = check(r); if (err) return { ok: false, error: err };
      const messages = ((r.data && r.data.messages) || []).slice().reverse().map((m) => ({
        user: m.user || m.bot_id || '', text: trimText(m.text, 2000), ts: m.ts
      }));
      return { ok: true, result: { channel: args.channel, messages } };
    }
    if (name === 'slack_send_message') {
      const r = await callJson(base + '/chat.postMessage', {
        method: 'POST', headers,
        body: JSON.stringify({ channel: String(args.channel || ''), text: String(args.text || '').slice(0, 4000) })
      });
      const err = check(r); if (err) return { ok: false, error: err };
      return { ok: true, result: { sent: true, channel: args.channel, ts: r.data && r.data.ts } };
    }
    return { ok: false, error: 'Unknown Slack tool.' };
  }


  async function discord(cfg, name, args) {
    const base = (cfg.baseUrl || 'https://discord.com/api/v10').replace(/\/+$/, '');
    const headers = { Authorization: 'Bot ' + cfg.token, 'Content-Type': 'application/json' };
    const idOk = (v) => /^\d{5,25}$/.test(String(v || ''));
    if (name === 'discord_list_servers') {
      const r = await callJson(base + '/users/@me/guilds', { headers });
      if (!r.ok) return { ok: false, error: httpError('Discord', r) };
      return { ok: true, result: { servers: (Array.isArray(r.data) ? r.data : []).map((g) => ({ id: g.id, name: g.name })) } };
    }
    if (name === 'discord_list_channels') {
      if (!idOk(args.guildId)) return { ok: false, error: 'discord_list_channels needs a server id from discord_list_servers.' };
      const r = await callJson(base + '/guilds/' + args.guildId + '/channels', { headers });
      if (!r.ok) return { ok: false, error: httpError('Discord', r) };
      const channels = (Array.isArray(r.data) ? r.data : [])
        .filter((c) => c.type === 0 || c.type === 5)
        .map((c) => ({ id: c.id, name: c.name, topic: c.topic || '' }));
      return { ok: true, result: { channels } };
    }
    if (name === 'discord_read_messages') {
      if (!idOk(args.channelId)) return { ok: false, error: 'discord_read_messages needs a channel id from discord_list_channels.' };
      const r = await callJson(base + '/channels/' + args.channelId + '/messages?limit=30', { headers });
      if (!r.ok) return { ok: false, error: httpError('Discord', r) + ' The bot needs View Channel + Read Message History permission there.' };
      const messages = (Array.isArray(r.data) ? r.data : []).slice().reverse().map((m) => ({
        author: (m.author && (m.author.global_name || m.author.username)) || '',
        text: trimText(m.content, 2000), ts: m.timestamp
      }));
      return { ok: true, result: { channelId: args.channelId, messages } };
    }
    if (name === 'discord_send_message') {
      if (!idOk(args.channelId)) return { ok: false, error: 'discord_send_message needs a channel id from discord_list_channels.' };
      const r = await callJson(base + '/channels/' + args.channelId + '/messages', {
        method: 'POST', headers,
        body: JSON.stringify({ content: String(args.text || '').slice(0, 2000) })
      });
      if (!r.ok) return { ok: false, error: httpError('Discord', r) };
      return { ok: true, result: { sent: true, channelId: args.channelId, id: r.data && r.data.id } };
    }
    return { ok: false, error: 'Unknown Discord tool.' };
  }

  async function testConnector(id, cfg) {
    if (!cfg || !cfg.token) return { ok: false, error: 'Paste a token first.' };
    try {
      if (id === 'github') {
        const base = (cfg.baseUrl || 'https://api.github.com').replace(/\/+$/, '');
        const r = await callJson(base + '/user', {
          headers: { Authorization: 'Bearer ' + cfg.token, Accept: 'application/vnd.github+json', 'User-Agent': 'MindLoom' }
        });
        if (!r.ok) return { ok: false, error: httpError('GitHub', r) };
        return { ok: true, account: (r.data && r.data.login) || '', message: 'Connected to GitHub as ' + ((r.data && r.data.login) || 'your account') + ' (read-only tools).' };
      }
      if (id === 'notion') {
        const base = (cfg.baseUrl || 'https://api.notion.com/v1').replace(/\/+$/, '');
        const r = await callJson(base + '/users/me', { headers: notionHeaders(cfg) });
        if (!r.ok) return { ok: false, error: httpError('Notion', r) };
        return { ok: true, account: (r.data && r.data.name) || '', message: 'Connected to Notion as ' + ((r.data && r.data.name) || 'your integration') + ' (read-only tools).' };
      }
      if (id === 'slack') {
        const base = (cfg.baseUrl || 'https://slack.com/api').replace(/\/+$/, '');
        const r = await callJson(base + '/auth.test', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + cfg.token, 'Content-Type': 'application/json; charset=utf-8' },
          body: '{}'
        });
        if (!r.ok || (r.data && r.data.ok === false)) {
          return { ok: false, error: httpError('Slack', r) + (r.data && r.data.error ? ' (' + r.data.error + ')' : '') };
        }
        return { ok: true, account: ((r.data && r.data.team) || '') + ((r.data && r.data.user) ? ' · ' + r.data.user : ''), message: 'Connected to Slack workspace ' + ((r.data && r.data.team) || '') + ' as ' + ((r.data && r.data.user) || 'your token') + '.' };
      }
      if (id === 'discord') {
        const base = (cfg.baseUrl || 'https://discord.com/api/v10').replace(/\/+$/, '');
        const r = await callJson(base + '/users/@me', { headers: { Authorization: 'Bot ' + cfg.token } });
        if (!r.ok) return { ok: false, error: httpError('Discord', r) + ' Check it is a bot token and the bot is invited to your server.' };
        const botName = (r.data && (r.data.global_name || r.data.username)) || 'your bot';
        return { ok: true, account: botName, message: 'Connected to Discord as bot ' + botName + '.' };
      }
      return { ok: false, error: 'Unknown connector.' };
    } catch (err) {
      return { ok: false, error: 'Could not reach the service: ' + String(err && err.message || err) };
    }
  }

  async function runConnectorTool(id, cfg, name, args) {
    if (!cfg || !cfg.token) return { ok: false, error: 'That connector has no token yet — add one in Settings > Connectors.' };
    try {
      if (id === 'github') return await github(cfg, name, args || {});
      if (id === 'notion') return await notion(cfg, name, args || {});
      if (id === 'slack') return await slack(cfg, name, args || {});
      if (id === 'discord') return await discord(cfg, name, args || {});
      return { ok: false, error: 'Unknown connector.' };
    } catch (err) {
      return { ok: false, error: 'Connector request failed: ' + String(err && err.message || err) };
    }
  }
  return { runConnectorTool, testConnector };
}

// ---- MCP client (Model Context Protocol, JSON-RPC 2.0) -----------------------
function parseJsonRpcLines(buffer) {
  const messages = [];
  let rest = String(buffer || '');
  let idx;
  while ((idx = rest.indexOf('\n')) >= 0) {
    const line = rest.slice(0, idx).trim();
    rest = rest.slice(idx + 1);
    if (!line) continue;
    try { messages.push(JSON.parse(line)); } catch { /* ignore non-JSON noise */ }
  }
  return { messages, rest };
}
class McpStdioClient {
  constructor(server) {
    this.server = server;
    this.child = null;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.tools = null;
    this.startError = null;
  }
  start() {
    if (this.child) return;
    const env = { ...process.env, ...(this.server.env || {}) };
    this.child = spawn(this.server.command, this.server.args || [], {
      env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
    });
    this.child.stdout.on('data', (chunk) => {
      this.buffer += chunk.toString();
      const parsed = parseJsonRpcLines(this.buffer);
      this.buffer = parsed.rest;
      for (const msg of parsed.messages) {
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message || 'MCP server error'));
          else resolve(msg.result);
        }
      }
    });
    let stderrTail = '';
    this.child.stderr.on('data', (chunk) => { stderrTail = (stderrTail + chunk.toString()).slice(-1000); });
    this.child.on('error', (err) => {
      this.startError = 'Could not start MCP server "' + this.server.name + '": ' + err.message;
      for (const { reject } of this.pending.values()) reject(new Error(this.startError));
      this.pending.clear();
      this.child = null;
      this.tools = null;
    });
    this.child.on('exit', (code) => {
      const msg = 'MCP server "' + this.server.name + '" stopped (exit ' + code + ')' +
        (stderrTail.trim() ? ': ' + stderrTail.trim().slice(-300) : '. Use Restart in Settings > Connectors.');
      for (const { reject } of this.pending.values()) reject(new Error(msg));
      this.pending.clear();
      this.child = null;
      this.tools = null;
    });
  }
  request(method, params, timeoutMs) {
    this.start();
    if (!this.child) return Promise.reject(new Error(this.startError || 'MCP server is not running.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('MCP server "' + this.server.name + '" did not answer ' + method + ' in time.'));
      }, timeoutMs || 30000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); }
      });
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params: params || {} }) + '\n');
    });
  }
  notify(method, params) {
    if (!this.child) return;
    try { this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params: params || {} }) + '\n'); } catch { /* gone */ }
  }
  async initialize() {
    const result = await this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'MindLoom', version: '1.0.0' }
    });
    this.notify('notifications/initialized', {});
    return result;
  }
  async listTools() {
    if (this.tools) return this.tools;
    await this.initialize();
    const result = await this.request('tools/list', {});
    this.tools = Array.isArray(result && result.tools) ? result.tools : [];
    return this.tools;
  }
  async callTool(name, args) {
    if (!this.tools) await this.listTools();
    const result = await this.request('tools/call', { name, arguments: args || {} }, 120000);
    return result;
  }
  stop() {
    if (this.child) {
      try { this.child.kill('SIGTERM'); } catch { /* gone */ }
      this.child = null;
      this.tools = null;
    }
  }
}
async function mcpHttpRequest(server, fetchFn, method, params) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (server.authToken) headers.Authorization = 'Bearer ' + server.authToken;
  const res = await (fetchFn || fetch)(server.url, {
    method: 'POST', headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: params || {} })
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {
    // Streamable HTTP servers may answer with SSE framing.
    for (const line of text.split('\n')) {
      if (line.startsWith('data:')) {
        try { data = JSON.parse(line.slice(5).trim()); } catch { /* keep looking */ }
      }
    }
  }
  if (!res.ok) throw new Error('MCP HTTP server answered HTTP ' + res.status + (text ? ': ' + text.slice(0, 200) : ''));
  if (!data) throw new Error('MCP HTTP server returned no JSON-RPC response.');
  if (data.error) throw new Error(data.error.message || 'MCP server error');
  return data.result;
}
function mcpResultToText(result) {
  if (!result) return '(no result)';
  if (typeof result === 'string') return trimText(result);
  const parts = [];
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      if (item && item.type === 'text') parts.push(item.text || '');
      else if (item && item.type === 'image') parts.push('(image returned by the tool)');
      else if (item) parts.push(JSON.stringify(item).slice(0, 2000));
    }
  }
  if (result.structuredContent) parts.push(JSON.stringify(result.structuredContent).slice(0, 8000));
  if (!parts.length) parts.push(JSON.stringify(result).slice(0, 8000));
  return trimText(parts.join('\n'));
}
module.exports = { createConnectorClient, McpStdioClient, mcpHttpRequest, parseJsonRpcLines, mcpResultToText };
