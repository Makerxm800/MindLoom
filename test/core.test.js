'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { CATALOG, DEFAULT_MODEL, catalogEntry, guessCaps, formatBytes } = require('../shared/catalog');
const { escapeHtml, renderMarkdown } = require('../shared/markdown');
const { validateSettings, validateChats, chatToMarkdown, SYSTEM_PRESETS } = require('../shared/settings');
const { parseDdgResults, parseBingResults, htmlToText, unwrapDdgUrl } = require('../shared/search-parse');

test('catalog: default model present with vision+thinking', () => {
  const def = catalogEntry(DEFAULT_MODEL);
  assert.ok(def, 'default model in catalog');
  assert.strictEqual(def.isDefault, true);
  assert.ok(def.caps.includes('vision'));
  assert.ok(def.caps.includes('thinking'));
  assert.strictEqual(def.sizeGB, 3.3);
});

test('catalog: integrity — unique names, sizes, honest caps', () => {
  const names = CATALOG.map((m) => m.name);
  assert.strictEqual(new Set(names).size, names.length);
  for (const m of CATALOG) {
    assert.ok(m.sizeGB > 0, m.name + ' size');
    assert.ok(m.label && m.blurb && m.ram, m.name + ' fields');
    for (const cap of m.caps) assert.ok(['vision', 'thinking', 'tools', 'code'].includes(cap), m.name + ' cap ' + cap);
  }
  // Text-only models must not claim vision.
  assert.ok(!catalogEntry('llama3.1:8b').caps.includes('vision'));
  assert.ok(!catalogEntry('deepseek-r1:7b').caps.includes('vision'));
});

test('guessCaps: name heuristics', () => {
  assert.ok(guessCaps('qwen3-vl:4b').includes('vision'));
  assert.ok(guessCaps('llava:7b').includes('vision'));
  assert.ok(guessCaps('deepseek-r1:7b').includes('thinking'));
  assert.ok(guessCaps('qwen2.5-coder:7b').includes('code'));
  assert.deepStrictEqual(guessCaps('mistral:7b'), ['tools']);
});

test('formatBytes', () => {
  assert.strictEqual(formatBytes(0), '—');
  assert.strictEqual(formatBytes(3300000000), '3.3 GB');
  assert.strictEqual(formatBytes(512000000), '512 MB');
});

test('markdown: escapes HTML (no injection)', () => {
  const html = renderMarkdown('<script>alert(1)</script> **bold**');
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('<strong>bold</strong>'));
  assert.strictEqual(escapeHtml('<a href="x">'), '&lt;a href=&quot;x&quot;&gt;');
});

test('markdown: code block stays literal, has copy button', () => {
  const html = renderMarkdown('```js\nconst a = "<b>";\n```');
  assert.ok(html.includes('codeblock'));
  assert.ok(html.includes('&lt;b&gt;'));
  assert.ok(html.includes('data-copy-code'));
  assert.ok(html.includes('>js<'));
});

test('markdown: headings, lists, table, links', () => {
  const html = renderMarkdown('# Title\n\n- one\n- two\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n[site](https://example.com) and [bad](javascript:alert(1))');
  assert.ok(html.includes('<h3>Title</h3>'));
  assert.ok(html.includes('<li>one</li>'));
  assert.ok(html.includes('<th>A</th>'));
  assert.ok(html.includes('<td>2</td>'));
  assert.ok(html.includes('href="https://example.com"'));
  assert.ok(!html.includes('href="javascript:'));
});

test('settings: defaults and corruption fallback', () => {
  const d = validateSettings(null);
  assert.strictEqual(d.defaultModel, 'qwen3-vl:4b');
  assert.strictEqual(d.ollamaHost, 'http://localhost:11434');
  assert.strictEqual(validateSettings('garbage').theme, 'dark');
  assert.strictEqual(validateSettings([1, 2]).accent, 'violet');
  const s = validateSettings({ temperature: 99, numCtx: 10, theme: 'neon', ollamaHost: 'ftp://x', systemPreset: 'nope' });
  assert.strictEqual(s.temperature, 2);
  assert.strictEqual(s.numCtx, 512);
  assert.strictEqual(s.theme, 'dark');
  assert.strictEqual(s.ollamaHost, 'http://localhost:11434');
  assert.strictEqual(s.systemPreset, 'default');
  assert.strictEqual(s.systemPrompt, SYSTEM_PRESETS.default);
});

