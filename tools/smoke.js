'use strict';
/* Smoke test: mock Ollama server + real Electron app driven through its UI.
   Usage: node tools/smoke.js [shots-dir]   (uses xvfb-run automatically if no DISPLAY) */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const shotsDir = process.argv[2] ? path.resolve(process.argv[2]) : '';
const received = { chatBodies: [], pullBodies: [], providerBodies: [], providerAuth: [], deleteBodies: [] };
// Stateful local models: includes a NON-catalog model the user pulled themselves.
let mockModels = [
  { name: 'qwen3-vl:4b', size: 3300000000, modified_at: new Date().toISOString(), details: { parameter_size: '4B', quantization_level: 'Q4_K_M' } },
  { name: 'qwen2.5-coder:7b', size: 4700000000, modified_at: new Date().toISOString(), details: { parameter_size: '7B', quantization_level: 'Q4_K_M' } },
  { name: 'phi4:14b', size: 9100000000, modified_at: new Date().toISOString(), details: { parameter_size: '14B', quantization_level: 'Q4_K_M' } },
  { name: 'my-custom-model:7b', size: 4200000000, modified_at: new Date().toISOString(), details: { parameter_size: '7B', quantization_level: 'Q4_K_M' } }
];

function ndjson(res, objects, delayMs) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
  let i = 0;
  const next = () => {
    if (i >= objects.length) { res.end(); return; }
    res.write(JSON.stringify(objects[i++]) + '\n');
    setTimeout(next, delayMs || 60);
  };
  next();
}
function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = req.url;
  if (url === '/api/version') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ version: '0.12.7' }));
  }
  if (url === '/api/tags') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ models: mockModels }));
  }
  if (url === '/api/delete' && req.method === 'DELETE') {
    const body = await readBody(req);
    received.deleteBodies.push(body);
    const before = mockModels.length;
    mockModels = mockModels.filter((m) => m.name !== body.model);
    res.writeHead(mockModels.length < before ? 200 : 404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({}));
  }
  if (url === '/api/show') {
    const body = await readBody(req);
    const byModel = {
      'qwen3-vl:4b': ['completion', 'vision', 'thinking', 'tools'],
      'qwen2.5-coder:7b': ['completion', 'tools'],
      'phi4:14b': ['completion']
    };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ capabilities: byModel[body.model] || ['completion'] }));
  }
  if (url === '/api/pull') {
    const body = await readBody(req);
    received.pullBodies.push(body);
    return ndjson(res, [
      { status: 'pulling manifest' },
      { status: 'downloading', digest: 'sha256:abc', total: 1900000000, completed: 500000000 },
      { status: 'downloading', digest: 'sha256:abc', total: 1900000000, completed: 1400000000 },
      { status: 'downloading', digest: 'sha256:abc', total: 1900000000, completed: 1900000000 },
      { status: 'verifying sha256 digest' },
      { status: 'success' }
    ], 350);
  }
  if (url === '/fixture.html' || url === '/fixture2.html') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end('<!DOCTYPE html><html><head><title>Fixture Page</title></head><body><main>' +
      '<h1>Fixture Hello</h1><p>This is the local test page for the MindLoom browser.</p>' +
      '<a href="/fixture2.html">Go to page two</a>' +
      '<form><label>Search words <input type="text" name="q" placeholder="Search words"></label>' +
      '<label>Password <input type="password" name="password"></label>' +
      '<button type="submit">Sign in</button></form></main></body></html>');
  }
  if (url === '/api/chat') {
    const body = await readBody(req);
    received.chatBodies.push(body);
    const lastUser = [...(body.messages || [])].reverse().find((m) => m.role === 'user') || {};
    const hasImage = Array.isArray(lastUser.images) && lastUser.images.length > 0;
    const hasSearch = (body.messages || []).some((m) => m.role === 'system' && /Web search results/.test(m.content || ''));
    let thinking, content;
    // Agent / memory / project / artifact scenarios for the extended smoke.
    const userText = lastUser.content || '';
    const systemText = (body.messages || []).filter((m) => m.role === 'system').map((m) => m.content || '').join('\n');
    const toolResults = (body.messages || []).filter((m) => m.role === 'tool');
    const toolChunk = (name, args) => ndjson(res, [
      { model: body.model, message: { role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args } }] }, done: false },
      { model: body.model, message: { role: 'assistant', content: '' }, done: true, eval_count: 10, eval_duration: 100000000 }
    ], 20);
    const fixtureUrl = 'http://127.0.0.1:' + server.address().port + '/fixture.html';
    if (body.tools && userText.includes('AGENT_READ') && !toolResults.length) {
      return toolChunk('search_code', { query: 'hello-agent' });
    }
    if (body.tools && userText.includes('AGENT_EDIT') && !toolResults.length) {
      return toolChunk('edit_file', { path: 'hello.txt', oldText: 'hello-agent', newText: 'hello-agent-edited' });
    }
    if (body.tools && userText.includes('AGENT_RUN') && !toolResults.length) {
      return toolChunk('run_command', { command: 'node -e "console.log(12345)"' });
    }
    if (body.tools && userText.includes('AGENT_DENY') && !toolResults.length) {
      return toolChunk('run_command', { command: 'echo should-not-run' });
    }
    if (body.tools && userText.includes('AGENT_GIT') && !toolResults.length) {
      return toolChunk('git_status', {});
    }
    if (body.tools && userText.includes('AGENT_MCP') && !toolResults.length) {
      return toolChunk('mcp__fake__echo_text', { text: 'mcp-hello' });
    }
    if (body.tools && userText.includes('AGENT_BROWSER')) {
      if (toolResults.length === 0) return toolChunk('browser_open', { url: fixtureUrl });
      if (toolResults.length === 1) return toolChunk('browser_read', {});
      if (toolResults.length === 2) return toolChunk('browser_type', { field: 'password', text: 'secret' });
    }
    if (toolResults.length && /AGENT_|browser/.test(userText)) {
      thinking = 'Tool results are back.';
      content = 'Tool finished. Result: ' + toolResults.map((m) => String(m.content).slice(0, 420)).join(' | ').slice(0, 2600);
    } else if (userText.includes('ARTIFACT')) {
      thinking = 'Making an artifact.';
      const version = userText.includes('v2') ? 'Version two' : 'Version one';
      content = 'Here is your page:\n\n```artifact type=html title="Smoke Page"\n<!DOCTYPE html><html><body><h1>' + version + '</h1><script>window.parent.__pwned = true;</' + 'script></body></html>\n```';
    } else if (userText.includes('PROJECT_TEST')) {
      thinking = 'Project chat.';
      content = systemText.includes('BANANA') ? 'BANANA — project instructions received.' : 'No project instructions seen.';
    } else if (systemText.includes('favourite colour is teal')) {
      thinking = 'Memory says teal.';
      content = 'Your favourite colour is teal (from memory).';
    } else if (hasImage) {
      thinking = 'Looking at the attached image: a simple shape on a coloured background.';
      content = 'I can see a **white circle** on a **purple square** background. Simple and clean!';
    } else if (hasSearch) {
      thinking = 'Using the web search results provided to answer about Ollama versions.';
      content = 'Based on the web results, Ollama is actively updated — the sources below have the latest version details. Your local AI read them for you, free.';
    } else {
      thinking = 'The user wants a simple explanation. Sunlight, air molecules, Rayleigh scattering — blue light has a shorter wavelength, so it scatters much more than red.';
      content = 'Great question! Sunlight looks white, but it is really many colours mixed together.\n\n' +
        'When sunlight reaches the air, tiny air molecules **scatter blue light** in every direction much more than other colours — that scattered blue is what your eyes see everywhere, so the sky looks blue.\n\n' +
        '| Colour | Scattered by air |\n|---|---|\n| Blue | A lot |\n| Red | Very little |\n\n' +
        'At sunset the light travels through more air, the blue gets scattered away, and you see the reds and oranges that are left.';
    }
    if (userText.includes('SLOW_STREAM')) {
      const slow = [];
      for (let i = 0; i < 14; i++) slow.push({ model: body.model, message: { role: 'assistant', thinking: '', content: 'slow-' + i + ' ' }, done: false });
      slow.push({ model: body.model, message: { role: 'assistant', content: 'SLOW_DONE' }, done: true, eval_count: 20, eval_duration: 100000000 });
      return ndjson(res, slow, 350);
    }
    const chunks = [];
    for (const piece of thinking.match(/.{1,40}/g) || []) {
      chunks.push({ model: body.model, message: { role: 'assistant', thinking: piece, content: '' }, done: false });
    }
    for (const piece of content.match(/.{1,60}/gs) || []) {
      chunks.push({ model: body.model, message: { role: 'assistant', thinking: '', content: piece }, done: false });
    }
    chunks.push({ model: body.model, message: { role: 'assistant', content: '' }, done: true, eval_count: 142, eval_duration: 3200000000, total_duration: 4100000000 });
    return ndjson(res, chunks, 25);
  }
  if (url === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ data: [{ id: 'mock-model-1' }, { id: 'mock-model-2' }] }));
  }
  if (url === '/v1/chat/completions') {
    const body = await readBody(req);
    received.providerBodies.push(body);
    received.providerAuth.push(req.headers.authorization || '');
    if (body.model === 'bad-model') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'Invalid API key provided' } }));
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const events = [
      { choices: [{ delta: { reasoning_content: 'Provider reasoning: ' } }] },
      { choices: [{ delta: { reasoning_content: 'answer simply.' } }] },
      { choices: [{ delta: { content: 'This is the **provider answer** from the mock OpenAI-compatible server.' } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { completion_tokens: 21 } }
    ];
    let i = 0;
    const next = () => {
      if (i >= events.length) { res.write('data: [DONE]\n\n'); res.end(); return; }
      res.write('data: ' + JSON.stringify(events[i++]) + '\n\n');
      setTimeout(next, 60);
    };
    return next();
  }
  res.writeHead(404);
  res.end('{}');
});

