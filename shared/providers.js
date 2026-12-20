(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // type: 'free-local' (no key, on your computer) | 'free-tier' (free quota, key needed)
  //       | 'your-key' (optional, bring your own API key — not free inside the app)
  const PROVIDERS = [
    { id: 'ollama', name: 'Ollama (default AI)', type: 'free-local', baseUrl: 'http://localhost:11434/v1', defaultModel: 'qwen3-vl:4b', keyUrl: '', needsKey: false, native: true,
      blurb: 'The MindLoom default. One free AI on your computer — no key, no account, works offline.' },
    { id: 'builtin', name: 'MindLoom Built-in', type: 'free-local', baseUrl: '', defaultModel: '', keyUrl: '', needsKey: false, builtin: true,
      blurb: 'Free models that run inside MindLoom itself (WebGPU) — no Ollama, no key, no account. Download them on the Models page.' },
    { id: 'lmstudio', name: 'LM Studio', type: 'free-local', baseUrl: 'http://localhost:1234/v1', defaultModel: '', keyUrl: 'https://lmstudio.ai', needsKey: false,
      blurb: 'Free local models in LM Studio. Start its local server, then use the model name you loaded. LM Link users: point the base URL at your linked machine.' },
    { id: 'jan', name: 'Jan', type: 'free-local', baseUrl: 'http://localhost:1337/v1', defaultModel: '', keyUrl: 'https://jan.ai', needsKey: false,
      blurb: 'Free local models in the Jan app. Start its local API server first.' },
    { id: 'openrouter', name: 'OpenRouter', type: 'free-tier', baseUrl: 'https://openrouter.ai/api/v1', defaultModel: 'deepseek/deepseek-chat-v3-0324:free', keyUrl: 'https://openrouter.ai/keys', needsKey: true,
      blurb: 'Many models in one place, including free ones (model names ending in :free). Needs your free OpenRouter key.' },
    { id: 'groq', name: 'Groq', type: 'free-tier', baseUrl: 'https://api.groq.com/openai/v1', defaultModel: 'llama-3.3-70b-versatile', keyUrl: 'https://console.groq.com/keys', needsKey: true,
      blurb: 'Very fast answers with a free tier. Needs your free Groq key.' },
    { id: 'gemini', name: 'Google Gemini', type: 'free-tier', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', defaultModel: 'gemini-2.5-flash', keyUrl: 'https://aistudio.google.com/apikey', needsKey: true,
      blurb: 'Google Gemini models with a free tier. Needs your free Google AI Studio key.' },
    { id: 'huggingface', name: 'Hugging Face', type: 'free-tier', baseUrl: 'https://router.huggingface.co/v1', defaultModel: 'openai/gpt-oss-120b', keyUrl: 'https://huggingface.co/settings/tokens', needsKey: true,
      blurb: 'Open models through Hugging Face Inference Providers. Needs your Hugging Face token.' },
    { id: 'anthropic', name: 'Anthropic Claude', type: 'your-key', baseUrl: 'https://api.anthropic.com/v1', defaultModel: 'claude-sonnet-4-5', keyUrl: 'https://console.anthropic.com/settings/keys', needsKey: true,
      blurb: 'Claude models with your own Anthropic API key (paid by Anthropic, not free in this app).' },
    { id: 'openai', name: 'OpenAI', type: 'your-key', baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini', keyUrl: 'https://platform.openai.com/api-keys', needsKey: true,
      blurb: 'ChatGPT models with your own OpenAI API key (paid by OpenAI, not free in this app).' },
    { id: 'deepseek', name: 'DeepSeek', type: 'your-key', baseUrl: 'https://api.deepseek.com', defaultModel: 'deepseek-chat', keyUrl: 'https://platform.deepseek.com/api_keys', needsKey: true,
      blurb: 'DeepSeek models with your own DeepSeek API key.' },
    { id: 'mistral', name: 'Mistral AI', type: 'your-key', baseUrl: 'https://api.mistral.ai/v1', defaultModel: 'mistral-small-latest', keyUrl: 'https://console.mistral.ai/api-keys', needsKey: true,
      blurb: 'Mistral models with your own Mistral API key.' },
    { id: 'xai', name: 'xAI Grok', type: 'your-key', baseUrl: 'https://api.x.ai/v1', defaultModel: 'grok-3-mini', keyUrl: 'https://console.x.ai', needsKey: true,
      blurb: 'Grok models with your own xAI API key.' },
    { id: 'together', name: 'Together AI', type: 'your-key', baseUrl: 'https://api.together.xyz/v1', defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo', keyUrl: 'https://api.together.ai/settings/api-keys', needsKey: true,
      blurb: 'Open models hosted by Together, with your own API key.' },
    { id: 'custom', name: 'Custom (OpenAI-compatible)', type: 'free-local', baseUrl: 'http://localhost:8080/v1', defaultModel: '', keyUrl: '', needsKey: false,
      blurb: 'Any OpenAI-compatible server — llama.cpp, vLLM, LocalAI, your own gateway… Key is optional.' }
  ];
  function providerById(id) { return PROVIDERS.find((p) => p.id === id) || null; }
  const TYPE_LABELS = { 'free-local': 'Free local', 'free-tier': 'Free tier', 'your-key': 'Your API key' };
  return { PROVIDERS, providerById, TYPE_LABELS };
});