test('chats: validation drops junk, keeps good data', () => {
  const chats = validateChats([
    { id: 'a', title: 'Hi', messages: [
      { role: 'user', content: 'hello', images: ['data:image/png;base64,xx', 'evil'] },
      { role: 'hacker', content: 'no' },
      { role: 'assistant', content: 'hi', sources: [{ title: 'T', url: 'https://example.com' }, { title: 'X', url: 'javascript:1' }] }
    ] },
    { noId: true }, 'junk', null
  ]);
  assert.strictEqual(chats.length, 1);
  assert.strictEqual(chats[0].messages.length, 2);
  assert.deepStrictEqual(chats[0].messages[0].images, ['data:image/png;base64,xx']);
  assert.strictEqual(chats[0].messages[1].sources.length, 1);
  assert.deepStrictEqual(validateChats('nope'), []);
});

test('chat export markdown', () => {
  const md = chatToMarkdown({
    title: 'Test chat',
    messages: [
      { role: 'user', content: 'What is 2+2?' },
      { role: 'assistant', content: '4', thinking: 'adding', sources: [{ title: 'Math', url: 'https://example.com' }] }
    ]
  }, 'MindLoom AI');
  assert.ok(md.startsWith('# Test chat'));
  assert.ok(md.includes('## You'));
  assert.ok(md.includes('## MindLoom AI'));
  assert.ok(md.includes('<summary>Thinking</summary>'));
  assert.ok(md.includes('- [Math](https://example.com)'));
});

const DDG_LITE = `<table>
<tr><td><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Follama.com%2F&amp;rut=abc" class='result-link'>Ollama</a></td></tr>
<tr><td class='result-snippet'>Get up and running with large language models.</td></tr>
<tr><td><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fpage&amp;rut=def" class='result-link'>Example &amp; Page</a></td></tr>
<tr><td class='result-snippet'>A snippet with <b>bold</b> text.</td></tr>
</table>`;

test('search parser: DuckDuckGo Lite fixture', () => {
  const results = parseDdgResults(DDG_LITE, 8);
  assert.strictEqual(results.length, 2);
  assert.strictEqual(results[0].url, 'https://ollama.com/');
  assert.strictEqual(results[0].title, 'Ollama');
  assert.ok(results[0].snippet.includes('large language models'));
  assert.strictEqual(results[1].title, 'Example & Page');
  assert.strictEqual(results[1].snippet, 'A snippet with bold text.');
});

const DDG_HTML = `<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnews.example.org%2Fstory">Big Story</a>
<a class="result__snippet" href="#">Something happened today.</a></div>`;

test('search parser: DuckDuckGo HTML fixture', () => {
  const results = parseDdgResults(DDG_HTML, 8);
  assert.strictEqual(results.length, 1);
  assert.strictEqual(results[0].url, 'https://news.example.org/story');
  assert.strictEqual(results[0].snippet, 'Something happened today.');
});

test('search parser: Bing fixture with redirect unwrap', () => {
  const target = 'https://ollama.com/download';
  const b64 = Buffer.from(target).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const html = `<ol><li class="b_algo"><h2><a target="_blank" href="https://www.bing.com/ck/a?!&amp;&amp;p=xyz&amp;u=a1${b64}&amp;ntb=1">Download Ollama</a></h2>` +
    `<div class="b_caption"><p class="b_lineclamp2">Download Ollama for Windows, macOS and Linux.</p></div></li></ol>`;
  const results = parseBingResults(html, 8);
  assert.strictEqual(results.length, 1);
  assert.strictEqual(results[0].url, target);
  assert.strictEqual(results[0].title, 'Download Ollama');
  assert.ok(results[0].snippet.includes('Windows'));
});

test('search parser: empty/blocked page gives no fake results', () => {
  assert.deepStrictEqual(parseDdgResults('<html><body>Please solve the captcha</body></html>'), []);
  assert.deepStrictEqual(parseBingResults(''), []);
  assert.strictEqual(unwrapDdgUrl('//duckduckgo.com/l/?uddg=https%3A%2F%2Fa.b%2Fc'), 'https://a.b/c');
});