server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mindloom-smoke-'));
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mindloom-project-'));
  fs.writeFileSync(path.join(projectDir, 'hello.txt'), 'hello-agent\nsecond line\n');
  const saveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mindloom-save-'));
  let gitOk = false;
  try {
    require('child_process').execFileSync('git', ['init', '-q'], { cwd: projectDir });
    gitOk = true;
  } catch { gitOk = false; }
  console.log('Smoke project dir: ' + projectDir + ' git=' + gitOk);
  const electronBin = process.env.MINDLOOM_SMOKE_BIN || require('electron');
  const env = {
    ...process.env,
    MINDLOOM_SMOKE: '1',
    MINDLOOM_OLLAMA_HOST: 'http://127.0.0.1:' + port,
    MINDLOOM_USER_DATA: userData,
    MINDLOOM_SHOTS: shotsDir,
    MINDLOOM_SMOKE_PROJECT: projectDir,
    MINDLOOM_SMOKE_SAVE_DIR: saveDir,
    MINDLOOM_SMOKE_GIT: gitOk ? '1' : '',
    MINDLOOM_SMOKE_MCP_FIXTURE: path.join(ROOT, 'test', 'fixtures', 'mcp-server.js'),
    MINDLOOM_AGENT_FOLDERS: projectDir,
    ELECTRON_DISABLE_SANDBOX: '1'
  };
  const useXvfb = !process.env.DISPLAY;
  const cmd = useXvfb ? 'xvfb-run' : electronBin;
  const appArgs = process.env.MINDLOOM_SMOKE_BIN ? ['--no-sandbox'] : [ROOT, '--no-sandbox'];
  const args = useXvfb ? ['-a', '-s', '-screen 0 1600x1000x24', electronBin, ...appArgs] : appArgs;
  console.log('Mock Ollama on port ' + port + (useXvfb ? ' (xvfb)' : ''));
  const child = spawn(cmd, args, { env, stdio: 'inherit' });
  const killer = setTimeout(() => { console.error('Smoke timed out'); child.kill('SIGKILL'); }, 180000);
  child.on('exit', (code) => {
    clearTimeout(killer);
    server.close();
    // Verify what the mock actually received.
    let ok = code === 0;
    const visionBody = received.chatBodies.find((b) => (b.messages || []).some((m) => Array.isArray(m.images) && m.images.length));
    if (visionBody) {
      const img = visionBody.messages.find((m) => m.images).images[0];
      const isBase64Png = /^[A-Za-z0-9+/=]+$/.test(img) && Buffer.from(img, 'base64').slice(1, 4).toString() === 'PNG';
      console.log('MOCK_CHECK vision base64 PNG in payload: ' + (isBase64Png ? 'OK' : 'FAIL'));
      ok = ok && isBase64Png;
    } else {
      console.log('MOCK_CHECK vision base64 PNG in payload: FAIL (no image received)');
      ok = false;
    }
    const thinkBody = received.chatBodies[0] || {};
    console.log('MOCK_CHECK think=true sent: ' + (thinkBody.think === true ? 'OK' : 'FAIL'));
    ok = ok && thinkBody.think === true;
    console.log('MOCK_CHECK pull requested: ' + (received.pullBodies.length ? 'OK ' + JSON.stringify(received.pullBodies[0]) : 'FAIL'));
    ok = ok && received.pullBodies.length > 0;
    const provBody = received.providerBodies.find((b) => b.model === 'mock-model-1');
    const provOk = !!provBody && provBody.stream === true && Array.isArray(provBody.messages);
    console.log('MOCK_CHECK provider chat shape (model/stream/messages): ' + (provOk ? 'OK' : 'FAIL'));
    ok = ok && provOk;
    const memBody = received.chatBodies.find((b) => (b.messages || []).some((m) => m.role === 'system' && /favourite colour is teal/.test(m.content || '')));
    console.log('MOCK_CHECK memory injected in system context: ' + (memBody ? 'OK' : 'FAIL'));
    ok = ok && !!memBody;
    const projBody = received.chatBodies.find((b) => (b.messages || []).some((m) => m.role === 'system' && /BANANA/.test(m.content || '')));
    console.log('MOCK_CHECK project instructions injected: ' + (projBody ? 'OK' : 'FAIL'));
    ok = ok && !!projBody;
    const skillBody = received.chatBodies.find((b) => (b.messages || []).some((m) => m.role === 'system' && /Active skill: Code Helper/.test(m.content || '')));
    console.log('MOCK_CHECK skill instructions injected in system context: ' + (skillBody ? 'OK' : 'FAIL'));
    ok = ok && !!skillBody;
    const edited = fs.readFileSync(path.join(projectDir, 'hello.txt'), 'utf8');
    console.log('MOCK_CHECK edit_file applied in temp project: ' + (edited.includes('hello-agent-edited') ? 'OK' : 'FAIL ' + edited));
    ok = ok && edited.includes('hello-agent-edited');
    const savedArtifact = fs.readdirSync(saveDir);
    console.log('MOCK_CHECK artifact saved to file: ' + (savedArtifact.length ? 'OK ' + savedArtifact.join(',') : 'FAIL'));
    ok = ok && savedArtifact.length > 0;
    const coderBody = received.chatBodies.find((b) => b.model === 'qwen2.5-coder:7b');
    console.log('MOCK_CHECK no think flag to non-thinking model: ' + (coderBody && coderBody.think === undefined ? 'OK' : 'FAIL ' + JSON.stringify(coderBody && coderBody.think)));
    ok = ok && !!coderBody && coderBody.think === undefined;
    const deepBody = received.chatBodies.find((b) => (b.messages || []).some((m) => /EFFORT_DEEP_TEST/.test(m.content || '')));
    const deepOk = !!deepBody && deepBody.think === true && deepBody.options && deepBody.options.num_predict === 4096;
    console.log('MOCK_CHECK effort deep params (think+num_predict=4096): ' + (deepOk ? 'OK' : 'FAIL ' + JSON.stringify(deepBody && {think:deepBody.think,options:deepBody.options})));
    ok = ok && deepOk;
    const provEffort = received.providerBodies.find((b) => b.model === 'claude-sonnet-4-5');
    console.log('MOCK_CHECK effort provider reasoning_effort=high: ' + (provEffort && provEffort.reasoning_effort === 'high' ? 'OK' : 'FAIL ' + JSON.stringify(provEffort && provEffort.reasoning_effort)));
    ok = ok && !!provEffort && provEffort.reasoning_effort === 'high';
    const delOk = received.deleteBodies.some((b) => b.model === 'my-custom-model:7b') && !mockModels.some((m) => m.name === 'my-custom-model:7b');
    console.log('MOCK_CHECK ollama DELETE /api/delete for non-catalog model: ' + (delOk ? 'OK' : 'FAIL ' + JSON.stringify(received.deleteBodies)));
    ok = ok && delOk;
    console.log(ok ? 'SMOKE_ALL_OK' : 'SMOKE_ALL_FAIL');
    process.exit(ok ? 0 : 1);
  });
});
