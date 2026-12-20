(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Parse one SSE chunk buffer from an OpenAI-compatible streaming response.
  // Returns { events: [{thinking, content, done, usage}], rest: string }
  function parseSseBuffer(buffer) {
    const events = [];
    let rest = String(buffer || '');
    let idx;
    while ((idx = rest.indexOf('\n')) >= 0) {
      const line = rest.slice(0, idx).trim();
      rest = rest.slice(idx + 1);
      if (!line || line.startsWith(':')) continue;
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') { events.push({ thinking: '', content: '', done: true }); continue; }
      let obj;
      try { obj = JSON.parse(data); } catch { continue; }
      if (obj.error) {
        events.push({ thinking: '', content: '', done: false, error: (obj.error && obj.error.message) || String(obj.error) });
        continue;
      }
      const choice = (obj.choices && obj.choices[0]) || {};
      const delta = choice.delta || choice.message || {};
      const thinking = delta.reasoning_content || delta.reasoning || '';
      const content = typeof delta.content === 'string' ? delta.content : '';
      const usage = obj.usage ? {
        tokens: Number(obj.usage.completion_tokens) || 0
      } : null;
      const toolCalls = Array.isArray(delta.tool_calls) ? delta.tool_calls : null;
      if (thinking || content || usage || choice.finish_reason || toolCalls) {
        events.push({ thinking, content, done: false, usage, finishReason: choice.finish_reason || null, toolCalls });
      }
    }
    return { events, rest };
  }
  // Convert MindLoom chat history to OpenAI-compatible messages (vision parts).
  function toOpenAiMessages(messages) {
    return (messages || []).map((m) => {
      if (m.role === 'tool') return { role: 'tool', tool_call_id: m.tool_call_id || '', content: m.content || '' };
      if (m.role === 'assistant' && m.tool_calls) return { role: 'assistant', content: m.content || '', tool_calls: m.tool_calls };
      if (m.role === 'user' && m.images && m.images.length) {
        const parts = [];
        if (m.content) parts.push({ type: 'text', text: m.content });
        for (const img of m.images) parts.push({ type: 'image_url', image_url: { url: img } });
        return { role: 'user', content: parts };
      }
      return { role: m.role, content: m.content || '' };
    });
  }
  return { parseSseBuffer, toOpenAiMessages };
});