test('htmlToText strips scripts and caps length', () => {
  const text = htmlToText('<html><head><style>x{}</style><script>evil()</script></head><body><h1>Title</h1><p>Hello &amp; welcome to the page.</p><p>' + 'word '.repeat(3000) + '</p></body></html>', 500);
  assert.ok(text.includes('Title'));
  assert.ok(text.includes('Hello & welcome'));
  assert.ok(!text.includes('evil'));
  assert.ok(text.length <= 501);
});

const { PROVIDERS, providerById } = require('../shared/providers');
const { parseSseBuffer, toOpenAiMessages } = require('../shared/openai-parse');

test('providers: preset integrity', () => {
  const ids = PROVIDERS.map((p) => p.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  assert.strictEqual(PROVIDERS[0].id, 'ollama');
  assert.strictEqual(PROVIDERS[0].type, 'free-local');
  assert.strictEqual(PROVIDERS[0].needsKey, false);
  for (const p of PROVIDERS) {
    assert.ok(['free-local', 'free-tier', 'your-key'].includes(p.type), p.id + ' type');
    assert.ok(/^https?:\/\//.test(p.baseUrl), p.id + ' baseUrl ' + p.baseUrl);
    assert.ok(p.name && p.blurb, p.id + ' fields');
    if (p.type === 'free-local' && p.id !== 'custom') assert.strictEqual(p.needsKey, false, p.id);
    if (p.needsKey) assert.ok(/^https:\/\//.test(p.keyUrl), p.id + ' keyUrl');
  }
  assert.strictEqual(providerById('lmstudio').baseUrl, 'http://localhost:1234/v1');
  assert.strictEqual(providerById('anthropic').baseUrl, 'https://api.anthropic.com/v1');
  assert.strictEqual(providerById('gemini').baseUrl, 'https://generativelanguage.googleapis.com/v1beta/openai');
  assert.ok(providerById('custom'));
});

test('sse parser: content + reasoning separation, done, usage', () => {
  const stream =
    'data: {"choices":[{"delta":{"reasoning_content":"thinking step"}}]}\n' +
    'data: {"choices":[{"delta":{"content":"Hello "}}]}\n' +
    'data: {"choices":[{"delta":{"content":"world"},"finish_reason":"stop"}],"usage":{"completion_tokens":12}}\n' +
    'data: [DONE]\n';
  const { events, rest } = parseSseBuffer(stream);
  assert.strictEqual(rest, '');
  assert.strictEqual(events[0].thinking, 'thinking step');
  assert.strictEqual(events.map((e) => e.content).join(''), 'Hello world');
  assert.strictEqual(events[2].usage.tokens, 12);
  assert.strictEqual(events[3].done, true);
});

test('sse parser: split chunks and error surfacing', () => {
  const first = parseSseBuffer('data: {"choices":[{"delta":{"content":"par');
  assert.strictEqual(first.events.length, 0);
  const second = parseSseBuffer(first.rest + 'tial"}}]}\n');
  assert.strictEqual(second.events[0].content, 'partial');
  const err = parseSseBuffer('data: {"error":{"message":"bad key"}}\n');
  assert.strictEqual(err.events[0].error, 'bad key');
});

test('openai messages: vision parts', () => {
  const msgs = toOpenAiMessages([
    { role: 'system', content: 'be nice' },
    { role: 'user', content: 'what is this?', images: ['data:image/png;base64,AAA'] },
    { role: 'assistant', content: 'a circle' }
  ]);
  assert.deepStrictEqual(msgs[0], { role: 'system', content: 'be nice' });
  assert.strictEqual(msgs[1].content[0].type, 'text');
  assert.strictEqual(msgs[1].content[1].type, 'image_url');
  assert.strictEqual(msgs[1].content[1].image_url.url, 'data:image/png;base64,AAA');
});

// ---------- memory / agent / projects / artifacts / browser / connectors ----------
const { validateMemories, parseMemoryCommand, findMemoryMatch, formatMemoryContext } = require('../shared/memory');
const tools = require('../shared/tools');
const { validateProjects, formatProjectContext, validatePrompts } = require('../shared/projects');
const artifacts = require('../shared/artifacts');
const browserUrl = require('../shared/browser-url');
const connectors = require('../shared/connectors');
const { createConnectorClient, McpStdioClient, parseJsonRpcLines, mcpResultToText } = require('../electron/connectors');
const path = require('path');

test('memory: validation, dedupe, corrupt data', () => {
  assert.deepStrictEqual(validateMemories('junk'), []);
  const mems = validateMemories([
    { id: 'a', text: '  My name is Sam ' },
    { id: 'b', text: 'my name is sam' },
    { text: '' }, null, { text: 'x'.repeat(900) }
  ]);
  assert.strictEqual(mems.length, 2);
  assert.strictEqual(mems[0].text, 'My name is Sam');
  assert.strictEqual(mems[1].text.length, 500);
});

test('memory: remember/forget parsing', () => {
  assert.deepStrictEqual(parseMemoryCommand('remember that I like tea'), { action: 'remember', text: 'I like tea' });
  assert.deepStrictEqual(parseMemoryCommand('Remember: my dog is Rex.'), { action: 'remember', text: 'my dog is Rex' });
  assert.deepStrictEqual(parseMemoryCommand('forget that I like tea'), { action: 'forget', text: 'I like tea' });
  assert.strictEqual(parseMemoryCommand('what do you remember about me?'), null);
  assert.strictEqual(parseMemoryCommand('hello'), null);
});

test('memory: forget matching + injection cap', () => {
  const mems = validateMemories([{ text: 'I like green tea' }, { text: 'My name is Sam' }]);
  assert.strictEqual(findMemoryMatch(mems, 'green tea').text, 'I like green tea');
  assert.strictEqual(findMemoryMatch(mems, 'quantum physics'), null);
  const many = validateMemories(Array.from({ length: 50 }, (_, i) => ({ text: 'fact number ' + i + ' ' + 'y'.repeat(120) })));
  const ctx = formatMemoryContext(many, 1000);
  assert.ok(ctx.length < 1300);
  assert.ok(/left out/.test(ctx));
  assert.strictEqual(formatMemoryContext([]), '');
});

test('tools: arg validation blocks unsafe actions', () => {
  assert.strictEqual(tools.validateToolArgs('nope', {}).ok, false);
  assert.strictEqual(tools.validateToolArgs('open_url', { url: 'file:///etc/passwd' }).ok, false);
  assert.strictEqual(tools.validateToolArgs('open_url', { url: 'https://example.com' }).ok, true);
  assert.strictEqual(tools.validateToolArgs('write_text_file', { path: 'x.exe', content: 'hi' }).ok, false);
  assert.strictEqual(tools.validateToolArgs('write_text_file', { path: 'notes.txt', content: 'hi' }).ok, true);
  assert.strictEqual(tools.validateToolArgs('run_command', { command: '' }).ok, false);
  assert.strictEqual(tools.validateToolArgs('run_command', { command: 'echo a\nrm -rf /' }).ok, false);
  assert.strictEqual(tools.validateToolArgs('run_command', { command: 'npm test' }).ok, true);
  assert.strictEqual(tools.validateToolArgs('open_app', { app: 'calc; rm -rf' }).ok, false);
  assert.strictEqual(tools.validateToolArgs('browser_open', { url: 'javascript:alert(1)' }).ok, false);
  assert.strictEqual(tools.validateToolArgs('browser_type', { field: 'password', text: 'x' }).ok, false);
  assert.strictEqual(tools.needsConfirm('run_command'), true);
  assert.strictEqual(tools.needsConfirm('edit_file'), true);
  assert.strictEqual(tools.needsConfirm('read_text_file'), false);
});

test('tools: path traversal blocked by containment check', () => {
  const roots = ['/home/user/Documents', 'C:\\Users\\sam\\Documents'];
  assert.strictEqual(tools.isPathAllowed('/home/user/Documents/notes.txt', roots), true);
  assert.strictEqual(tools.isPathAllowed('/home/user/Documents/../.ssh/id_rsa', roots), false);
  assert.strictEqual(tools.isPathAllowed('/etc/passwd', roots), false);
  assert.strictEqual(tools.isPathAllowed('/home/user/DocumentsEvil/x', roots), false);
  assert.strictEqual(tools.isPathAllowed('C:\\Users\\sam\\Documents\\a.txt', roots), true);
  assert.strictEqual(tools.isPathAllowed('C:\\Users\\sam\\Documents\\..\\secret.txt', roots), false);
});

test('tools: ollama + openai tool-call parsing', () => {
  const ollama = tools.parseOllamaToolCalls({ tool_calls: [{ function: { name: 'read_text_file', arguments: { path: 'a.txt' } } }] });
  assert.strictEqual(ollama[0].name, 'read_text_file');
  assert.deepStrictEqual(ollama[0].args, { path: 'a.txt' });
  let acc = tools.mergeToolCallDeltas([], [{ index: 0, id: 'c1', function: { name: 'search_code', arguments: '{"que' } }]);
  acc = tools.mergeToolCallDeltas(acc, [{ index: 0, function: { arguments: 'ry":"todo"}' } }]);
  const fin = tools.finalizeToolCalls(acc);
  assert.strictEqual(fin[0].name, 'search_code');
  assert.deepStrictEqual(fin[0].args, { query: 'todo' });
});

test('tools: diff generation', () => {
  const diff = tools.makeDiff('a\nb\nc', 'a\nB\nc');
  assert.ok(diff.includes('- b'));
  assert.ok(diff.includes('+ B'));
  assert.ok(diff.includes('  a'));
});

test('settings gating: toggles remove tool categories', () => {
  const base = validateSettings(null);
  const all = tools.toolDefinitionsForSettings(base).map((d) => d.function.name);
  assert.ok(all.includes('run_command') && all.includes('browser_open') && all.includes('take_screenshot'));
  const noCmd = tools.toolDefinitionsForSettings({ ...base, allowCommands: false }).map((d) => d.function.name);
  assert.ok(!noCmd.includes('run_command'));
  const noBrowser = tools.toolDefinitionsForSettings({ ...base, agentBrowserEnabled: false }).map((d) => d.function.name);
  assert.ok(!noBrowser.some((n) => n.startsWith('browser_')));
  const noWrite = tools.toolDefinitionsForSettings({ ...base, agentToolsFilesWrite: false }).map((d) => d.function.name);
  assert.ok(!noWrite.includes('edit_file') && noWrite.includes('read_text_file'));
  const noShot = tools.toolDefinitionsForSettings({ ...base, agentScreenshots: false }).map((d) => d.function.name);
  assert.ok(!noShot.includes('take_screenshot') && !noShot.includes('browser_screenshot'));
  assert.deepStrictEqual(tools.toolDefinitionsForSettings({ ...base, agentModeAvailable: false }), []);
  const s = validateSettings({ maxAgentSteps: 999, agentToolsFilesRead: 'yes' });
  assert.strictEqual(s.maxAgentSteps, 25);
  assert.strictEqual(s.agentToolsFilesRead, true);
});

test('projects: validation + context caps', () => {
  assert.deepStrictEqual(validateProjects('junk'), []);
  const [proj] = validateProjects([{
    id: 'p1', name: 'Game', color: 'neon', icon: 'nope', instructions: 'Be brief.',
    knowledge: [{ name: 'notes.md', text: 'z'.repeat(20000) }, { bad: true }],
    linkedFolder: '/tmp/game'
  }]);
  assert.strictEqual(proj.color, 'violet');
  assert.strictEqual(proj.icon, 'cube');
  assert.strictEqual(proj.knowledge.length, 1);
  const ctx = formatProjectContext(proj, 2000);
  assert.ok(ctx.includes('Be brief.'));
  assert.ok(/truncated|left out/.test(ctx));
  assert.ok(ctx.length < 2600);
  assert.strictEqual(validatePrompts([{ title: 'A', text: 'B' }, { title: '', text: 'x' }]).length, 1);
});

test('artifacts: parser, malformed fences, versioning shape', () => {
  const parsed = artifacts.parseArtifacts('Here:\n```artifact type=html title="My page"\n<h1>Hi</h1>\n```\nDone.');
  assert.strictEqual(parsed.artifacts.length, 1);
  assert.strictEqual(parsed.artifacts[0].type, 'html');
  assert.strictEqual(parsed.artifacts[0].title, 'My page');
  assert.ok(parsed.text.includes('[[artifact:0]]'));
  const malformed = artifacts.parseArtifacts('```artifact type=html title="Empty"\n```');
  assert.strictEqual(malformed.artifacts.length, 0);
  const plain = artifacts.parseArtifacts('just text, no fences');
  assert.strictEqual(plain.artifacts.length, 0);
  const valid = artifacts.validateArtifacts([
    { id: 'a1', type: 'html', title: 'Page', versions: [{ content: '<p>1</p>' }, { content: '<p>2</p>' }] },
    { id: 'bad', versions: [] }, 'junk'
  ]);
  assert.strictEqual(valid.length, 1);
  assert.strictEqual(valid[0].versions.length, 2);
});

test('artifacts: svg sanitized, html CSP locked, markdown escaped', () => {
  const svg = artifacts.sanitizeSvg('<svg onload="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)"><rect/></a></svg>');
  assert.ok(!svg.includes('<script'));
  assert.ok(!svg.includes('onload'));
  assert.ok(!svg.includes('javascript:'));
  const html = artifacts.buildArtifactHtml('<h1>x</h1>');
  assert.ok(html.includes("default-src 'none'"));
  assert.ok(html.includes("connect-src 'none'"));
  const md = renderMarkdown('<script>alert(1)</script>');
  assert.ok(!md.includes('<script>'));
});

test('browser url: normalization, search detection, blocked schemes', () => {
  assert.strictEqual(browserUrl.normalizeAddressInput('example.com').url, 'https://example.com');
  assert.strictEqual(browserUrl.normalizeAddressInput('localhost:3000/x').url, 'http://localhost:3000/x');
  const search = browserUrl.normalizeAddressInput('how to bake bread');
  assert.strictEqual(search.isSearch, true);
  assert.ok(search.url.includes('duckduckgo'));
  assert.strictEqual(browserUrl.normalizeAddressInput('file:///etc/passwd').ok, false);
  assert.strictEqual(browserUrl.normalizeAddressInput('javascript:alert(1)').ok, false);
  assert.strictEqual(browserUrl.validateAgentUrl('data:text/html,hi').ok, false);
  assert.strictEqual(browserUrl.validateAgentUrl('https://example.com').ok, true);
  assert.strictEqual(browserUrl.isSensitiveField({ type: 'password' }), true);
  assert.strictEqual(browserUrl.isSensitiveField({ type: 'text', label: 'One-time code' }), true);
  assert.strictEqual(browserUrl.isSensitiveField({ type: 'text', label: 'Search' }), false);
});

test('connectors: store + mcp validation, confirm heuristic, namespacing', () => {
  const store = connectors.validateConnectorStore({
    github: { enabled: true, token: 'abc', baseUrl: 'https://api.github.com/' },
    evil: { enabled: true, token: 'x' }
  });
  assert.strictEqual(store.github.enabled, true);
  assert.strictEqual(store.evil, undefined);
  const defs = connectors.connectorToolDefinitions(store).map((d) => d.function.name);
  assert.ok(defs.includes('github_list_repos'));
  assert.ok(!defs.includes('slack_send_message'));
  const servers = connectors.validateMcpServers([
    { id: 'roblox-studio', name: 'Roblox Studio', type: 'stdio', command: 'cmd.exe', args: ['/c', 'x.bat'], preset: 'roblox-studio', enabled: true },
    { name: 'no id' }, 'junk'
  ]);
  assert.strictEqual(servers.length, 1);
  assert.strictEqual(servers[0].preset, 'roblox-studio');
  assert.strictEqual(servers[0].confirmEvery, true);
  assert.strictEqual(connectors.mcpToolNeedsConfirm({ confirmEvery: false }, 'delete_script'), true);
  assert.strictEqual(connectors.mcpToolNeedsConfirm({ confirmEvery: false }, 'get_tree'), false);
  assert.strictEqual(connectors.mcpToolNeedsConfirm({ confirmEvery: true }, 'get_tree'), true);
  assert.strictEqual(connectors.mcpToolName('roblox-studio', 'run_luau'), 'mcp__roblox-studio__run_luau');
  assert.deepStrictEqual(connectors.parseMcpToolName('mcp__roblox-studio__run_luau'),
    { serverId: 'roblox-studio', toolName: 'run_luau' });
});

test('roblox preset: per-platform command + LOCALAPPDATA expansion', () => {
  const win = connectors.robloxPresetCommand('win32', { LOCALAPPDATA: 'C:\\Users\\sam\\AppData\\Local' });
  assert.strictEqual(win.available, true);
  assert.strictEqual(win.command, 'cmd.exe');
  assert.deepStrictEqual(win.args, ['/c', 'C:\\Users\\sam\\AppData\\Local\\Roblox\\mcp.bat']);
  const mac = connectors.robloxPresetCommand('darwin', {});
  assert.strictEqual(mac.command, '/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP');
  const linux = connectors.robloxPresetCommand('linux', {});
  assert.strictEqual(linux.available, false);
  assert.ok(/does not run on Linux/.test(linux.reason));
  const fsPreset = connectors.filesystemPresetCommand('/home/sam/docs');
  assert.strictEqual(fsPreset.command, 'npx');
  assert.ok(fsPreset.args.includes('@modelcontextprotocol/server-filesystem'));
});

test('connectors: github/notion/slack request shapes (mock HTTP)', async () => {
  const calls = [];
  const mockFetch = async (url, opts) => {
    calls.push({ url, opts: opts || {} });
    let data = {};
    if (url.endsWith('/user')) data = { login: 'sam' };
    else if (url.includes('/user/repos')) data = [{ full_name: 'sam/app', description: 'd', language: 'JS', private: false, updated_at: '2026-01-01' }];
    else if (url.includes('/contents/')) data = { type: 'file', content: Buffer.from('hello file').toString('base64') };
    else if (url.endsWith('/users/me')) data = { name: 'Sam Integration' };
    else if (url.endsWith('/search')) data = { results: [{ id: 'p1', url: 'https://notion.so/p1', properties: { Name: { type: 'title', title: [{ plain_text: 'Notes' }] } } }] };
    else if (url.endsWith('/auth.test')) data = { ok: true, team: 'Team', user: 'sam' };
    else if (url.includes('/conversations.list')) data = { ok: true, channels: [{ id: 'C1', name: 'general', is_private: false }] };
    else if (url.endsWith('/chat.postMessage')) data = { ok: true, ts: '123.4' };
    return { ok: true, status: 200, text: async () => JSON.stringify(data) };
  };
  const client = createConnectorClient(mockFetch);
  const ghTest = await client.testConnector('github', { token: 'tok' });
  assert.ok(ghTest.message.includes('sam'));
  assert.strictEqual(calls[0].opts.headers.Authorization, 'Bearer tok');
  const repos = await client.runConnectorTool('github', { token: 'tok' }, 'github_list_repos', {});
  assert.strictEqual(repos.result.repos[0].fullName, 'sam/app');
  const file = await client.runConnectorTool('github', { token: 'tok' }, 'github_read_file', { repo: 'sam/app', path: 'README.md' });
  assert.strictEqual(file.result.content, 'hello file');
  const notion = await client.runConnectorTool('notion', { token: 'tok' }, 'notion_search', { query: 'notes' });
  assert.strictEqual(notion.result.pages[0].title, 'Notes');
  const notionCall = calls.find((c) => c.url.endsWith('/search'));
  assert.strictEqual(notionCall.opts.headers['Notion-Version'], '2022-06-28');
  const slack = await client.runConnectorTool('slack', { token: 'tok' }, 'slack_list_channels', {});
  assert.strictEqual(slack.result.channels[0].name, 'general');
  const sent = await client.runConnectorTool('slack', { token: 'tok' }, 'slack_send_message', { channel: 'C1', text: 'hi' });
  assert.strictEqual(sent.result.sent, true);
});

test('mcp: json-rpc framing + fake stdio server (roblox-style)', async () => {
  const parsed = parseJsonRpcLines('{"jsonrpc":"2.0","id":1,"result":{}}\nnot json\n{"jsonrpc":"2.0","id":2,"result":{"tools":[]}}\n{"partial"');
  assert.strictEqual(parsed.messages.length, 2);
  assert.strictEqual(mcpResultToText({ content: [{ type: 'text', text: 'hello' }] }), 'hello');
  const client = new McpStdioClient({
    id: 'fake', name: 'Fake Roblox_Studio',
    command: process.execPath,
    args: [path.join(__dirname, 'fixtures', 'mcp-server.js')],
    env: {}
  });
  try {
    const toolsList = await client.listTools();
    assert.ok(toolsList.map((t) => t.name).includes('echo_text'));
    const result = await client.callTool('add_numbers', { a: 2, b: 40 });
    assert.strictEqual(mcpResultToText(result), '42');
  } finally {
    client.stop();
  }
});
