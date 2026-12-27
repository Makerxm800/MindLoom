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
    if (p.builtin) assert.strictEqual(p.baseUrl, '', 'builtin has no server URL');
    else assert.ok(/^https?:\/\//.test(p.baseUrl), p.id + ' baseUrl ' + p.baseUrl);
    assert.ok(p.name && p.blurb, p.id + ' fields');
    if (p.type === 'free-local' && p.id !== 'custom') assert.strictEqual(p.needsKey, false, p.id);
    if (p.needsKey) assert.ok(/^https:\/\//.test(p.keyUrl), p.id + ' keyUrl');
  }
  assert.strictEqual(providerById('lmstudio').baseUrl, 'http://localhost:1234/v1');
  assert.strictEqual(providerById('anthropic').baseUrl, 'https://api.anthropic.com/v1');
  assert.strictEqual(providerById('gemini').baseUrl, 'https://generativelanguage.googleapis.com/v1beta/openai');
  assert.ok(providerById('custom'));
  assert.strictEqual(providerById('builtin').name, 'MindLoom Built-in');
  assert.strictEqual(providerById('builtin').needsKey, false);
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

// ---------- Round 2 ----------
const builtin = require('../shared/builtin-models');
const skills = require('../shared/skills');
const tabs = require('../shared/tabs');
const google = require('../shared/google');
const settingsCentre = require('../shared/settings-centre');
const { createGoogleClient } = require('../electron/google');

test('builtin models: catalog integrity + honest caps', () => {
  const ids = builtin.BUILTIN_MODELS.map((m) => m.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  assert.ok(builtin.BUILTIN_MODELS.length >= 8);
  for (const m of builtin.BUILTIN_MODELS) {
    assert.ok(m.id.endsWith('-MLC'), m.id + ' is a WebLLM id');
    assert.ok(m.sizeGB > 0 && m.vramGB > 0 && m.label && m.blurb && m.note, m.id + ' fields');
    for (const cap of m.caps) assert.ok(['vision', 'thinking', 'tools', 'code'].includes(cap), m.id + ' cap');
  }
  // Only the vision model claims vision; only Hermes claims tools.
  assert.deepStrictEqual(builtin.BUILTIN_MODELS.filter((m) => m.caps.includes('vision')).map((m) => m.id),
    ['Phi-3.5-vision-instruct-q4f16_1-MLC']);
  assert.deepStrictEqual(builtin.BUILTIN_MODELS.filter((m) => m.caps.includes('tools')).map((m) => m.id),
    ['Hermes-3-Llama-3.1-8B-q4f16_1-MLC']);
  assert.ok(builtin.builtinCaps('Qwen3-4B-q4f16_1-MLC').includes('thinking'));
  assert.ok(!builtin.builtinCaps('Llama-3.2-1B-Instruct-q4f16_1-MLC').includes('vision'));
  assert.strictEqual(builtin.BUILTIN_MODELS.filter((m) => m.recommended).length, 1);
});

test('builtin models: store validation + download state machine', () => {
  const store = builtin.validateBuiltinStore({
    downloaded: ['Qwen3-4B-q4f16_1-MLC', 'nope-model', 'Qwen3-4B-q4f16_1-MLC'],
    currentModel: 'nope-model', isDefault: true
  });
  assert.deepStrictEqual(store.downloaded, ['Qwen3-4B-q4f16_1-MLC']);
  assert.strictEqual(store.currentModel, 'Qwen3-4B-q4f16_1-MLC');
  assert.strictEqual(store.isDefault, true);
  assert.deepStrictEqual(builtin.validateBuiltinStore('junk'), { downloaded: [], currentModel: '', isDefault: false });
  let st = builtin.builtinDownloadReducer(null, { type: 'start' });
  assert.strictEqual(st.status, 'downloading');
  st = builtin.builtinDownloadReducer(st, { type: 'progress', progress: 0.4, text: 'Fetching param cache' });
  assert.strictEqual(st.progress, 0.4);
  st = builtin.builtinDownloadReducer(st, { type: 'progress', progress: 0.2, text: 'Fetching' });
  assert.strictEqual(st.progress, 0.4, 'progress never goes backwards');
  st = builtin.builtinDownloadReducer(st, { type: 'progress', progress: 1, text: 'Loading GPU shader modules' });
  assert.strictEqual(st.status, 'loading');
  st = builtin.builtinDownloadReducer(st, { type: 'cancel' });
  assert.strictEqual(st.status, 'cancelling');
  assert.ok(builtin.builtinIsBusy(st));
  st = builtin.builtinDownloadReducer(st, { type: 'cancelled' });
  assert.strictEqual(st.status, 'idle');
  st = builtin.builtinDownloadReducer({ status: 'downloading', progress: 0.5 }, { type: 'error', error: 'boom' });
  assert.strictEqual(st.status, 'error');
  assert.strictEqual(st.error, 'boom');
  assert.ok(/Ollama/.test(builtin.builtinUnavailableReason({ ok: false, reason: 'no-webgpu' })));
  assert.strictEqual(builtin.builtinUnavailableReason({ ok: true }), '');
});

test('builtin models: think-tag stream splitter', () => {
  const sp = builtin.createThinkSplitter();
  let out = sp.feed('<thi');
  assert.deepStrictEqual(out, { thinking: '', content: '' });
  out = sp.feed('nk>reasoning here</thi');
  assert.strictEqual(out.thinking, 'reasoning here');
  out = sp.feed('nk>Answer **now**');
  assert.strictEqual(out.content, 'Answer **now**');
  const sp2 = builtin.createThinkSplitter();
  assert.strictEqual(sp2.feed('Plain answer').content, 'Plain answer');
  const sp3 = builtin.createThinkSplitter();
  const first = sp3.feed('<think>unfinished');
  assert.strictEqual(first.thinking + sp3.flush().thinking, 'unfinished');
});

test('connectors: registry categories, status, search filter', () => {
  const entries = connectors.connectorRegistry({
    settings: { memoryEnabled: true, agentBrowserEnabled: true, webSearchDefault: false, agentToolsFilesRead: true, agentScreenshots: true },
    connectorStore: { github: { enabled: true, token: 'tok', account: 'sam' } },
    googleStore: { gmail: { enabled: true, clientId: 'cid', refreshToken: 'rt', account: 'sam@example.com' } },
    mcpServers: [
      { id: 'roblox-studio', name: 'Roblox Studio', preset: 'roblox-studio', enabled: true, type: 'stdio', command: 'x', args: [] },
      { id: 'mine', name: 'My Server', preset: '', enabled: false, type: 'http', url: 'https://example.com/mcp', command: '', args: [] }
    ],
    googleServices: google.GOOGLE_SERVICES
  });
  const byId = Object.fromEntries(entries.map((e) => [e.id, e]));
  assert.strictEqual(byId['token-github'].status, 'connected');
  assert.strictEqual(byId['token-github'].account, 'sam');
  assert.strictEqual(byId['token-github'].category, 'developer');
  assert.strictEqual(byId['google-gmail'].status, 'connected');
  assert.strictEqual(byId['google-gmail'].account, 'sam@example.com');
  assert.strictEqual(byId['google-drive'].status, 'not-connected');
  assert.strictEqual(byId['token-discord'].category, 'chat');
  assert.strictEqual(byId['preset-roblox-studio'].category, 'games');
  assert.strictEqual(byId['mcp-mine'].category, 'custom');
  assert.strictEqual(byId['builtin-memory'].status, 'on');
  assert.strictEqual(byId['builtin-websearch'].status, 'off');
  for (const cat of ['builtin', 'google', 'productivity', 'developer', 'chat', 'games', 'custom']) {
    assert.ok(entries.some((e) => e.category === cat), 'category ' + cat);
  }
  assert.ok(connectors.filterConnectors(entries, 'gmail', 'all').some((e) => e.id === 'google-gmail'));
  assert.ok(connectors.filterConnectors(entries, '', 'google').every((e) => e.category === 'google'));
  assert.strictEqual(connectors.filterConnectors(entries, 'zzzz', 'all').length, 0);
});

test('google: OAuth URL, redirect parse, token parse, refresh decision', () => {
  const url = google.buildGoogleAuthUrl({
    clientId: 'cid.apps.googleusercontent.com',
    redirectUri: 'http://127.0.0.1:54321/oauth2callback',
    scopes: google.GOOGLE_SCOPES.gmail, state: 'state123'
  });
  const parsed = new URL(url);
  assert.strictEqual(parsed.origin + parsed.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.strictEqual(parsed.searchParams.get('client_id'), 'cid.apps.googleusercontent.com');
  assert.strictEqual(parsed.searchParams.get('redirect_uri'), 'http://127.0.0.1:54321/oauth2callback');
  assert.strictEqual(parsed.searchParams.get('access_type'), 'offline');
  assert.ok(parsed.searchParams.get('scope').includes('gmail.readonly'));
  assert.ok(parsed.searchParams.get('scope').includes('gmail.send'));
  assert.deepStrictEqual(
    google.parseOAuthRedirect('http://127.0.0.1:54321/oauth2callback?code=abc&state=state123', 'state123'),
    { ok: true, code: 'abc' });
  assert.strictEqual(google.parseOAuthRedirect('http://127.0.0.1/x?code=abc&state=wrong', 'state123').ok, false);
  assert.strictEqual(google.parseOAuthRedirect('http://127.0.0.1/x?error=access_denied', 's').ok, false);
  const tok = google.parseTokenResponse({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 }, 1000000);
  assert.strictEqual(tok.ok, true);
  assert.strictEqual(tok.expiresAt, 1000000 + 3600000);
  assert.strictEqual(google.parseTokenResponse({ error: 'invalid_grant', error_description: 'bad' }).ok, false);
  assert.strictEqual(google.tokenNeedsRefresh({ accessToken: 'at', expiresAt: Date.now() + 3600000 }), false);
  assert.strictEqual(google.tokenNeedsRefresh({ accessToken: 'at', expiresAt: Date.now() - 1000 }), true);
  assert.strictEqual(google.tokenNeedsRefresh({}), true);
  const store = google.validateGoogleStore({ gmail: { enabled: true, clientId: ' cid ', refreshToken: 'rt' }, evil: { refreshToken: 'x' } });
  assert.strictEqual(store.gmail.clientId, 'cid');
  assert.strictEqual(store.evil, undefined);
  const defs = google.googleToolDefinitions({ gmail: { enabled: true, refreshToken: 'rt' }, drive: { enabled: false, refreshToken: 'rt' } })
    .map((d) => d.function.name);
  assert.ok(defs.includes('gmail_send'));
  assert.ok(!defs.includes('drive_search'));
});

test('google: API shapes — gmail parse/send, drive, calendar', () => {
  assert.ok(google.gmailSearchUrl('from:anna invoice', 5).includes('q=from%3Aanna%20invoice'));
  const msg = google.parseGmailMessage({
    id: 'm1', snippet: 'hi there',
    payload: {
      headers: [{ name: 'From', value: 'Anna <a@example.com>' }, { name: 'Subject', value: 'Invoice' }],
      mimeType: 'multipart/alternative',
      parts: [{ mimeType: 'text/plain', body: { data: google.encodeBase64Url('Hello body') } }]
    }
  });
  assert.strictEqual(msg.subject, 'Invoice');
  assert.strictEqual(msg.body, 'Hello body');
  const raw = google.decodeBase64Url(google.buildGmailSendRaw({ to: 'a@example.com', subject: 'Hi\nBcc: evil', body: 'Text' }));
  assert.ok(raw.includes('To: a@example.com'));
  assert.ok(!/^Bcc:/m.test(raw), 'header injection stripped');
  assert.ok(google.driveSearchUrl("o'brien").includes('drive'));
  assert.deepStrictEqual(google.driveReadPlan({ mimeType: 'application/vnd.google-apps.document' }), { kind: 'export', mimeType: 'text/plain' });
  assert.strictEqual(google.driveReadPlan({ mimeType: 'application/pdf' }).kind, 'unsupported');
  const events = google.parseCalendarEvents({ items: [{ id: 'e1', summary: 'Dentist', start: { dateTime: '2026-12-20T15:00:00Z' }, end: { dateTime: '2026-12-20T16:00:00Z' } }] });
  assert.strictEqual(events[0].title, 'Dentist');
  const ev = google.buildCalendarEvent({ title: 'Dentist', start: '2026-12-20T15:00:00', end: '2026-12-20T16:00:00' });
  assert.strictEqual(ev.summary, 'Dentist');
  assert.strictEqual(ev.start.dateTime, '2026-12-20T15:00:00');
});

test('google: client mock — refresh, gmail search/send, calendar create', async () => {
  const calls = [];
  const mockFetch = async (url, opts) => {
    calls.push({ url, opts: opts || {} });
    let data = {};
    if (url.includes('oauth2.googleapis.com/token')) data = { access_token: 'fresh-at', expires_in: 3600 };
    else if (url.includes('/messages?q=')) data = { messages: [{ id: 'm1' }] };
    else if (url.includes('/messages/m1')) data = { id: 'm1', snippet: 's', payload: { headers: [{ name: 'Subject', value: 'Invoice' }], mimeType: 'text/plain', body: { data: google.encodeBase64Url('Body text') } } };
    else if (url.endsWith('/messages/send')) data = { id: 'sent1' };
    else if (url.includes('/calendar/v3/calendars/primary/events') && opts.method === 'POST') data = { id: 'ev1', htmlLink: 'https://calendar.google.com/ev1' };
    else if (url.includes('/calendar/v3/calendars/primary/events')) data = { items: [{ id: 'e1', summary: 'Dentist', start: { dateTime: '2026-12-20T15:00:00Z' }, end: {} }] };
    else if (url.includes('/drive/v3/files?q=')) data = { files: [{ id: 'f1', name: 'Notes', mimeType: 'application/vnd.google-apps.document' }] };
    return { ok: true, status: 200, text: async () => JSON.stringify(data) };
  };
  const client = createGoogleClient(mockFetch);
  const staleCfg = { clientId: 'cid', clientSecret: 'secret', accessToken: 'old', refreshToken: 'rt', expiresAt: Date.now() - 1000 };
  const search = await client.runTool('gmail', staleCfg, 'gmail_search', { query: 'invoice' });
  assert.strictEqual(search.ok, true);
  assert.strictEqual(search.result.messages[0].subject, 'Invoice');
  assert.strictEqual(search.tokens.accessToken, 'fresh-at', 'refreshed tokens returned for persistence');
  assert.strictEqual(search.tokens.refreshToken, 'rt', 'refresh token preserved');
  const tokenCall = calls.find((c) => c.url.includes('oauth2.googleapis.com/token'));
  assert.ok(String(tokenCall.opts.body).includes('grant_type=refresh_token'));
  const freshCfg = { ...staleCfg, accessToken: 'fresh-at', expiresAt: Date.now() + 3600000 };
  const sent = await client.runTool('gmail', freshCfg, 'gmail_send', { to: 'a@example.com', subject: 'Hi', body: 'Text' });
  assert.strictEqual(sent.result.sent, true);
  const badSend = await client.runTool('gmail', freshCfg, 'gmail_send', { to: 'not-an-email', subject: 'Hi', body: 'Text' });
  assert.strictEqual(badSend.ok, false);
  const created = await client.runTool('calendar', freshCfg, 'calendar_create_event',
    { title: 'Dentist', start: '2026-12-20T15:00:00', end: '2026-12-20T16:00:00' });
  assert.strictEqual(created.result.created, true);
  const drive = await client.runTool('drive', freshCfg, 'drive_search', { query: 'notes' });
  assert.strictEqual(drive.result.files[0].name, 'Notes');
  const notConnected = await client.runTool('gmail', {}, 'gmail_search', { query: 'x' });
  assert.strictEqual(notConnected.ok, false);
});

test('discord: request shapes (mock HTTP)', async () => {
  const calls = [];
  const mockFetch = async (url, opts) => {
    calls.push({ url, opts: opts || {} });
    let data = {};
    if (url.endsWith('/users/@me')) data = { username: 'mindloom-bot' };
    else if (url.endsWith('/users/@me/guilds')) data = [{ id: '111111111', name: 'My Server' }];
    else if (url.includes('/guilds/111111111/channels')) data = [
      { id: '222222222', name: 'general', type: 0 }, { id: '333333333', name: 'voice', type: 2 }];
    else if (url.includes('/channels/222222222/messages') && opts.method === 'POST') data = { id: '999' };
    else if (url.includes('/channels/222222222/messages')) data = [{ author: { username: 'sam' }, content: 'hello discord', timestamp: '2026-12-19T00:00:00Z' }];
    return { ok: true, status: 200, text: async () => JSON.stringify(data) };
  };
  const client = createConnectorClient(mockFetch);
  const t = await client.testConnector('discord', { token: 'bottok' });
  assert.ok(t.message.includes('mindloom-bot'));
  assert.strictEqual(calls[0].opts.headers.Authorization, 'Bot bottok');
  const servers = await client.runConnectorTool('discord', { token: 'bottok' }, 'discord_list_servers', {});
  assert.strictEqual(servers.result.servers[0].name, 'My Server');
  const channels = await client.runConnectorTool('discord', { token: 'bottok' }, 'discord_list_channels', { guildId: '111111111' });
  assert.deepStrictEqual(channels.result.channels.map((c) => c.name), ['general']);
  const msgs = await client.runConnectorTool('discord', { token: 'bottok' }, 'discord_read_messages', { channelId: '222222222' });
  assert.strictEqual(msgs.result.messages[0].text, 'hello discord');
  const sent = await client.runConnectorTool('discord', { token: 'bottok' }, 'discord_send_message', { channelId: '222222222', text: 'hi' });
  assert.strictEqual(sent.result.sent, true);
  const bad = await client.runConnectorTool('discord', { token: 'bottok' }, 'discord_read_messages', { channelId: 'general' });
  assert.strictEqual(bad.ok, false);
});

test('tabs: open/close/pin/group/reorder/close-others/prune + persistence shape', () => {
  let n = 0;
  const makeId = () => 't' + (++n);
  let store = tabs.validateTabStore(null);
  store = tabs.openTab(store, 'chat-a', makeId);
  store = tabs.openTab(store, 'chat-b', makeId);
  store = tabs.openTab(store, 'chat-c', makeId);
  assert.strictEqual(store.tabs.length, 3);
  assert.strictEqual(tabs.activeTab(store).chatId, 'chat-c');
  store = tabs.openTab(store, 'chat-a', makeId);
  assert.strictEqual(store.tabs.length, 3, 'reopening focuses existing tab');
  assert.strictEqual(tabs.activeTab(store).chatId, 'chat-a');
  const tabB = tabs.tabForChat(store, 'chat-b');
  store = tabs.setTabPinned(store, tabB.id, true);
  assert.strictEqual(store.tabs[0].chatId, 'chat-b', 'pinned first');
  const tabA = tabs.tabForChat(store, 'chat-a');
  store = tabs.createGroup(store, tabA.id, 'Work', 'teal', makeId);
  assert.strictEqual(store.groups.length, 1);
  assert.strictEqual(store.groups[0].name, 'Work');
  const tabC = tabs.tabForChat(store, 'chat-c');
  store = tabs.assignTabToGroup(store, tabC.id, store.groups[0].id);
  store = tabs.updateGroup(store, store.groups[0].id, { collapsed: true, color: 'rose' });
  assert.strictEqual(store.groups[0].collapsed, true);
  assert.strictEqual(store.groups[0].color, 'rose');
  // Round-trip through JSON like localStorage.
  const restored = tabs.validateTabStore(JSON.parse(JSON.stringify(store)));
  assert.strictEqual(restored.tabs.length, 3);
  assert.strictEqual(restored.groups[0].collapsed, true);
  assert.strictEqual(restored.tabs[0].pinned, true);
  // Reorder within unpinned zone; pinned zone protected.
  const orderBefore = restored.tabs.map((t) => t.chatId).join(',');
  let moved = tabs.moveTab(restored, tabs.tabForChat(restored, 'chat-c').id, tabs.tabForChat(restored, 'chat-a').id);
  assert.notStrictEqual(moved.tabs.map((t) => t.chatId).join(','), orderBefore);
  moved = tabs.moveTab(restored, tabs.tabForChat(restored, 'chat-a').id, tabs.tabForChat(restored, 'chat-b').id);
  assert.strictEqual(moved.tabs.map((t) => t.chatId).join(','), orderBefore, 'cannot drag into pinned zone');
  // Close active picks a neighbour; close others keeps pinned.
  let closed = tabs.closeTab(restored, restored.activeTabId);
  assert.strictEqual(closed.tabs.length, 2);
  assert.ok(closed.activeTabId);
  let others = tabs.closeOtherTabs(restored, tabs.tabForChat(restored, 'chat-a').id);
  assert.deepStrictEqual(others.tabs.map((t) => t.chatId).sort(), ['chat-a', 'chat-b']);
  let pruned = tabs.pruneTabs(restored, ['chat-b']);
  assert.deepStrictEqual(pruned.tabs.map((t) => t.chatId), ['chat-b']);
  assert.strictEqual(pruned.groups.length, 0, 'empty groups dropped');
  // Junk validation.
  assert.deepStrictEqual(tabs.validateTabStore({ tabs: [{ id: 'x' }, 'junk'], groups: 'no' }).tabs, []);
});

test('skills: built-ins, store, injection, slash command, import/export', () => {
  const names = skills.BUILTIN_SKILLS.map((s) => s.name);
  for (const expected of ['Code Helper', 'Roblox Luau', 'Writing', 'Research', 'Study / Teacher', 'Image Prompts', 'GitHub Helper']) {
    assert.ok(names.includes(expected), expected);
  }
  for (const s of skills.BUILTIN_SKILLS) assert.ok(s.description && s.instructions.length > 80, s.id);
  const store = skills.validateSkillsStore({
    custom: [
      { id: 'mine', name: 'Mine', description: 'd', instructions: 'Do mine things.', enabled: true },
      { id: 'code-helper', name: 'Shadow', instructions: 'evil' },
      { id: 'bad', name: '', instructions: '' }
    ],
    disabledBuiltins: ['writing', 'nope']
  });
  assert.strictEqual(store.custom.length, 1, 'custom cannot shadow built-in');
  assert.deepStrictEqual(store.disabledBuiltins, ['writing']);
  assert.strictEqual(skills.skillById(store, 'writing').enabled, false);
  const ctx = skills.formatSkillsContext(store, ['code-helper', 'writing', 'mine', 'missing']);
  assert.ok(ctx.includes('Active skill: Code Helper'));
  assert.ok(ctx.includes('Do mine things.'));
  assert.ok(!ctx.includes('Active skill: Writing'), 'disabled skill not injected');
  assert.strictEqual(skills.formatSkillsContext(store, []), '');
  assert.deepStrictEqual(skills.parseSkillCommand('/skill code'), { action: 'toggle', query: 'code' });
  assert.deepStrictEqual(skills.parseSkillCommand('/skill off'), { action: 'off', query: '' });
  assert.deepStrictEqual(skills.parseSkillCommand('/skills'), { action: 'list', query: '' });
  assert.strictEqual(skills.parseSkillCommand('hello /skill'), null);
  assert.strictEqual(skills.findSkillByQuery(store, 'roblox').id, 'roblox-luau');
  assert.strictEqual(skills.findSkillByQuery(store, 'writing'), null, 'disabled skill not found');
  const md = skills.skillToMarkdown(skills.skillById(store, 'mine'));
  const imported = skills.skillFromMarkdown(md, 'mine.md');
  assert.strictEqual(imported.name, 'Mine');
  assert.strictEqual(imported.instructions, 'Do mine things.');
  const fromHeading = skills.skillFromMarkdown('# Homework\n\nHelp with homework step by step.', 'homework.md');
  assert.strictEqual(fromHeading.name, 'Homework');
  assert.strictEqual(skills.skillFromMarkdown('', 'x.md'), null);
  // Chat skillIds survive chat validation.
  const chats = validateChats([{ id: 'c1', title: 't', skillIds: ['code-helper', 'code-helper', 'bad id!'], messages: [] }]);
  assert.deepStrictEqual(chats[0].skillIds, ['code-helper']);
});

test('settings centre: sections, card mapping, search ranking', () => {
  const ids = settingsCentre.SETTINGS_SECTIONS.map((s) => s.id);
  assert.deepStrictEqual(ids, ['assistant', 'models', 'agent', 'browser', 'connectors', 'skills', 'memory', 'appearance', 'voice', 'updates', 'about']);
  assert.strictEqual(settingsCentre.sectionForCard('Connectors'), 'connectors');
  assert.strictEqual(settingsCentre.sectionForCard('Skills'), 'skills');
  assert.strictEqual(settingsCentre.sectionForCard('Providers'), 'models');
  assert.strictEqual(settingsCentre.sectionForCard('Assistant extras'), 'memory');
  assert.strictEqual(settingsCentre.sectionForCard('Something new'), 'assistant');
  const index = [
    { title: 'Theme', section: 'appearance', sectionLabel: 'Appearance', keywords: 'Appearance' },
    { title: 'Calm Motion', section: 'appearance', sectionLabel: 'Appearance', keywords: 'Appearance theme' },
    { title: 'Memory', section: 'memory', sectionLabel: 'Memory', keywords: 'Assistant extras' }
  ];
  assert.strictEqual(settingsCentre.searchSettings(index, 'theme')[0].title, 'Theme');
  assert.strictEqual(settingsCentre.searchSettings(index, 'memo')[0].title, 'Memory');
  assert.deepStrictEqual(settingsCentre.searchSettings(index, ''), []);
  assert.deepStrictEqual(settingsCentre.searchSettings(index, 'zzzz'), []);
});

const caps = require('../shared/capabilities');
test('capabilities: ollama /api/show normalization', () => {
  assert.deepStrictEqual(caps.normalizeOllamaCaps(['completion','vision','thinking','tools']),
    { vision:true, thinking:true, tools:true, code:false, known:true, source:'ollama-show' });
  assert.strictEqual(caps.normalizeOllamaCaps(['completion']).vision, false);
  assert.strictEqual(caps.normalizeOllamaCaps(null), null);
});
test('capabilities: provider model heuristics + unknown', () => {
  assert.strictEqual(caps.providerModelCaps('anthropic','claude-sonnet-4-5').vision, true);
  assert.strictEqual(caps.providerModelCaps('groq','llama-3.3-70b-versatile').thinking, false);
  assert.strictEqual(caps.providerModelCaps('groq','llama-3.3-70b-versatile').tools, true);
  assert.strictEqual(caps.providerModelCaps('deepseek','deepseek-reasoner').thinking, true);
  assert.strictEqual(caps.providerModelCaps('openai','gpt-4o-mini').vision, true);
  assert.strictEqual(caps.providerModelCaps('custom','some-random-model').vision, null);
  assert.strictEqual(caps.providerModelCaps('lmstudio','').known, false);
});
test('capabilities: feature gates disable unsupported, app features stay on', () => {
  const g = caps.featureGates({ vision:false, thinking:false, tools:false, known:true }, 'Phi-4');
  assert.strictEqual(g.thinking.enabled, false);
  assert.match(g.vision.reason, /Phi-4 does not support image/);
  assert.strictEqual(g.tools.enabled, false);
  assert.strictEqual(g.webSearch.enabled, true);
  assert.strictEqual(g.createImage.enabled, true);
  const u = caps.featureGates({ vision:null, thinking:null, tools:null, known:false }, 'Custom');
  assert.strictEqual(u.thinking.enabled, true);
  assert.strictEqual(u.thinking.unknown, true);
});
test('capabilities: strip images only when vision known-unsupported', () => {
  const msgs=[{role:'user',content:'hi',images:['abc']},{role:'user',content:'',images:['x']}];
  const out=caps.stripImagesIfNoVision(msgs,{vision:false});
  assert.ok(!out[0].images && out[0].content==='hi');
  assert.match(out[1].content,/cannot see images/);
  assert.strictEqual(caps.stripImagesIfNoVision(msgs,{vision:true}), msgs);
  assert.strictEqual(caps.stripImagesIfNoVision(msgs,{vision:null}), msgs);
});

const effort = require('../shared/effort');
test('effort: only thinking models support it', () => {
  assert.strictEqual(effort.effortSupport({thinking:true},'ollama','qwen3-vl:4b','Qwen3-VL').enabled, true);
  const no = effort.effortSupport({thinking:false},'ollama','phi4:14b','Phi-4');
  assert.strictEqual(no.enabled, false);
  assert.match(no.reason, /no thinking/);
});
test('effort: real params per provider/level', () => {
  const s={temperature:0.7,numCtx:8192};
  assert.strictEqual(effort.effortParams('fast','ollama',s).think, false);
  assert.strictEqual(effort.effortParams('fast','ollama',s).ollamaOptions.num_predict, 512);
  assert.strictEqual(effort.effortParams('deep','ollama',s).ollamaOptions.num_predict, 4096);
  assert.strictEqual(effort.effortParams('deep','ollama',s).ollamaOptions.num_ctx, 16384);
  assert.strictEqual(effort.effortParams('deep','anthropic',s).providerExtra.reasoning_effort, 'high');
  assert.strictEqual(effort.effortParams('fast','openai',s).providerExtra.reasoning_effort, 'low');
  assert.strictEqual(effort.effortParams('balanced','builtin',s).builtin.maxTokens, 1024);
  assert.strictEqual(effort.validEffort('bogus'), 'balanced');
});
test('effort: history trim keeps system + recent', () => {
  const msgs=[{role:'system',content:'s'},...Array.from({length:50},(_,i)=>({role:'user',content:String(i)}))];
  const out=effort.trimHistory(msgs,12);
  assert.strictEqual(out.length,12);
  assert.strictEqual(out[0].role,'system');
  assert.strictEqual(out[out.length-1].content,'49');
});
const dl = require('../shared/download-plan');
test('download plan: ollama states', () => {
  assert.strictEqual(dl.ollamaDownloadPlan({state:'connected',version:'0.12.7'}).action,'download');
  assert.strictEqual(dl.ollamaDownloadPlan({state:'connected',version:'0.5.0'}).action,'update-ollama');
  assert.strictEqual(dl.ollamaDownloadPlan({state:'down',autoStart:'not-found'}).action,'install-ollama');
  assert.strictEqual(dl.ollamaDownloadPlan({state:'down'}).action,'start-ollama');
  assert.strictEqual(dl.ollamaDownloadPlan({state:'checking'}).action,'wait');
  assert.match(dl.ollamaDownloadPlan({state:'down',autoStart:'not-found'}).primary,/Get Ollama first/);
});
test('download plan: builtin f32 fallback, no dead end', () => {
  assert.strictEqual(dl.builtinDownloadPlan({ok:false,reason:'no-f16'},'Qwen3 4B').canDownload,true);
  assert.strictEqual(dl.builtinVariant('Qwen3-4B-q4f16_1-MLC',{ok:false,reason:'no-f16'}).modelId,'Qwen3-4B-q4f32_1-MLC');
  assert.strictEqual(dl.builtinVariant('Qwen3-4B-q4f16_1-MLC',{ok:true}).fallback,false);
  assert.strictEqual(dl.builtinDownloadPlan({ok:false,reason:'no-webgpu'}).action,'use-ollama');
  assert.strictEqual(dl.builtinDownloadPlan({ok:true}).action,'download');
});
test('download plan: friendly errors', () => {
  assert.match(dl.friendlyDownloadError(new Error('fetch failed') ),/no internet/);
  assert.match(dl.friendlyDownloadError(new Error('ENOSPC no space') ),/disk space/);
  assert.match(dl.friendlyDownloadError(new Error('HTTP 404 manifest') ),/not found/);
  assert.match(dl.friendlyDownloadError(new Error('cancelled') ),/cancelled/);
});

const mdl = require('../shared/model-delete');
test('model delete: same name with/without :latest', () => {
  assert.strictEqual(mdl.sameModelName('llama3.2', 'llama3.2:latest'), true);
  assert.strictEqual(mdl.sameModelName('llama3.2:3b', 'llama3.2:latest'), false);
  assert.strictEqual(mdl.sameModelName('', 'x'), false);
});
test('model delete: ollama default/active reassigned to remaining model', () => {
  const models = [{ name: 'qwen3-vl:4b', size: 3.3e9 }, { name: 'my-custom:7b', size: 4e9 }, { name: 'phi4:14b', size: 9e9 }];
  // Delete the default+active: default setting is gone, fall to fallback default if present else first
  let plan = mdl.planOllamaDelete({ models, deleted: 'my-custom:7b', currentModel: 'my-custom:7b', defaultModel: 'my-custom:7b', fallbackDefault: 'qwen3-vl:4b' });
  assert.strictEqual(plan.wasCurrent, true);
  assert.strictEqual(plan.wasDefault, true);
  assert.strictEqual(plan.currentModel, 'qwen3-vl:4b');
  assert.strictEqual(plan.defaultModel, 'qwen3-vl:4b');
  assert.deepStrictEqual(plan.remaining, ['qwen3-vl:4b', 'phi4:14b']);
  // Delete a non-default, non-active model: selection untouched
  plan = mdl.planOllamaDelete({ models, deleted: 'phi4:14b', currentModel: 'qwen3-vl:4b', defaultModel: 'qwen3-vl:4b', fallbackDefault: 'qwen3-vl:4b' });
  assert.strictEqual(plan.currentModel, 'qwen3-vl:4b');
  assert.strictEqual(plan.defaultModel, 'qwen3-vl:4b');
  // Delete active but not default: switch to the default
  plan = mdl.planOllamaDelete({ models, deleted: 'phi4:14b', currentModel: 'phi4:14b', defaultModel: 'my-custom:7b', fallbackDefault: 'qwen3-vl:4b' });
  assert.strictEqual(plan.currentModel, 'my-custom:7b');
  assert.strictEqual(plan.defaultModel, 'my-custom:7b');
});
test('model delete: ollama last model falls back to not-downloaded default AI', () => {
  const plan = mdl.planOllamaDelete({ models: [{ name: 'only:1b', size: 1e9 }], deleted: 'only:1b', currentModel: 'only:1b', defaultModel: 'only:1b', fallbackDefault: 'qwen3-vl:4b' });
  assert.strictEqual(plan.noneLeft, true);
  assert.strictEqual(plan.currentModel, 'qwen3-vl:4b');
  assert.strictEqual(plan.defaultModel, 'qwen3-vl:4b');
});
test('model delete: builtin replacement + default transfer + none left', () => {
  let plan = mdl.planBuiltinDelete({ downloaded: ['a-q4f16_1-MLC', 'b-q4f16_1-MLC'], deleted: 'a-q4f16_1-MLC', currentModel: 'a-q4f16_1-MLC', isDefault: true });
  assert.strictEqual(plan.currentModel, 'b-q4f16_1-MLC');
  assert.strictEqual(plan.isDefault, true);
  plan = mdl.planBuiltinDelete({ downloaded: ['a-q4f16_1-MLC'], deleted: 'a-q4f16_1-MLC', currentModel: 'a-q4f16_1-MLC', isDefault: true });
  assert.strictEqual(plan.noneLeft, true);
  assert.strictEqual(plan.currentModel, '');
  assert.strictEqual(plan.isDefault, false);
  plan = mdl.planBuiltinDelete({ downloaded: ['a', 'b'], deleted: 'b', currentModel: 'a', isDefault: true });
  assert.strictEqual(plan.currentModel, 'a');
  assert.strictEqual(plan.isDefault, true);
});
test('model delete: total bytes + friendly errors', () => {
  assert.strictEqual(mdl.totalDownloadedBytes([{ size: 3e9 }, { size: 1e9 }], [{ sizeGB: 2.6 }]), 6.6e9);
  assert.match(mdl.friendlyDeleteError(new Error('fetch failed'), 'Phi-4'), /Ollama is not answering/);
  assert.match(mdl.friendlyDeleteError(new Error('HTTP 404'), 'Phi-4'), /already be deleted/);
});
