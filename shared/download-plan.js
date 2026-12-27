(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Download prerequisite planning: one clear primary action, prerequisite
  // handled FIRST automatically where possible, never a dead warning.
  const MIN_OLLAMA = '0.12.7'; // qwen3-vl needs Ollama >= 0.12.7

  function compareVersions(a, b) {
    const pa = String(a || '').replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b || '').replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
    return 0;
  }

  // ollama: {state:'connected'|'down'|'checking'|'error', version, autoStart}
  function ollamaDownloadPlan(ollama, modelLabel) {
    const label = modelLabel || 'your free AI';
    if (!ollama || ollama.state === 'checking') {
      return { action: 'wait', primary: 'Checking your computer…', steps: ['Checking if Ollama is ready'], canDownload: false };
    }
    if (ollama.state === 'connected') {
      if (ollama.version && compareVersions(ollama.version, MIN_OLLAMA) < 0) {
        return {
          action: 'update-ollama', canDownload: false,
          primary: 'Update Ollama first (free)',
          steps: ['Your Ollama ' + ollama.version + ' is too old for ' + label + ' (needs ' + MIN_OLLAMA + '+)',
            'Update Ollama — it is free and keeps your models', 'Then press Download and MindLoom does the rest'],
          message: 'Ollama ' + ollama.version + ' is too old for this model. Update Ollama first (free, one minute), then download.'
        };
      }
      return { action: 'download', canDownload: true, primary: 'Download MindLoom AI', steps: ['Ollama is ready', 'Download ' + label + ' (one time, then offline)'] };
    }
    // Down: installed-but-not-running vs not installed (autoStart tells us).
    if (ollama.autoStart === 'not-found') {
      return {
        action: 'install-ollama', canDownload: false,
        primary: 'Get Ollama first (free, one-time)',
        steps: ['MindLoom checked: Ollama is not installed yet',
          'Install Ollama once — free, no account (button opens the official download)',
          'Come back and press Download — MindLoom starts Ollama and downloads ' + label + ' for you'],
        message: 'Ollama is not installed yet. Install it once (free, no account), then press Download and MindLoom does the rest.'
      };
    }
    return {
      action: 'start-ollama', canDownload: false,
      primary: 'Start Ollama + download',
      steps: ['Ollama is not running — MindLoom will start it for you', 'Then download ' + label + ' automatically'],
      message: 'Ollama is not running. MindLoom will start it, then download.'
    };
  }

  // Built-in WebLLM: shader-f16 missing is NOT a dead end — every catalog
  // model also ships a q4f32 variant that runs without shader-f16.
  function builtinVariant(modelId, probe) {
    if (probe && probe.reason === 'no-f16' && /q4f16_1/.test(modelId)) {
      return { modelId: modelId.replace('q4f16_1', 'q4f32_1'), fallback: true,
        note: 'Your GPU has no shader-f16, so MindLoom uses the f32 version of this model instead — same AI, a bit more GPU memory.' };
    }
    return { modelId, fallback: false, note: '' };
  }
  function builtinDownloadPlan(probe, modelLabel) {
    const label = modelLabel || 'this model';
    if (!probe) return { action: 'wait', primary: 'Checking your graphics card…', canDownload: false, steps: ['Checking WebGPU support'] };
    if (probe.ok) return { action: 'download', canDownload: true, primary: 'Download free', steps: ['WebGPU ready', 'Download ' + label + ' (one time, then offline)'] };
    if (probe.reason === 'no-f16') {
      return { action: 'download-f32', canDownload: true, primary: 'Download free (f32 version)',
        steps: ['Your GPU has no shader-f16 — no problem', 'MindLoom downloads the f32 version of ' + label + ' instead (same AI)'] };
    }
    return {
      action: 'use-ollama', canDownload: false, primary: 'Use the Ollama AI instead',
      steps: ['Built-in models need WebGPU, which this computer does not provide',
        'Your Ollama AI works on any computer — MindLoom switches you to it'],
      message: 'Built-in models need WebGPU, which is not available here. The Ollama AI works on any computer instead.'
    };
  }

  function friendlyDownloadError(err, what) {
    const msg = String(err && err.message || err || '');
    if (/cancel/i.test(msg)) return 'Download cancelled. You can resume any time.';
    if (/fetch failed|network|ECONNREFUSED|ENOTFOUND|timed? ?out|offline/i.test(msg)) {
      return 'Download stopped: no internet connection reached the download server. Check your connection, then press Retry — what already downloaded is kept.';
    }
    if (/no space|ENOSPC|disk/i.test(msg)) return 'Download stopped: not enough free disk space. Free some space, then press Retry.';
    if (/404|not found|no such model|manifest/i.test(msg)) {
      return 'Download stopped: the model was not found on the server. It may have been renamed — try the default AI or check the model name, then Retry.';
    }
    if (/401|403|unauthorized|forbidden/i.test(msg)) return 'Download stopped: the server refused the request. Wait a minute, then press Retry.';
    if (/gpu|webgpu|shader|adapter|memory|oom/i.test(msg)) {
      return 'The built-in model could not start on this graphics card (' + msg.slice(0, 140) + '). Try a smaller built-in model, or use the Ollama AI which works on any computer.';
    }
    if (/too old|requires.*version|upgrade/i.test(msg)) return 'Your Ollama is too old for this model. Update Ollama (free), then press Retry.';
    return (what || 'Download') + ' failed: ' + msg.slice(0, 220) + ' Press Retry to try again.';
  }

  return { MIN_OLLAMA, compareVersions, ollamaDownloadPlan, builtinVariant, builtinDownloadPlan, friendlyDownloadError };
});
