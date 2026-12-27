'use strict';
/* MindLoom renderer. One free AI front and center; models/settings are secondary. */
const $ = (sel) => document.querySelector(sel);
const { CATALOG, DEFAULT_MODEL, catalogEntry, guessCaps, formatBytes } = window.WAF;
const { escapeHtml, renderMarkdown } = window.WAF;
const { SYSTEM_PRESETS, validateSettings, validateChats, chatToMarkdown } = window.WAF;
const { PROVIDERS, providerById, TYPE_LABELS, toOpenAiMessages } = window.WAF;
const { validateMemories, parseMemoryCommand, findMemoryMatch, formatMemoryContext } = window.WAF;
const { toolLabel, needsConfirm, validateToolArgs, describeTool, toolDefinitionsForSettings } = window.WAF;
const { PROJECT_COLORS, PROJECT_ICONS, validateProjects, formatProjectContext, validatePrompts, BUILTIN_PROMPTS } = window.WAF;
const { parseArtifacts, sanitizeSvg, buildArtifactHtml, validateArtifacts, extensionFor, ARTIFACT_GUIDANCE } = window.WAF;
const { BUILTIN_CONNECTORS, TOKEN_CONNECTORS, connectorToolDefinitions, isConnectorTool, connectorForTool,
  validateConnectorStore, validateMcpServers, mcpToolNeedsConfirm, mcpToolName, ROBLOX_PRESET, filesystemPresetCommand,
  CONNECTOR_CATEGORIES, connectorRegistry, filterConnectors } = window.WAF;
const { BUILTIN_MODELS, builtinModelById, builtinCaps, validateBuiltinStore,
  builtinDownloadReducer, builtinIsBusy, createThinkSplitter, builtinUnavailableReason } = window.WAF;
const { validateSkillsStore, allSkills, skillById, enabledSkills, formatSkillsContext,
  parseSkillCommand, findSkillByQuery, skillToMarkdown, skillFromMarkdown } = window.WAF;
const { TAB_GROUP_COLORS, validateTabStore, tabForChat, openTab: openTabOp, closeTab: closeTabOp,
  closeOtherTabs: closeOtherTabsOp, setTabPinned, moveTab, createGroup, assignTabToGroup,
  updateGroup, deleteGroup, pruneTabs } = window.WAF;
const { GOOGLE_SERVICES, googleServiceById, googleToolDefinitions, isGoogleTool,
  googleServiceForTool, validateGoogleStore, GOOGLE_SETUP_STEPS } = window.WAF;
const { SETTINGS_SECTIONS, sectionForCard, sectionById, searchSettings } = window.WAF;
const { capsFromList, normalizeOllamaCaps, providerModelCaps, featureGates, stripImagesIfNoVision } = window.WAF;
const { EFFORT_LEVELS, EFFORT_LABELS, validEffort, effortSupport, effortParams, trimHistory } = window.WAF;
const { ollamaDownloadPlan, builtinVariant, builtinDownloadPlan, friendlyDownloadError } = window.WAF;
const { sameModelName, planOllamaDelete, planBuiltinDelete, totalDownloadedBytes, friendlyDeleteError } = window.WAF;
const icon = window.ICONS.icon;
const api = window.mindloom;

const LS_SETTINGS = 'waf.settings.v1';
const LS_CHATS = 'waf.chats.v1';
const LS_MODEL = 'waf.model.v1';

let settings = loadSettings();
let chats = loadChats();
let activeChatId = null;
let currentModel = localStorage.getItem(LS_MODEL) || settings.defaultModel || DEFAULT_MODEL;
let ollama = { state: 'checking', version: '', models: [] };
let capsCache = {}; // model -> [caps]
let attachments = []; // current chat's attachments (per-chat, see composerState)
const composerState = new Map(); // chatId -> {draft, attachments, scrollTop}
function saveComposerState() {
  if (!activeChatId) return;
  const input = $('#composer-input');
  const box = $('#messages');
  composerState.set(activeChatId, {
    draft: input ? input.value : '',
    attachments,
    scrollTop: box ? box.scrollTop : 0
  });
}
function restoreComposerState(chatId) {
  const saved = composerState.get(chatId);
  attachments = saved ? saved.attachments : [];
  const input = $('#composer-input');
  if (input) { input.value = saved ? saved.draft : ''; autoGrow(); }
  renderAttachments();
}
function switchActiveChat(chatId) {
  saveComposerState();
  activeChatId = chatId;
  restoreComposerState(chatId);
}
let thinkOn = settings.thinkDefault;
function currentEffort() {
  const chat = activeChat();
  return validEffort((chat && chat.effort) || settings.effort);
}
function setEffort(level) {
  const lvl = validEffort(level);
  settings.effort = lvl; saveSettings();
  const chat = activeChat();
  if (chat) { chat.effort = lvl; saveChats(); }
  thinkOn = lvl !== 'fast';
  renderToggles();
}
let webOn = settings.webSearchDefault;
let imageMode = false;
let streaming = null; // {id, chatId, msgEl, thinkingEl, textEl, msg}
let pulls = {}; // model -> {id, status, completed, total, error}
const deletingModels = new Set(); // 'ollama:<name>' | 'builtin:<id>' — blocks double-delete
let appInfo = { version: '1.0.0', platform: '', portable: false };
let recognition = null;
let speakingBtn = null;
// Round 2 stores: built-in models, skills, chat tabs, Google connectors.
const LS_BUILTIN = 'waf.builtin.v1';
const LS_SKILLS = 'waf.skills.v1';
const LS_TABS = 'waf.tabs.v1';
const LS_GOOGLE = 'waf.google.v1';
let builtinStore = loadStored(LS_BUILTIN, validateBuiltinStore, { downloaded: [], currentModel: '', isDefault: false });
let skillsStore = loadStored(LS_SKILLS, validateSkillsStore, { custom: [], disabledBuiltins: [] });
let tabStore = loadStored(LS_TABS, validateTabStore, { tabs: [], groups: [], activeTabId: '' });
let googleStore = loadStored(LS_GOOGLE, validateGoogleStore, {});
let builtinDownloads = {}; // modelId -> reducer state
let builtinCancelFlags = {}; // modelId -> {cancelled}
let builtinProbe = null; // {ok} | {ok:false, reason}
let builtinCacheChecked = false;
let settingsSection = 'assistant';
let settingsQuery = '';
let settingsOpen = false;
let connectorsQuery = '';
let connectorsCategory = 'all';
function saveBuiltinStore() { builtinStore = validateBuiltinStore(builtinStore); saveStored(LS_BUILTIN, builtinStore, 'built-in models'); }
function saveSkillsStore() { skillsStore = validateSkillsStore(skillsStore); saveStored(LS_SKILLS, skillsStore, 'skills'); }
function saveTabStore() { tabStore = validateTabStore(tabStore); saveStored(LS_TABS, tabStore, 'tabs'); }
function saveGoogleStore() { googleStore = validateGoogleStore(googleStore); saveStored(LS_GOOGLE, googleStore, 'Google connectors'); }

function loadSettings() {
  try { return validateSettings(JSON.parse(localStorage.getItem(LS_SETTINGS) || 'null')); }
  catch { return validateSettings(null); }
}
function loadChats() {
  try { return validateChats(JSON.parse(localStorage.getItem(LS_CHATS) || '[]')); }
  catch { return []; }
}
function saveSettings() { try { localStorage.setItem(LS_SETTINGS, JSON.stringify(settings)); } catch { toast('Could not save settings (storage full?).', 'error'); } }
function saveChats() {
  try { localStorage.setItem(LS_CHATS, JSON.stringify(chats)); }
  catch { toast('Chat storage is full — delete some old chats or images.', 'error'); }
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 9); }
function activeChat() { return chats.find((c) => c.id === activeChatId) || null; }
function installedNames() { return ollama.models.map((m) => m.name); }
function isInstalled(name) {
  return installedNames().some((n) => n === name || n === name + ':latest' || name === n + ':latest');
}
function capsFor(model) { // list form, for badges
  const caps = ollamaCaps(model);
  return ['vision', 'thinking', 'tools', 'code'].filter((c) => caps[c] === true);
}
function ollamaCaps(model) {
  if (capsCache[model]) return capsCache[model];
  const entry = catalogEntry(model);
  if (entry) return { ...capsFromList(entry.caps, true), source: 'catalog' };
  // Unknown Ollama model: name guess, marked unknown so UI tries cleanly
  // until /api/show answers with the real capabilities.
  return { ...capsFromList(guessCaps(model), false), vision: guessCaps(model).includes('vision') ? true : null,
    thinking: guessCaps(model).includes('thinking') ? true : null,
    tools: guessCaps(model).includes('tools') ? true : null, source: 'name-guess' };
}
async function refreshCaps(model) {
  if (!model || capsCache[model] || ollama.state !== 'connected') { renderToggles(); return; }
  const res = await api.ollamaShow(settings.ollamaHost, model).catch(() => null);
  const caps = res && res.ok ? normalizeOllamaCaps(res.capabilities) : null;
  if (caps) capsCache[model] = caps;
  // Only repaint if this model is still the selected one (fast switching).
  if (model === currentModel && activeProvider().id === 'ollama') {
    renderToggles(); renderModeSwitch();
    if (!$('#view-models').hidden) renderModels();
  }
}
// The selected model + what it can do, whichever provider is active.
function currentSelection() {
  const prov = activeProvider();
  if (prov.id === 'builtin') {
    const m = builtinModelById(builtinStore.currentModel);
    return { provider: prov, model: builtinStore.currentModel, label: m ? m.label : 'Built-in model',
      caps: { ...capsFromList(builtinCaps(builtinStore.currentModel), true), source: 'builtin-catalog' } };
  }
  if (prov.id !== 'ollama') {
    const cfg = providerConfig(prov.id);
    return { provider: prov, model: cfg.model, label: cfg.model || prov.name,
      caps: providerModelCaps(prov.id, cfg.model) };
  }
  const entry = catalogEntry(currentModel);
  return { provider: prov, model: currentModel, label: entry ? entry.label : currentModel, caps: ollamaCaps(currentModel) };
}
function currentCaps() { return currentSelection().caps; }
function currentGates() {
  const sel = currentSelection();
  return featureGates(sel.caps, sel.label);
}
// Called after every model/provider switch: capability UI + agent fallback.
let warmTimer = null;
function warmCurrentModel() {
  const sel = currentSelection();
  if (sel.provider.id !== 'ollama' || ollama.state !== 'connected' || !isInstalled(sel.model)) return;
  clearTimeout(warmTimer);
  warmTimer = setTimeout(() => {
    if (api.ollamaWarmup) api.ollamaWarmup(settings.ollamaHost, sel.model, settings.keepAlive).catch(() => {});
  }, 400);
}
function onSelectionChanged(announce) {
  warmCurrentModel();
  renderModelPicker();
  renderToggles();
  renderModeSwitch();
  const gates = currentGates();
  if (agentMode && !gates.tools.enabled) {
    agentMode = false;
    updateSettings({ agentEnabled: false });
    renderModeSwitch(); renderAgentBar();
    toast(gates.tools.reason + ' Agent mode turned off — chat still works.', 'error');
  }
  if (announce && streaming) toast('Model switched — it applies to your next message. The current reply keeps finishing with the previous model.');
}

// ---------- providers (optional; default is the one free local AI) ----------
function activeProvider() { return providerById(settings.activeProvider) || providerById('ollama'); }
function providerConfig(id) {
  const preset = providerById(id);
  const saved = (settings.providerConfigs && settings.providerConfigs[id]) || {};
  return {
    apiKey: saved.apiKey || '',
    model: saved.model || (preset ? preset.defaultModel : ''),
    baseUrl: saved.baseUrl || (preset ? preset.baseUrl : '')
  };
}
function saveProviderConfig(id, patch) {
  const cfg = { ...providerConfig(id), ...patch };
  settings.providerConfigs = { ...(settings.providerConfigs || {}), [id]: cfg };
  settings = validateSettings(settings);
  saveSettings();
}
function setActiveProvider(id) {
  settings.activeProvider = id;
  settings = validateSettings(settings);
  saveSettings();
  renderProviderPicker();
  renderOnboarding();
  renderStatusPill();
  onSelectionChanged(true);
}
function renderProviderPicker() {
  const picker = $('#provider-picker');
  if (!picker) return;
  picker.innerHTML = '';
  for (const prov of PROVIDERS) {
    const opt = document.createElement('option');
    opt.value = prov.id;
    opt.textContent = prov.name + (prov.builtin ? ' · no Ollama' : prov.type === 'free-local' ? ' · free' : prov.type === 'free-tier' ? ' · free tier' : '');
    picker.appendChild(opt);
  }
  picker.value = activeProvider().id;
}

// ---------- toast / modal / context menu ----------
function toast(message, kind) {
  const root = $('#toast-root');
  // Never stack duplicates; cap visible toasts at 3.
  for (const old of [...root.children]) {
    if (old.textContent === message) { old.classList.remove('toast-pop'); void old.offsetWidth; old.classList.add('toast-pop'); return; }
  }
  while (root.children.length >= 3) root.firstChild.remove();
  const el = document.createElement('div');
  el.className = 'toast' + (kind ? ' ' + kind : '');
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => { el.classList.add('toast-out'); setTimeout(() => el.remove(), 240); }, kind === 'error' ? 7000 : 4200);
}
function closeModal() {
  const root = $('#modal-root');
  const backdrop = root.firstChild;
  if (!backdrop) return;
  if (backdrop.classList.contains('closing')) return;
  backdrop.classList.add('closing');
  const instant = document.documentElement.classList.contains('calm') ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  setTimeout(() => { if (backdrop.parentNode === root) backdrop.remove(); }, instant ? 0 : 170);
}
function showModal({ title, body, inputValue, confirmText, danger, onConfirm }) {
  const root = $('#modal-root');
  root.innerHTML = '';
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = '<div class="modal" role="dialog" aria-modal="true"><h3></h3><p></p>' +
    (inputValue !== undefined ? '<input type="text">' : '') +
    '<div class="modal-actions"><button class="ghost-btn" data-cancel type="button">Cancel</button>' +
    '<button class="primary-btn" data-ok type="button"></button></div></div>';
  backdrop.querySelector('h3').textContent = title;
  backdrop.querySelector('p').textContent = body || '';
  const okBtn = backdrop.querySelector('[data-ok]');
  okBtn.textContent = confirmText || 'OK';
  if (danger) okBtn.style.background = 'var(--bad)';
  const input = backdrop.querySelector('input');
  if (input) { input.value = inputValue || ''; setTimeout(() => { input.focus(); input.select(); }, 30); }
  const done = (val) => { closeModal(); if (val !== null && onConfirm) onConfirm(val); };
  backdrop.querySelector('[data-cancel]').onclick = () => done(null);
  okBtn.onclick = () => done(input ? input.value : true);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) done(null); });
  if (input) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(input.value); });
  root.appendChild(backdrop);
}
function showContextMenu(x, y, items) {
  const menu = $('#context-menu');
  menu.innerHTML = '';
  for (const item of items) {
    const b = document.createElement('button');
    b.type = 'button';
    if (item.danger) b.className = 'danger';
    b.innerHTML = icon(item.icon || 'spark', 17) + '<span></span>';
    b.querySelector('span').textContent = item.label;
    b.onclick = () => { hideContextMenu(); item.action(); };
    menu.appendChild(b);
  }
  menu.hidden = false;
  menu.style.left = Math.min(x, window.innerWidth - 210) + 'px';
  menu.style.top = Math.min(y, window.innerHeight - items.length * 42 - 16) + 'px';
}
function hideContextMenu() { $('#context-menu').hidden = true; }
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#context-menu')) hideContextMenu(); });

// ---------- theme ----------
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
function applyAppearance() {
  const theme = settings.theme === 'system' ? (systemDark.matches ? 'dark' : 'light') : settings.theme;
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.accent = settings.accent;
  document.documentElement.dataset.font = settings.fontSize;
  document.documentElement.classList.toggle('calm', settings.calmMotion);
  const btn = $('#theme-btn');
  if (btn) {
    btn.innerHTML = icon(settings.theme === 'light' ? 'sun' : settings.theme === 'system' ? 'monitor' : 'moon', 17);
    btn.title = 'Theme: ' + (settings.theme === 'system' ? 'Device' : settings.theme === 'light' ? 'Light' : 'Dark (true dark)') + ' — tap to change';
    btn.setAttribute('aria-label', btn.title);
  }
}
const THEME_CHOICES = [
  { value: 'dark', label: 'Dark', sub: 'True dark', icon: 'moon' },
  { value: 'light', label: 'Light', sub: 'Bright', icon: 'sun' },
  { value: 'system', label: 'Device', sub: 'Follows your system', icon: 'monitor' }
];
const ACCENT_COLORS = { violet: '#7c5cff', blue: '#3b82f6', teal: '#14b8a6', green: '#22c55e', amber: '#f59e0b', rose: '#f43f5e' };
function setTheme(value) {
  settings.theme = value; settings = validateSettings(settings); saveSettings();
  document.documentElement.classList.add('theme-switching');
  applyAppearance();
  setTimeout(() => document.documentElement.classList.remove('theme-switching'), 350);
}
function openThemePicker() {
  const root = $('#modal-root');
  root.innerHTML = '';
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = '<div class="modal theme-picker" role="dialog" aria-modal="true" aria-label="Theme">' +
    '<h3>Theme</h3><p>Pick a look. Dark is really dark. Accent themes are MindLoom originals.</p>' +
    '<div class="theme-choices"></div><label class="theme-accent-label">Accent theme</label>' +
    '<div class="accent-row theme-accents"></div>' +
    '<div class="modal-actions"><button class="primary-btn" data-cancel type="button">Done</button></div></div>';
  const choices = backdrop.querySelector('.theme-choices');
  for (const choice of THEME_CHOICES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'theme-choice theme-choice-' + choice.value + (settings.theme === choice.value ? ' selected' : '');
    b.dataset.themeChoice = choice.value;
    b.innerHTML = icon(choice.icon, 20) + '<span><b></b><small></small></span>';
    b.querySelector('b').textContent = choice.label;
    b.querySelector('small').textContent = choice.sub;
    b.onclick = () => {
      setTheme(choice.value);
      choices.querySelectorAll('.theme-choice').forEach((el) => el.classList.toggle('selected', el === b));
    };
    choices.appendChild(b);
  }
  const accents = backdrop.querySelector('.theme-accents');
  for (const [name, color] of Object.entries(ACCENT_COLORS)) {
    const dot = document.createElement('button');
    dot.className = 'accent-dot' + (settings.accent === name ? ' selected' : '');
    dot.type = 'button'; dot.title = name; dot.setAttribute('aria-label', name + ' accent');
    dot.style.background = color;
    dot.onclick = () => {
      settings.accent = name; settings = validateSettings(settings); saveSettings(); applyAppearance();
      accents.querySelectorAll('.accent-dot').forEach((el) => el.classList.toggle('selected', el === dot));
    };
    accents.appendChild(dot);
  }
  backdrop.querySelector('[data-cancel]').onclick = closeModal;
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) closeModal(); });
  root.appendChild(backdrop);
}
systemDark.addEventListener('change', applyAppearance);

// ---------- views ----------
// Settings is a popup over the app (tiny circle gear button), not a page/tab.
function openSettings() {
  settingsOpen = true;
  clearTimeout(settingsCloseTimer);
  const popup = $('#settings-popup');
  popup.classList.remove('closing');
  popup.hidden = false;
  renderSettings();
  $('#nav-settings').classList.add('active');
  $('#nav-settings').setAttribute('aria-pressed', 'true');
  const search = document.querySelector('.settings-search input');
  if (search) setTimeout(() => search.focus(), 60);
}
let settingsCloseTimer = null;
function closeSettings() {
  if (!settingsOpen) return;
  settingsOpen = false;
  const popup = $('#settings-popup');
  popup.classList.add('closing');
  clearTimeout(settingsCloseTimer);
  const instant = document.documentElement.classList.contains('calm') ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  settingsCloseTimer = setTimeout(() => {
    if (!settingsOpen) { popup.hidden = true; popup.classList.remove('closing'); }
  }, instant ? 0 : 180);
  $('#nav-settings').classList.remove('active');
  $('#nav-settings').setAttribute('aria-pressed', 'false');
  $('#nav-settings').focus();
}
function showView(name) {
  if (name === 'settings') { openSettings(); return; }
  closeSettings();
  for (const v of ['chat', 'models']) {
    const el = $('#view-' + v);
    el.hidden = v !== name;
    if (v === name) { el.classList.remove('view-enter'); void el.offsetWidth; el.classList.add('view-enter'); }
  }
  $('#nav-models').classList.toggle('active', name === 'models');
  if (name === 'models') renderModels();
  if (name === 'chat') {
    $('#composer-input').focus();
    if (browserPanelOpen) { api.browserShow({}).catch(() => {}); setTimeout(syncBrowserBounds, 60); }
  } else if (browserPanelOpen) {
    api.browserHide().catch(() => {});
  }
}

// ---------- sidebar / chats ----------
function sortedChats() {
  return chats.slice().sort((a, b) => (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt));
}
function renderChatList() {
  renderProjects();
  const query = $('#chat-search').value.trim().toLowerCase();
  const list = $('#chat-list');
  list.innerHTML = '';
  const visible = sortedChats().filter((c) => (activeProjectId === null || c.projectId === activeProjectId) &&
    (!query || c.title.toLowerCase().includes(query) ||
    c.messages.some((m) => m.content.toLowerCase().includes(query))));
  if (!visible.length) {
    list.innerHTML = '<div class="chat-empty">' + (query ? 'No chats match your search.' : 'No chats yet.<br>Start one below — it is free.') + '</div>';
    renderTabs();
    return;
  }
  for (const chat of visible) {
    const item = document.createElement('div');
    item.className = 'chat-item' + (chat.id === activeChatId ? ' active' : '');
    item.innerHTML = (chat.pinned ? '<span class="pin-mark">' + icon('pin', 14) + '</span>' : '') +
      '<span class="chat-title"></span><span class="chat-actions">' +
      '<button class="icon-btn" data-act="pin" title="' + (chat.pinned ? 'Unpin' : 'Pin') + '">' + icon('pin', 16) + '</button>' +
      '<button class="icon-btn" data-act="rename" title="Rename">' + icon('edit', 16) + '</button>' +
      '<button class="icon-btn" data-act="delete" title="Delete">' + icon('trash', 16) + '</button></span>';
    item.querySelector('.chat-title').textContent = chat.title;
    item.onclick = () => activateChat(chat.id);
    item.oncontextmenu = (e) => { e.preventDefault(); chatMenu(e.clientX, e.clientY, chat); };
    item.querySelectorAll('[data-act]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const act = btn.dataset.act;
        if (act === 'pin') { chat.pinned = !chat.pinned; saveChats(); renderChatList(); }
        if (act === 'rename') renameChat(chat);
        if (act === 'delete') deleteChat(chat);
      };
    });
    list.appendChild(item);
  }
  renderTabs();
}
function chatMenu(x, y, chat) {
  const items = [
    { label: tabForChat(tabStore, chat.id) ? 'Go to tab' : 'Open in new tab', icon: 'layers', action: () => activateChat(chat.id) },
    { label: chat.pinned ? 'Unpin chat' : 'Pin chat', icon: 'pin', action: () => { chat.pinned = !chat.pinned; saveChats(); renderChatList(); } },
    { label: 'Rename', icon: 'edit', action: () => renameChat(chat) },
    { label: 'Export as Markdown', icon: 'download', action: () => exportChat(chat) }
  ];
  for (const proj of projects) {
    if (chat.projectId !== proj.id) {
      items.push({ label: 'Move to project: ' + proj.name, icon: proj.icon, action: () => {
        chat.projectId = proj.id; saveChats(); renderChatList(); renderAgentBar();
        toast('Chat moved to "' + proj.name + '".', 'success');
      } });
    }
  }
  if (chat.projectId) {
    items.push({ label: 'Remove from project', icon: 'layers', action: () => {
      chat.projectId = ''; saveChats(); renderChatList(); renderAgentBar();
    } });
  }
  items.push({ label: 'Delete chat', icon: 'trash', danger: true, action: () => deleteChat(chat) });
  showContextMenu(x, y, items);
}
function renameChat(chat) {
  showModal({
    title: 'Rename chat', body: '', inputValue: chat.title, confirmText: 'Rename',
    onConfirm: (val) => {
      const title = String(val || '').trim();
      if (title) { chat.title = title.slice(0, 120); saveChats(); renderChatList(); }
    }
  });
}
function deleteChat(chat) {
  showModal({
    title: 'Delete this chat?', body: '"' + chat.title + '" will be deleted from this computer. This cannot be undone.',
    confirmText: 'Delete', danger: true,
    onConfirm: () => {
      chats = chats.filter((c) => c.id !== chat.id);
      composerState.delete(chat.id);
      tabStore = pruneTabs(tabStore, chats.map((c) => c.id));
      saveTabStore();
      const tab = tabStore.tabs.find((t) => t.id === tabStore.activeTabId);
      if (activeChatId === chat.id) switchActiveChat(tab ? tab.chatId : (chats.length ? sortedChats()[0].id : null));
      if (activeChatId && !tabForChat(tabStore, activeChatId)) {
        tabStore = openTabOp(tabStore, activeChatId, uid); saveTabStore();
      }
      saveChats(); renderChatList(); renderMessages(); renderAgentBar(); renderActiveSkills();
      toast('Chat deleted.', 'success');
    }
  });
}
async function exportChat(chat) {
  if (!chat || !chat.messages.length) { toast('Nothing to export yet — send a message first.'); return; }
  const name = (chat.title || 'mindloom-chat').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'mindloom-chat';
  const res = await api.saveFile({ defaultName: name + '.md', content: chatToMarkdown(chat, settings.assistantName) });
  if (res.ok) toast('Chat exported.', 'success');
  else if (!res.canceled) toast('Export failed: ' + (res.error || 'unknown error'), 'error');
}
function newChat() {
  const chat = { id: uid(), projectId: activeProjectId || '', artifacts: [], title: 'New chat', pinned: false, skillIds: [], createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
  chats.unshift(chat);
  switchActiveChat(chat.id);
  tabStore = openTabOp(tabStore, chat.id, uid);
  saveTabStore();
  saveChats(); renderChatList(); renderMessages(); renderAgentBar(); renderActiveSkills(); showView('chat');
  $('#composer-input').focus();
}
function ensureChat() {
  let chat = activeChat();
  if (!chat) {
    chat = { id: uid(), projectId: activeProjectId || '', artifacts: [], title: 'New chat', pinned: false, skillIds: [], createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
    chats.unshift(chat);
    switchActiveChat(chat.id);
    tabStore = openTabOp(tabStore, chat.id, uid);
    saveTabStore();
  }
  return chat;
}


// ---------- chat tabs (browser-style, pinned + groups) ----------
function activateChat(chatId) {
  if (!chats.some((c) => c.id === chatId)) return;
  if (chatId !== activeChatId) switchActiveChat(chatId);
  tabStore = openTabOp(tabStore, chatId, uid);
  saveTabStore();
  renderChatList(); renderMessages(); renderAgentBar(); renderActiveSkills(); showView('chat');
}
function closeTabUi(tabId) {
  const wasActive = tabStore.activeTabId === tabId;
  tabStore = closeTabOp(tabStore, tabId);
  saveTabStore();
  if (!tabStore.tabs.length) { newChat(); return; }
  if (wasActive) {
    const tab = tabStore.tabs.find((t) => t.id === tabStore.activeTabId);
    if (tab) switchActiveChat(tab.chatId);
  }
  renderChatList(); renderMessages(); renderAgentBar(); renderActiveSkills();
}
function tabGroupById(id) { return tabStore.groups.find((g) => g.id === id) || null; }
function renderTabs() {
  const bar = $('#chat-tabs');
  if (!bar) return;
  bar.innerHTML = '';
  let lastGroupId = null;
  for (const tab of tabStore.tabs) {
    const chat = chats.find((c) => c.id === tab.chatId);
    if (!chat) continue;
    const group = tab.groupId ? tabGroupById(tab.groupId) : null;
    if (group && group.id !== lastGroupId) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'tab-group-chip' + (group.collapsed ? ' collapsed' : '');
      chip.dataset.groupId = group.id;
      chip.title = group.name + ' — click to ' + (group.collapsed ? 'expand' : 'collapse') + ', right-click for options';
      chip.innerHTML = '<span class="tab-group-dot" style="background:' + (PROJECT_COLOR_HEX[group.color] || '#7c5cff') + '"></span><span class="tab-group-name"></span>' +
        '<span class="tab-group-count">' + tabStore.tabs.filter((t) => t.groupId === group.id).length + '</span>';
      chip.querySelector('.tab-group-name').textContent = group.name;
      chip.onclick = () => {
        tabStore = updateGroup(tabStore, group.id, { collapsed: !group.collapsed });
        saveTabStore(); renderTabs();
      };
      chip.oncontextmenu = (e) => { e.preventDefault(); groupMenu(e.clientX, e.clientY, group); };
      bar.appendChild(chip);
    }
    lastGroupId = tab.groupId || null;
    if (group && group.collapsed && tab.id !== tabStore.activeTabId) continue;
    const el = document.createElement('div');
    el.className = 'chat-tab' + (tab.id === tabStore.activeTabId ? ' active' : '') + (tab.pinned ? ' pinned' : '');
    el.dataset.tabId = tab.id;
    el.dataset.chatId = chat.id;
    el.draggable = true;
    el.title = chat.title + (tab.pinned ? ' (pinned tab)' : '');
    if (group) el.style.setProperty('--tab-group-color', PROJECT_COLOR_HEX[group.color] || '#7c5cff');
    if (group) el.classList.add('in-group');
    el.innerHTML = (tab.pinned ? '<span class="chat-tab-pin">' + icon('pin', 13) + '</span>' : '') +
      '<span class="chat-tab-title"></span>' +
      (tab.pinned ? '' : '<button class="chat-tab-close" type="button" title="Close tab">' + icon('close', 12) + '</button>');
    el.querySelector('.chat-tab-title').textContent = tab.pinned ? chat.title.slice(0, 2).toUpperCase() : chat.title;
    el.onclick = () => activateChat(chat.id);
    const closeBtn = el.querySelector('.chat-tab-close');
    if (closeBtn) closeBtn.onclick = (e) => { e.stopPropagation(); closeTabUi(tab.id); };
    el.oncontextmenu = (e) => { e.preventDefault(); tabMenu(e.clientX, e.clientY, tab, chat); };
    el.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/mindloom-tab', tab.id);
      el.classList.add('dragging');
    });
    el.addEventListener('dragend', () => el.classList.remove('dragging'));
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drop-target'); });
    el.addEventListener('dragleave', () => el.classList.remove('drop-target'));
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      el.classList.remove('drop-target');
      const draggedId = e.dataTransfer.getData('text/mindloom-tab');
      if (draggedId && draggedId !== tab.id) {
        tabStore = moveTab(tabStore, draggedId, tab.id);
        saveTabStore(); renderTabs();
      }
    });
    bar.appendChild(el);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'chat-tab-new';
  add.title = 'New chat tab (Ctrl+K)';
  add.innerHTML = icon('plus', 16);
  add.onclick = () => newChat();
  bar.appendChild(add);
}
function tabMenu(x, y, tab, chat) {
  const items = [
    { label: tab.pinned ? 'Unpin tab' : 'Pin tab', icon: 'pin', action: () => {
      tabStore = setTabPinned(tabStore, tab.id, !tab.pinned); saveTabStore(); renderTabs();
    } },
    { label: 'Rename chat', icon: 'edit', action: () => renameChat(chat) },
    { label: 'New tab group from this tab', icon: 'layers', action: () => newGroupForTab(tab) }
  ];
  for (const group of tabStore.groups) {
    if (tab.groupId !== group.id) {
      items.push({ label: 'Add to group: ' + group.name, icon: 'layers', action: () => {
        tabStore = assignTabToGroup(tabStore, tab.id, group.id); saveTabStore(); renderTabs();
      } });
    }
  }
  if (tab.groupId) {
    items.push({ label: 'Remove from group', icon: 'close', action: () => {
      tabStore = assignTabToGroup(tabStore, tab.id, ''); saveTabStore(); renderTabs();
    } });
  }
  items.push({ label: 'Close tab', icon: 'close', action: () => closeTabUi(tab.id) });
  items.push({ label: 'Close other tabs', icon: 'close', action: () => {
    tabStore = closeOtherTabsOp(tabStore, tab.id); saveTabStore();
    const active = tabStore.tabs.find((t) => t.id === tabStore.activeTabId);
    if (active && active.chatId !== activeChatId) switchActiveChat(active.chatId);
    renderChatList(); renderMessages(); renderAgentBar(); renderActiveSkills();
  } });
  showContextMenu(x, y, items);
}
function newGroupForTab(tab) {
  showModal({
    title: 'New tab group', body: 'Name the group. You can add more tabs from their right-click menu.',
    inputValue: 'Group', confirmText: 'Create group',
    onConfirm: (val) => {
      const name = String(val || '').trim() || 'Group';
      const color = TAB_GROUP_COLORS[tabStore.groups.length % TAB_GROUP_COLORS.length];
      tabStore = createGroup(tabStore, tab.id, name, color, uid);
      saveTabStore(); renderTabs();
      toast('Tab group "' + name + '" created.', 'success');
    }
  });
}
function groupMenu(x, y, group) {
  const items = [
    { label: group.collapsed ? 'Expand group' : 'Collapse group', icon: 'layers', action: () => {
      tabStore = updateGroup(tabStore, group.id, { collapsed: !group.collapsed }); saveTabStore(); renderTabs();
    } },
    { label: 'Rename group', icon: 'edit', action: () => {
      showModal({
        title: 'Rename group', body: '', inputValue: group.name, confirmText: 'Rename',
        onConfirm: (val) => {
          tabStore = updateGroup(tabStore, group.id, { name: String(val || '') });
          saveTabStore(); renderTabs();
        }
      });
    } }
  ];
  for (const color of TAB_GROUP_COLORS) {
    if (color !== group.color) {
      items.push({ label: 'Colour: ' + color, icon: 'spark', action: () => {
        tabStore = updateGroup(tabStore, group.id, { color }); saveTabStore(); renderTabs();
      } });
    }
  }
  items.push({ label: 'Delete group (tabs stay)', icon: 'trash', danger: true, action: () => {
    tabStore = deleteGroup(tabStore, group.id); saveTabStore(); renderTabs();
  } });
  showContextMenu(x, y, items);
}

// ---------- Ollama status / onboarding ----------
async function refreshStatus() {
  renderStatusPill();
  const status = await api.ollamaStatus(settings.ollamaHost).catch((e) => ({ state: 'down', error: String(e), models: [] }));
  ollama = status;
  if (ollama.state === 'connected') {
    // Keep the one default AI front and center; fall back to an installed model only if needed.
    if (!isInstalled(currentModel)) {
      if (isInstalled(settings.defaultModel)) currentModel = settings.defaultModel;
      else if (ollama.models.length) currentModel = ollama.models[0].name;
    }
    refreshCaps(currentModel);
    if (isInstalled(DEFAULT_MODEL) && !settings.onboarded) { settings.onboarded = true; saveSettings(); }
  }
  renderStatusPill();
  renderProviderPicker();
  renderModelPicker();
  renderToggles();
  renderOnboarding();
  if (!$('#view-models').hidden) renderModels();
  return ollama;
}
function renderStatusPill() {
  const pill = $('#status-pill');
  if (!pill) return;
  if (activeProvider().id === 'builtin') {
    const m = builtinModelById(builtinStore.currentModel);
    pill.innerHTML = '<span class="status-dot ok"></span><span></span>';
    pill.querySelector('span:last-child').textContent = 'Built-in AI' + (m ? ' · ' + m.label : '');
    pill.title = 'MindLoom Built-in models run inside the app (WebGPU) — no Ollama needed.';
    return;
  }
  let dot = '', text = '';
  if (ollama.state === 'connected') { dot = 'ok'; text = 'AI ready' + (ollama.version ? ' · Ollama ' + ollama.version : ''); }
  else if (ollama.state === 'checking') { dot = 'warn'; text = 'Starting your AI…'; }
  else { dot = 'bad'; text = 'Ollama not running'; }
  pill.innerHTML = '<span class="status-dot ' + dot + '"></span><span></span>';
  pill.querySelector('span:last-child').textContent = text;
  pill.title = ollama.state === 'connected' ? 'Connected to Ollama at ' + settings.ollamaHost : 'Ollama is not answering at ' + settings.ollamaHost;
}
function capsSummary() {
  const caps = currentCaps();
  const parts = [];
  if (caps.vision === true) parts.push('vision');
  if (caps.thinking === true) parts.push('thinking');
  if (caps.tools === true) parts.push('tools');
  if (!parts.length) return caps.known ? ' · text chat' : '';
  return ' · ' + parts.join(' · ');
}
function renderModelPicker() {
  const picker = $('#model-picker');
  const prov = activeProvider();
  if (prov.id === 'builtin') {
    picker.innerHTML = '';
    const downloaded = BUILTIN_MODELS.filter((m) => builtinStore.downloaded.includes(m.id));
    if (!downloaded.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '(download one in Models)';
      picker.appendChild(opt);
    }
    for (const m of downloaded) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label + (builtinStore.isDefault && m.id === builtinStore.currentModel ? ' · default' : '');
      picker.appendChild(opt);
    }
    picker.value = builtinStore.currentModel || '';
    $('#ai-name').textContent = settings.assistantName;
    const m = builtinModelById(builtinStore.currentModel);
    $('#ai-model-line').textContent = m
      ? m.label + ' · built-in, free, on your computer' + capsSummary()
      : 'Built-in AI — download a model in Models';
    return;
  }
  if (prov.id !== 'ollama') {
    const cfg = providerConfig(prov.id);
    picker.innerHTML = '';
    const opt = document.createElement('option');
    opt.value = cfg.model || '';
    opt.textContent = cfg.model || '(set model in Settings)';
    picker.appendChild(opt);
    picker.value = cfg.model || '';
    $('#ai-name').textContent = settings.assistantName;
    $('#ai-model-line').textContent = prov.name + (cfg.model ? ' · ' + cfg.model : '') +
      (prov.type === 'free-local' ? ' · free, local' : prov.type === 'free-tier' ? ' · free tier, your key' : ' · your API key') + capsSummary();
    return;
  }
  const names = installedNames();
  picker.innerHTML = '';
  if (!names.length) {
    const opt = document.createElement('option');
    opt.value = DEFAULT_MODEL;
    opt.textContent = 'Qwen3-VL 4B (not downloaded)';
    picker.appendChild(opt);
    picker.value = DEFAULT_MODEL;
  } else {
    for (const name of names) {
      const opt = document.createElement('option');
      opt.value = name;
      const entry = catalogEntry(name);
      opt.textContent = (entry ? entry.label : name) + (name === DEFAULT_MODEL ? ' · default' : '');
      picker.appendChild(opt);
    }
    if (names.includes(currentModel)) picker.value = currentModel;
  }
  const entry = catalogEntry(currentModel);
  $('#ai-name').textContent = settings.assistantName;
  $('#ai-model-line').textContent = ollama.state === 'connected' && isInstalled(currentModel)
    ? (entry ? entry.label : currentModel) + ' · free, on your computer' + capsSummary()
    : 'Your free AI, on your computer';
}
function pullProgressHtml(model) {
  const pull = pulls[model];
  if (!pull) return '';
  if (pull.error) return '<div class="progress-wrap"><div class="progress-text" style="color:var(--bad)"></div></div>';
  const pct = pull.total > 0 ? Math.min(100, Math.round((pull.completed / pull.total) * 100)) : 0;
  const sizeText = pull.total > 0 ? ' · ' + formatBytes(pull.completed) + ' of ' + formatBytes(pull.total) : '';
  return '<div class="progress-wrap"><div class="progress-bar"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
    '<div class="progress-text">' + escapeHtml(pull.status || 'Downloading…') + ' ' + (pull.total > 0 ? pct + '%' : '') + escapeHtml(sizeText) + '</div></div>';
}
function renderOnboarding() {
  const box = $('#onboarding');
  if (activeProvider().id !== 'ollama') { box.innerHTML = ''; return; }
  const chat = activeChat();
  const hasMessages = chat && chat.messages.length > 0;
  if (ollama.state === 'checking') { box.innerHTML = ''; return; }
  if (ollama.state === 'connected' && isInstalled(DEFAULT_MODEL)) { box.innerHTML = ''; return; }
  if (ollama.state === 'connected' && ollama.models.length && settings.onboarded) { box.innerHTML = ''; return; }
  if (hasMessages && ollama.state === 'connected') { box.innerHTML = ''; return; }
  let html = '';
  const plan = ollamaDownloadPlan(ollama, 'Qwen3-VL 4B');
  if (ollama.state !== 'connected' || plan.action === 'update-ollama') {
    html = '<div class="onboard-card"><h2>Download MindLoom AI</h2>' +
      '<p class="free-line">Free forever. No API key. No account.</p>' +
      '<ol class="steps">' + plan.steps.map((s) => '<li>' + escapeHtml(s) + '</li>').join('') + '</ol>' +
      pullProgressHtml(DEFAULT_MODEL) +
      '<div class="onboard-actions">' +
      '<button class="primary-btn" id="ob-primary" type="button">' + icon('download', 18) + escapeHtml(plan.primary) + '</button>' +
      '<button class="ghost-btn" id="ob-retry" type="button">' + icon('refresh', 18) + 'Check again</button>' +
      '<button class="ghost-btn" id="ob-builtin" type="button">' + icon('cube', 18) + 'Built-in models instead</button></div></div>';
  } else {
    const pull = pulls[DEFAULT_MODEL];
    html = '<div class="onboard-card"><h2>One click: download your free AI</h2>' +
      '<p class="free-line">Free forever. No API key. No account.</p>' +
      '<p>The default AI is <b>Qwen3-VL 4B</b> — it chats, thinks deeply and understands images. It is a one-time <b>3.3 GB</b> download and needs about 8 GB of RAM. Internet is only needed for this download (and optional web search) — after that it works offline, on your computer only.</p>' +
      pullProgressHtml(DEFAULT_MODEL) +
      '<div class="onboard-actions">' +
      (pull && !pull.error
        ? '<button class="ghost-btn" id="ob-cancel" type="button">' + icon('close', 18) + 'Cancel download</button>'
        : '<button class="primary-btn" id="ob-pull" type="button">' + icon('download', 18) + (pull && pull.error ? 'Retry download' : 'Download MindLoom AI (3.3 GB)') + '</button>') +
      '<button class="ghost-btn" id="ob-models" type="button">' + icon('cube', 18) + 'Choose a different model</button></div></div>';
  }
  box.innerHTML = html;
  const errEl = box.querySelector('.progress-text[style]');
  if (errEl && pulls[DEFAULT_MODEL]) errEl.textContent = pulls[DEFAULT_MODEL].error;
  const primary = $('#ob-primary');
  if (primary) primary.onclick = () => downloadMindLoomAi(DEFAULT_MODEL, primary);
  const retry = $('#ob-retry');
  if (retry) retry.onclick = () => refreshStatus();
  const pullBtn = $('#ob-pull');
  if (pullBtn) pullBtn.onclick = () => startPull(DEFAULT_MODEL);
  const cancel = $('#ob-cancel');
  if (cancel) cancel.onclick = () => cancelPull(DEFAULT_MODEL);
  const modelsBtn = $('#ob-models');
  if (modelsBtn) modelsBtn.onclick = () => showView('models');
  const builtinBtn = $('#ob-builtin');
  if (builtinBtn) builtinBtn.onclick = () => { setActiveProvider('builtin'); showView('models'); };
}

// ---------- model downloads ----------
// One clear action: prerequisite FIRST (start Ollama if installed, clear
// install/update step if not), then the download itself with progress.
async function downloadMindLoomAi(model, btn) {
  const entry = catalogEntry(model);
  const label = entry ? entry.label : model;
  if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
  await refreshStatus();
  let plan = ollamaDownloadPlan(ollama, label);
  if (plan.action === 'start-ollama') {
    toast('Starting Ollama for you…');
    const res = await api.ollamaStart(settings.ollamaHost).catch(() => null);
    if (res && res.ok) { ollama = res.status; toast('Ollama started — downloading now.', 'success'); }
    else if (res && res.reason === 'not-found') ollama = { ...ollama, autoStart: 'not-found' };
    await refreshStatus();
    plan = ollamaDownloadPlan(ollama, label);
  }
  if (plan.action === 'install-ollama' || plan.action === 'update-ollama') {
    toast(plan.message, 'error');
    api.openExternal('https://ollama.com/download');
    renderOnboarding();
    if (!$('#view-models').hidden) renderModels();
    return;
  }
  if (!plan.canDownload) { toast(plan.message || 'Ollama is not ready yet — press Check again.', 'error'); renderOnboarding(); return; }
  await startPull(model);
}
async function startPull(model) {
  if (pulls[model] && !pulls[model].error) return;
  if (ollama.state !== 'connected') { await downloadMindLoomAi(model); return; }
  const plan = ollamaDownloadPlan(ollama, model);
  if (!plan.canDownload) { await downloadMindLoomAi(model); return; }
  pulls[model] = { id: uid(), status: 'Starting download…', completed: 0, total: 0, error: '' };
  renderOnboarding();
  if (!$('#view-models').hidden) renderModels();
  await api.ollamaPull(pulls[model].id, settings.ollamaHost, model);
}
function cancelPull(model) {
  const pull = pulls[model];
  if (pull) api.ollamaPullCancel(pull.id);
}
api.onPullEvent(async (ev) => {
  const model = Object.keys(pulls).find((m) => pulls[m].id === ev.id);
  if (!model) return;
  if (ev.type === 'progress') {
    // Ollama reports per-layer progress; keep the largest layer as the headline.
    if (ev.total >= (pulls[model].total || 0)) {
      pulls[model].completed = ev.completed;
      pulls[model].total = ev.total;
    }
    pulls[model].status = ev.status || 'Downloading…';
    renderOnboarding();
    if (!$('#view-models').hidden) renderModels();
  } else if (ev.type === 'done') {
    delete pulls[model];
    toast(model + ' downloaded — ready to use offline.', 'success');
    if (model === DEFAULT_MODEL) { currentModel = model; localStorage.setItem(LS_MODEL, model); settings.onboarded = true; saveSettings(); }
    await refreshStatus();
  } else if (ev.type === 'canceled') {
    delete pulls[model];
    toast('Download canceled. You can resume it any time — Ollama keeps what it already got.');
    renderOnboarding();
    if (!$('#view-models').hidden) renderModels();
  } else if (ev.type === 'error') {
    pulls[model].error = friendlyDownloadError(ev.error || 'Download failed.');
    toast(pulls[model].error, 'error');
    renderOnboarding();
    if (!$('#view-models').hidden) renderModels();
  }
});

// ---------- deleting downloaded models ----------
// Every local model is deletable from "Downloaded on this PC": all Ollama
// models from /api/tags (catalog or not) and built-in models (f16 + f32).
function deleteBlockReason(kind, id) {
  if (deletingModels.has(kind + ':' + id)) return 'That model is already being deleted.';
  if (kind === 'ollama') {
    if (pulls[id] && !pulls[id].error) return 'That model is downloading right now — cancel the download first, then delete it.';
    if (streaming && streaming.runProvider === 'ollama' && sameModelName(streaming.runModel, id)) {
      return 'That model is answering right now — stop the reply or wait for it to finish, then delete it.';
    }
  } else {
    if (builtinIsBusy(builtinDownloads[id])) return 'That model is downloading right now — cancel the download first, then delete it.';
    if (streaming && streaming.runProvider === 'builtin' && streaming.runModel === id) {
      return 'That model is answering right now — stop the reply or wait for it to finish, then delete it.';
    }
  }
  return '';
}
function useOllamaModel(m, makeDefault) {
  const entry = catalogEntry(m.name);
  currentModel = m.name;
  localStorage.setItem(LS_MODEL, m.name);
  if (makeDefault) { settings.defaultModel = m.name; saveSettings(); }
  if (activeProvider().id !== 'ollama') setActiveProvider('ollama');
  onSelectionChanged(true);
  refreshCaps(m.name);
  renderModels();
  toast(makeDefault
    ? (entry ? entry.label : m.name) + ' is now your default AI.'
    : 'Now using ' + (entry ? entry.label : m.name) + '.', 'success');
  if (!makeDefault) showView('chat');
}
function deleteOllamaModel(m) {
  const blocked = deleteBlockReason('ollama', m.name);
  if (blocked) { toast(blocked, 'error'); return; }
  const entry = catalogEntry(m.name);
  const label = entry ? entry.label : m.name;
  const plan = planOllamaDelete({ models: ollama.models, deleted: m.name,
    currentModel, defaultModel: settings.defaultModel, fallbackDefault: DEFAULT_MODEL });
  const note = plan.noneLeft
    ? ' It is your only downloaded Ollama model — afterwards MindLoom will offer the free one-click download again.'
    : (plan.wasCurrent || plan.wasDefault)
      ? ' MindLoom will switch to ' + plan.replacement + ' instead, so nothing breaks.'
      : '';
  showModal({
    title: 'Delete ' + label + '?',
    body: 'This removes ' + m.name + ' from your computer and frees ' + formatBytes(m.size) +
      '. You can download it again free any time.' + note,
    confirmText: 'Delete model', danger: true,
    onConfirm: async () => {
      const key = 'ollama:' + m.name;
      deletingModels.add(key);
      if (!$('#view-models').hidden) renderModels();
      try {
        const res = await api.ollamaDelete(settings.ollamaHost, m.name);
        if (!res || !res.ok) throw new Error((res && res.error) || 'unknown error');
        const after = planOllamaDelete({ models: ollama.models, deleted: m.name,
          currentModel, defaultModel: settings.defaultModel, fallbackDefault: DEFAULT_MODEL });
        currentModel = after.currentModel;
        settings.defaultModel = after.defaultModel;
        localStorage.setItem(LS_MODEL, currentModel);
        saveSettings();
        for (const name of Object.keys(capsCache)) if (sameModelName(name, m.name)) delete capsCache[name];
        await refreshStatus();
        onSelectionChanged(false);
        toast(label + ' deleted — freed ' + formatBytes(m.size) + '.' +
          (after.noneLeft ? ' No Ollama model left: download MindLoom AI free when you are ready.'
            : after.wasCurrent || after.wasDefault ? ' Now using ' + after.replacement + '.' : ''), 'success');
      } catch (err) {
        toast(friendlyDeleteError(err, label), 'error');
        await refreshStatus().catch(() => {});
      } finally {
        deletingModels.delete(key);
        if (!$('#view-models').hidden) renderModels();
      }
    }
  });
}
function renderDownloadedModels() {
  const box = $('#downloaded-models');
  if (!box) return;
  box.innerHTML = '';
  const builtinDownloaded = BUILTIN_MODELS.filter((m) => builtinStore.downloaded.includes(m.id));
  const total = totalDownloadedBytes(ollama.models, builtinDownloaded);
  const count = ollama.models.length + builtinDownloaded.length;
  const summary = document.createElement('div');
  summary.className = 'card';
  summary.innerHTML = '<b></b><p class="model-blurb" style="margin:4px 0 0"></p>';
  summary.querySelector('b').textContent = count
    ? count + (count === 1 ? ' model' : ' models') + ' · about ' + formatBytes(total) + ' on this computer'
    : 'No models downloaded yet';
  summary.querySelector('p').textContent = ollama.state === 'connected'
    ? 'Every model on this PC is listed here — Ollama and built-in. Delete frees the space; you can download again free any time.'
    : 'Ollama is not running, so its models cannot be listed right now. Built-in models below can still be deleted. Start Ollama (or press Check again on the Ollama section) to manage Ollama models.';
  box.appendChild(summary);
  if (!count) {
    const empty = document.createElement('div');
    empty.className = 'card';
    empty.innerHTML = '<p class="model-blurb" style="margin:0">Download the default AI below and it will show up here.</p>';
    box.appendChild(empty);
    return;
  }
  const mkCard = (datasetKey, title, name, meta, badges, onUse, onDefault, onDelete, deleteTitle) => {
    const card = document.createElement('div');
    card.className = 'model-card';
    card.dataset.downloadedModel = datasetKey;
    card.innerHTML = '<div class="model-main"><div class="model-title"><span></span>' + badges + '</div>' +
      '<div class="model-name"></div><div class="model-meta"></div></div>' +
      '<div class="model-actions">' +
      '<button class="primary-btn" data-use type="button">Use this AI</button>' +
      '<button class="ghost-btn" data-default type="button">Make default</button>' +
      '<button class="ghost-btn danger" data-delete type="button">' + icon('trash', 16) + 'Delete</button></div>';
    card.querySelector('.model-title span').textContent = title;
    card.querySelector('.model-name').textContent = name;
    card.querySelector('.model-meta').textContent = meta;
    card.querySelector('[data-use]').onclick = onUse;
    card.querySelector('[data-default]').onclick = onDefault;
    const del = card.querySelector('[data-delete]');
    del.title = deleteTitle;
    del.onclick = onDelete;
    box.appendChild(card);
  };
  for (const m of ollama.models) {
    const entry = catalogEntry(m.name);
    const badges = '<span class="badge">Ollama</span>' +
      (sameModelName(m.name, settings.defaultModel) ? '<span class="badge accent">Default AI</span>' : '') +
      (sameModelName(m.name, currentModel) && activeProvider().id === 'ollama' ? '<span class="badge ok">In use</span>' : '') +
      capsBadges(capsFor(m.name));
    const meta = [formatBytes(m.size), m.parameterSize, m.quantization,
      m.modifiedAt ? 'downloaded ' + new Date(m.modifiedAt).toLocaleDateString() : ''].filter(Boolean).join(' · ');
    mkCard('ollama:' + m.name, entry ? entry.label : m.name, m.name, meta, badges,
      () => useOllamaModel(m, false), () => useOllamaModel(m, true),
      () => deleteOllamaModel(m), 'Delete ' + m.name + ' and free ' + formatBytes(m.size));
  }
  for (const m of builtinDownloaded) {
    const badges = '<span class="badge">Built-in</span>' +
      (builtinStore.isDefault && builtinStore.currentModel === m.id ? '<span class="badge accent">Default AI</span>' : '') +
      (activeProvider().id === 'builtin' && builtinStore.currentModel === m.id ? '<span class="badge ok">In use</span>' : '') +
      capsBadges(m.caps);
    mkCard('builtin:' + m.id, m.label, m.id,
      'About ' + m.sizeGB + ' GB · runs inside MindLoom (WebGPU)', badges,
      () => useBuiltinModel(m.id, false), () => useBuiltinModel(m.id, true),
      () => deleteBuiltinModel(m.id), 'Delete ' + m.label + ' and free about ' + m.sizeGB + ' GB');
  }
}

// ---------- models page ----------
function capsBadges(caps) {
  const labels = { vision: ['eye', 'Sees images'], thinking: ['brain', 'Deep thinking'], tools: ['tool', 'Tools'], code: ['code', 'Code'] };
  return caps.map((c) => labels[c] ? '<span class="badge">' + icon(labels[c][0], 13) + labels[c][1] + '</span>' : '').join('');
}
function renderModels() {
  renderBuiltinModels();
  renderDownloadedModels();
  const statusBox = $('#models-status');
  const msPlan = ollamaDownloadPlan(ollama, 'Qwen3-VL 4B');
  if (ollama.state !== 'connected' || msPlan.action === 'update-ollama') {
    statusBox.innerHTML = '<div class="card"><b>Download MindLoom AI</b>' +
      '<ol class="steps">' + msPlan.steps.map((s) => '<li>' + escapeHtml(s) + '</li>').join('') + '</ol>' +
      '<div class="onboard-actions"><button class="primary-btn" id="ms-primary" type="button">' + icon('download', 18) + escapeHtml(msPlan.primary) + '</button>' +
      '<button class="ghost-btn" id="ms-retry" type="button">' + icon('refresh', 18) + 'Check again</button></div></div>';
    $('#ms-primary').onclick = (e) => downloadMindLoomAi(DEFAULT_MODEL, e.currentTarget);
    $('#ms-retry').onclick = () => refreshStatus();
  } else {
    statusBox.innerHTML = '<div class="card"><b>Connected to Ollama' + (ollama.version ? ' ' + escapeHtml(ollama.version) : '') + '</b>' +
      '<p class="model-blurb">Models below run on your computer. Downloads are free and one-time; after that they work offline.</p></div>';
  }
  // installed
  const inst = $('#installed-models');
  inst.innerHTML = '';
  if (!ollama.models.length) {
    inst.innerHTML = '<div class="card"><p class="model-blurb" style="margin:0">No models downloaded yet. The default AI below is the best place to start.</p></div>';
  }
  for (const m of ollama.models) {
    const entry = catalogEntry(m.name);
    const card = document.createElement('div');
    card.className = 'model-card' + (sameModelName(m.name, settings.defaultModel) ? ' default-card' : '');
    card.innerHTML = '<div class="model-main"><div class="model-title"><span></span>' +
      (sameModelName(m.name, settings.defaultModel) ? '<span class="badge accent">Default AI</span>' : '') +
      (sameModelName(m.name, currentModel) ? '<span class="badge ok">In use</span>' : '') + capsBadges(capsFor(m.name)) + '</div>' +
      '<div class="model-name"></div><div class="model-meta"></div></div>' +
      '<div class="model-actions">' +
      '<button class="primary-btn" data-use type="button">Use this AI</button>' +
      '<button class="ghost-btn" data-default type="button">Make default</button>' +
      '<button class="ghost-btn danger" data-delete type="button">' + icon('trash', 16) + 'Delete</button></div>';
    card.querySelector('.model-title span').textContent = entry ? entry.label : m.name;
    card.querySelector('.model-name').textContent = m.name;
    card.querySelector('.model-meta').textContent =
      [formatBytes(m.size), m.parameterSize, m.quantization,
       m.modifiedAt ? 'downloaded ' + new Date(m.modifiedAt).toLocaleDateString() : ''].filter(Boolean).join(' · ');
    card.querySelector('[data-use]').onclick = () => useOllamaModel(m, false);
    card.querySelector('[data-default]').onclick = () => useOllamaModel(m, true);
    card.querySelector('[data-delete]').onclick = () => deleteOllamaModel(m);
    inst.appendChild(card);
  }
  // catalog
  const cat = $('#catalog-models');
  cat.innerHTML = '';
  for (const entry of CATALOG) {
    const installed = isInstalled(entry.name);
    const pull = pulls[entry.name];
    const card = document.createElement('div');
    card.className = 'model-card' + (entry.isDefault ? ' default-card' : '');
    card.innerHTML = '<div class="model-main"><div class="model-title"><span></span>' +
      (entry.isDefault ? '<span class="badge accent">Default AI</span>' : '') +
      (installed ? '<span class="badge ok">Downloaded</span>' : '') + capsBadges(entry.caps) + '</div>' +
      '<div class="model-name"></div><p class="model-blurb"></p><div class="model-meta"></div>' +
      '<div class="model-progress"></div></div>' +
      '<div class="model-actions"></div>';
    card.querySelector('.model-title span').textContent = entry.label;
    card.querySelector('.model-name').textContent = entry.name;
    card.querySelector('.model-blurb').textContent = entry.blurb;
    card.querySelector('.model-meta').textContent =
      (entry.approx ? 'About ' : '') + entry.sizeGB + ' GB download · ' + entry.ram;
    const progressBox = card.querySelector('.model-progress');
    progressBox.innerHTML = pullProgressHtml(entry.name);
    const errEl = progressBox.querySelector('.progress-text[style]');
    if (errEl && pull) errEl.textContent = pull.error;
    const actions = card.querySelector('.model-actions');
    if (pull && !pull.error) {
      const b = document.createElement('button');
      b.className = 'ghost-btn'; b.type = 'button';
      b.innerHTML = icon('close', 16) + 'Cancel';
      b.onclick = () => cancelPull(entry.name);
      actions.appendChild(b);
    } else if (!installed) {
      const b = document.createElement('button');
      b.className = entry.isDefault ? 'primary-btn' : 'ghost-btn'; b.type = 'button';
      b.innerHTML = icon('download', 16) + (pull && pull.error ? 'Retry download' : 'Download free');
      b.onclick = () => downloadMindLoomAi(entry.name, b);
      actions.appendChild(b);
    } else {
      const local = ollama.models.find((m) => sameModelName(m.name, entry.name));
      const b = document.createElement('button');
      b.className = 'ghost-btn danger'; b.type = 'button';
      b.innerHTML = icon('trash', 16) + 'Delete';
      b.title = 'Delete ' + entry.name + ' from this computer';
      b.onclick = () => deleteOllamaModel(local || { name: entry.name, size: Math.round(entry.sizeGB * 1e9) });
      actions.appendChild(b);
    }
    cat.appendChild(card);
  }
}


// ---------- built-in models (WebLLM, no Ollama) ----------
async function refreshBuiltinProbe() {
  if (!builtinProbe) builtinProbe = await window.BuiltinEngine.probe().catch(() => ({ ok: false, reason: 'error' }));
  return builtinProbe;
}
async function refreshBuiltinDownloaded() {
  // Engine cache is the source of truth; localStorage is only a hint.
  const found = [];
  for (const m of BUILTIN_MODELS) {
    const variantId = m.id.replace('q4f16_1', 'q4f32_1');
    if (await window.BuiltinEngine.hasModel(m.id).catch(() => false) ||
        await window.BuiltinEngine.hasModel(variantId).catch(() => false)) found.push(m.id);
  }
  const before = builtinStore.downloaded.join(',');
  builtinStore.downloaded = found;
  if (builtinStore.currentModel && !found.includes(builtinStore.currentModel)) {
    builtinStore.currentModel = found[0] || '';
    if (!builtinStore.currentModel) builtinStore.isDefault = false;
  }
  if (before !== found.join(',')) saveBuiltinStore();
  return found;
}
function builtinProgressHtml(modelId) {
  const st = builtinDownloads[modelId];
  if (!st || st.status === 'idle' || st.status === 'ready') return '';
  if (st.status === 'error') {
    return '<div class="progress-wrap"><div class="progress-text" style="color:var(--bad)"></div></div>';
  }
  const pct = Math.round((st.progress || 0) * 100);
  return '<div class="progress-wrap"><div class="progress-bar"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
    '<div class="progress-text">' + escapeHtml(st.status === 'cancelling' ? 'Cancelling…' : (st.text || 'Downloading…')) +
    ' ' + pct + '%</div></div>';
}
function renderBuiltinModels() {
  const box = $('#builtin-models');
  if (!box) return;
  box.innerHTML = '';
  const intro = document.createElement('div');
  intro.className = 'card builtin-intro';
  const probeKnown = builtinProbe;
  intro.innerHTML = '<b>Free models inside MindLoom — no Ollama, no key, no account.</b>' +
    '<p class="model-blurb">These download once (internet needed) and then run offline on your graphics card (WebGPU). ' +
    'The Ollama default AI below still works on any computer and sees images + thinks — built-in models are extra choices, ' +
    'and each card says honestly what it can and cannot do.</p>' +
    (probeKnown && !probeKnown.ok && probeKnown.reason !== 'no-f16'
      ? '<p class="model-blurb" style="color:var(--warn)"></p>' +
        '<div class="onboard-actions"><button class="primary-btn" data-ollama-fallback type="button">' + icon('cube', 16) + 'Use the Ollama AI instead</button></div>'
      : probeKnown && probeKnown.reason === 'no-f16'
        ? '<p class="model-blurb" style="color:var(--warn)">Your GPU has no shader-f16 — no problem: MindLoom downloads the f32 version of each model instead (same AI, a bit more GPU memory).</p>'
        : '');
  if (probeKnown && !probeKnown.ok) {
    intro.querySelector('[style]').textContent = builtinUnavailableReason(probeKnown);
    intro.querySelector('[data-ollama-fallback]').onclick = () => {
      setActiveProvider('ollama');
      toast('Using your free local AI (Ollama).');
      showView('chat');
    };
  }
  box.appendChild(intro);
  if (!builtinProbe) {
    refreshBuiltinProbe().then(() => { if (!$('#view-models').hidden) renderBuiltinModels(); });
  }
  if (!builtinCacheChecked) {
    builtinCacheChecked = true;
    refreshBuiltinDownloaded().then(() => {
      if (!$('#view-models').hidden) { renderBuiltinModels(); renderDownloadedModels(); }
      renderModelPicker();
    }).catch(() => {});
  }
  for (const m of BUILTIN_MODELS) {
    const downloaded = builtinStore.downloaded.includes(m.id);
    const st = builtinDownloads[m.id];
    const busy = builtinIsBusy(st);
    const isCurrent = activeProvider().id === 'builtin' && builtinStore.currentModel === m.id;
    const card = document.createElement('div');
    card.className = 'model-card' + (m.recommended ? ' default-card' : '');
    card.dataset.builtinModel = m.id;
    card.innerHTML = '<div class="model-main"><div class="model-title"><span></span>' +
      (m.recommended ? '<span class="badge accent">Recommended built-in</span>' : '') +
      (downloaded ? '<span class="badge ok">Downloaded</span>' : '') +
      (isCurrent ? '<span class="badge ok">In use</span>' : '') +
      (builtinStore.isDefault && builtinStore.currentModel === m.id ? '<span class="badge accent">Default AI</span>' : '') +
      capsBadges(m.caps) + '</div>' +
      '<div class="model-name"></div><p class="model-blurb"></p>' +
      '<p class="model-blurb builtin-note"></p><div class="model-meta"></div>' +
      '<div class="model-progress"></div></div>' +
      '<div class="model-actions"></div>';
    card.querySelector('.model-title span').textContent = m.label;
    card.querySelector('.model-name').textContent = m.id;
    card.querySelector('.model-blurb').textContent = m.blurb;
    card.querySelector('.builtin-note').textContent = m.note;
    card.querySelector('.model-meta').textContent =
      'About ' + m.sizeGB + ' GB download · needs about ' + m.vramGB + ' GB GPU memory';
    const progressBox = card.querySelector('.model-progress');
    progressBox.innerHTML = builtinProgressHtml(m.id);
    const errEl = progressBox.querySelector('.progress-text[style]');
    if (errEl && st) errEl.textContent = st.error;
    const actions = card.querySelector('.model-actions');
    const mkBtn = (label, cls, fn, disabled) => {
      const b = document.createElement('button');
      b.className = cls; b.type = 'button'; b.innerHTML = label; b.onclick = fn;
      if (disabled) b.disabled = true;
      actions.appendChild(b);
      return b;
    };
    if (busy) {
      mkBtn(icon('close', 16) + 'Cancel', 'ghost-btn', () => cancelBuiltinDownload(m.id), st.status === 'cancelling');
    } else if (!downloaded) {
      const plan = builtinDownloadPlan(builtinProbe, m.label);
      mkBtn(icon('download', 16) + (st && st.status === 'error' ? 'Retry download' : plan.primary),
        m.recommended ? 'primary-btn' : 'ghost-btn', () => downloadBuiltinModel(m.id), false);
    } else {
      mkBtn('Use this AI', 'primary-btn', () => useBuiltinModel(m.id, false));
      mkBtn('Make default', 'ghost-btn', () => useBuiltinModel(m.id, true));
      mkBtn(icon('trash', 16) + 'Delete', 'ghost-btn danger', () => deleteBuiltinModel(m.id));
    }
    box.appendChild(card);
  }
}
function builtinEngineId(modelId) {
  return builtinVariant(modelId, builtinProbe).modelId;
}
async function downloadBuiltinModel(modelId) {
  const m = builtinModelById(modelId);
  if (!m || builtinIsBusy(builtinDownloads[modelId])) return;
  const probe = await refreshBuiltinProbe();
  const plan = builtinDownloadPlan(probe, m.label);
  if (!plan.canDownload) {
    // No dead warning: switch to the Ollama AI which works here.
    toast(plan.message, 'error');
    setActiveProvider('ollama');
    showView('chat');
    renderOnboarding();
    return;
  }
  const variant = builtinVariant(modelId, probe);
  if (variant.fallback) toast(variant.note);
  builtinDownloads[modelId] = builtinDownloadReducer(builtinDownloads[modelId], { type: 'start' });
  const flag = { cancelled: false };
  builtinCancelFlags[modelId] = flag;
  renderBuiltinModels();
  try {
    await window.BuiltinEngine.loadModel(variant.modelId, (r) => {
      builtinDownloads[modelId] = builtinDownloadReducer(builtinDownloads[modelId],
        { type: 'progress', progress: r.progress, text: r.text });
      if (!$('#view-models').hidden) renderBuiltinModels();
    }, flag);
    builtinDownloads[modelId] = builtinDownloadReducer(builtinDownloads[modelId], { type: 'ready' });
    if (!builtinStore.downloaded.includes(modelId)) builtinStore.downloaded.push(modelId);
    if (!builtinStore.currentModel) builtinStore.currentModel = modelId;
    saveBuiltinStore();
    toast(m.label + ' downloaded — it now runs inside MindLoom, offline.', 'success');
  } catch (err) {
    if (err && err.cancelled) {
      builtinDownloads[modelId] = builtinDownloadReducer(builtinDownloads[modelId], { type: 'cancelled' });
      toast('Download cancelled. Partial files were removed.');
    } else {
      const msg = friendlyDownloadError(err, 'Built-in download');
      builtinDownloads[modelId] = builtinDownloadReducer(builtinDownloads[modelId], { type: 'error', error: msg });
      toast(msg, 'error');
    }
  } finally {
    delete builtinCancelFlags[modelId];
    if (!$('#view-models').hidden) { renderBuiltinModels(); renderDownloadedModels(); }
    renderModelPicker();
  }
}
function cancelBuiltinDownload(modelId) {
  const flag = builtinCancelFlags[modelId];
  if (flag) flag.cancelled = true;
  builtinDownloads[modelId] = builtinDownloadReducer(builtinDownloads[modelId], { type: 'cancel' });
  renderBuiltinModels();
  toast('Cancelling — the engine finishes its current step, then partial files are removed.');
}
function useBuiltinModel(modelId, makeDefault) {
  const m = builtinModelById(modelId);
  if (!m) return;
  builtinStore.currentModel = modelId;
  if (makeDefault) builtinStore.isDefault = true;
  saveBuiltinStore();
  setActiveProvider('builtin');
  renderBuiltinModels();
  toast(makeDefault
    ? m.label + ' is now your default AI (built-in, no Ollama needed).'
    : 'Now using ' + m.label + ' — built into MindLoom.', 'success');
  if (!makeDefault) showView('chat');
}
function deleteBuiltinModel(modelId) {
  const m = builtinModelById(modelId);
  const label = m ? m.label : modelId;
  const blocked = deleteBlockReason('builtin', modelId);
  if (blocked) { toast(blocked, 'error'); return; }
  const plan = planBuiltinDelete({ downloaded: builtinStore.downloaded, deleted: modelId,
    currentModel: builtinStore.currentModel, isDefault: builtinStore.isDefault });
  const note = plan.noneLeft
    ? ' It is your only built-in model — MindLoom will switch back to the Ollama AI.'
    : plan.wasCurrent ? ' MindLoom will switch to another downloaded built-in model instead.' : '';
  showModal({
    title: 'Delete ' + label + '?',
    body: 'This removes the built-in model from this computer and frees about ' + (m ? m.sizeGB : '?') +
      ' GB. You can download it again free any time.' + note,
    confirmText: 'Delete model', danger: true,
    onConfirm: async () => {
      const key = 'builtin:' + modelId;
      deletingModels.add(key);
      try {
        // Delete BOTH variants: a no-shader-f16 PC downloads the f32 one.
        const variantId = modelId.replace('q4f16_1', 'q4f32_1');
        const errors = [];
        for (const id of [modelId, variantId]) {
          try { await window.BuiltinEngine.deleteModel(id); } catch (err) { errors.push(err); }
        }
        const stillThere = await window.BuiltinEngine.hasModel(modelId).catch(() => false) ||
          await window.BuiltinEngine.hasModel(variantId).catch(() => false);
        if (stillThere) throw errors[0] || new Error('the model files are still in the cache');
        const after = planBuiltinDelete({ downloaded: builtinStore.downloaded, deleted: modelId,
          currentModel: builtinStore.currentModel, isDefault: builtinStore.isDefault });
        builtinStore.downloaded = after.remaining;
        builtinStore.currentModel = after.currentModel;
        builtinStore.isDefault = after.isDefault;
        delete builtinDownloads[modelId];
        saveBuiltinStore();
        if (after.noneLeft && activeProvider().id === 'builtin') setActiveProvider('ollama');
        renderBuiltinModels(); renderDownloadedModels(); onSelectionChanged(false);
        const repl = after.replacement ? builtinModelById(after.replacement) : null;
        toast(label + ' deleted — freed about ' + (m ? m.sizeGB : '?') + ' GB.' +
          (after.noneLeft ? ' No built-in model left: using the Ollama AI — download a model free when you are ready.'
            : after.wasCurrent && repl ? ' Now using ' + repl.label + '.' : ''), 'success');
      } catch (err) {
        toast(friendlyDeleteError(err, label), 'error');
        await refreshBuiltinDownloaded().catch(() => {});
        renderBuiltinModels(); renderDownloadedModels();
      } finally {
        deletingModels.delete(key);
      }
    }
  });
}

// ---------- messages ----------
const SUGGESTIONS = [
  'Explain something simply: why is the sky blue?',
  'Write a short poem about the moon',
  'Help me plan a healthy week of meals',
  'What can you do? Show me your best tricks'
];
function renderMessages() {
  const box = $('#messages');
  box.innerHTML = '';
  box.classList.remove('messages-enter'); void box.offsetWidth; box.classList.add('messages-enter');
  const chat = activeChat();
  if (!chat || !chat.messages.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.innerHTML = '<img src="../assets/icon.png" alt="">' +
      '<h1></h1><p>One free AI on your computer — chat, deep thinking, image understanding and free web search.<br>' +
      'Free forever. No API key. No account.</p><div class="suggestions"></div>';
    empty.querySelector('h1').textContent = 'Hi, I am ' + settings.assistantName;
    const sug = empty.querySelector('.suggestions');
    for (const s of SUGGESTIONS) {
      const b = document.createElement('button');
      b.className = 'suggestion'; b.type = 'button'; b.textContent = s;
      b.onclick = () => { $('#composer-input').value = s; autoGrow(); sendMessage(); };
      sug.appendChild(b);
    }
    if (agentMode) {
      const note = document.createElement('p');
      note.className = 'agent-empty-note';
      note.textContent = 'Agent mode: I can read/search files, edit code (with your confirmation), run confirmed commands in the project folder, browse the web, and use connectors like Roblox Studio. ' +
        'A local 4B model is weaker than Claude Code — for stronger coding, download qwen2.5-coder in Models or add a provider key.';
      empty.appendChild(note);
    }
    box.appendChild(empty);
    return;
  }
  chat.messages.forEach((msg, i) => box.appendChild(messageEl(chat, msg, i)));
  const saved = composerState.get(chat.id);
  if (saved && saved.scrollTop > 0 && !(streaming && streaming.chat === chat)) box.scrollTop = saved.scrollTop;
  else scrollMessages(true);
  rebindStreamingDom();
}
// If a reply is streaming into this chat, point the stream at the fresh DOM
// (tab switches re-render messages; without this the stream writes to
// detached nodes and the reply looks frozen/broken when you come back).
function rebindStreamingDom() {
  if (!streaming || !streaming.chat || streaming.chat.id !== activeChatId) return;
  const chat = streaming.chat;
  const idx = chat.messages.indexOf(streaming.msg);
  if (idx < 0) return;
  const body = $('#messages').querySelector('.msg[data-index="' + idx + '"] .msg-body');
  if (!body) return;
  streaming.msgEl = body;
  streaming.textEl = body.querySelector('.msg-text');
  if (streaming.msg.thinking) {
    streaming.thinkingBox = thinkingEl(streaming.msg.thinking, true);
    streaming.thinkingBox.classList.add('open');
    body.insertBefore(streaming.thinkingBox, streaming.textEl);
  } else streaming.thinkingBox = null;
  if (streaming.msg.toolActivity && streaming.msg.toolActivity.length) {
    streaming.activityBox = body.querySelector('.tool-activity');
  }
  if (!streaming.msg.content && !streaming.msg.thinking) {
    const typing = document.createElement('div');
    typing.className = 'typing';
    typing.innerHTML = '<i></i><i></i><i></i>';
    body.appendChild(typing);
    streaming.typing = typing;
  }
  scrollMessages(true);
}
function scrollMessages(force) {
  const box = $('#messages');
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 260;
  if (force || nearBottom) box.scrollTop = box.scrollHeight;
}
function messageEl(chat, msg, index) {
  const wrap = document.createElement('div');
  wrap.className = 'msg ' + msg.role;
  wrap.dataset.index = index;
  if (msg.role === 'user') {
    wrap.innerHTML = '<div class="msg-avatar">You</div><div class="msg-body"></div>';
    const body = wrap.querySelector('.msg-body');
    if (msg.images && msg.images.length) {
      const imgs = document.createElement('div');
      imgs.className = 'msg-images';
      for (const src of msg.images) {
        const img = document.createElement('img');
        img.src = src; img.alt = 'Attached image';
        imgs.appendChild(img);
      }
      body.appendChild(imgs);
    }
    if (msg.fileNames && msg.fileNames.length) {
      const files = document.createElement('div');
      files.className = 'msg-images';
      for (const name of msg.fileNames) {
        const chip = document.createElement('span');
        chip.className = 'badge';
        chip.innerHTML = icon('file', 13);
        chip.appendChild(document.createTextNode(name));
        files.appendChild(chip);
      }
      body.appendChild(files);
    }
    const text = document.createElement('div');
    text.className = 'msg-text';
    text.textContent = msg.content;
    text.style.whiteSpace = 'pre-wrap';
    body.appendChild(text);
  } else {
    wrap.innerHTML = '<img class="msg-avatar" src="../assets/icon.png" alt=""><div class="msg-body"></div>';
    const body = wrap.querySelector('.msg-body');
    if (msg.thinking) body.appendChild(thinkingEl(msg.thinking, false));
    if (msg.generatedImage) {
      const img = document.createElement('img');
      img.className = 'generated-img';
      img.src = msg.generatedImage;
      img.alt = 'AI-generated image';
      body.appendChild(img);
      const note = document.createElement('div');
      note.className = 'msg-meta';
      note.textContent = 'Created with the free Pollinations online image service.';
      body.appendChild(note);
    }
    if (msg.toolActivity && msg.toolActivity.length) body.appendChild(toolActivityEl(msg));
    const text = document.createElement('div');
    text.className = 'msg-text';
    decorateAssistantText(chat, msg, text);
    body.appendChild(text);
    if (msg.sources && msg.sources.length) body.appendChild(sourcesEl(msg.sources));
    body.appendChild(msgMetaEl(chat, msg, index));
  }
  wrap.oncontextmenu = (e) => {
    e.preventDefault();
    showContextMenu(e.clientX, e.clientY, [
      { label: 'Copy message', icon: 'copy', action: () => copyText(msg.content || '') }
    ]);
  };
  return wrap;
}
function thinkingEl(thinking, live) {
  const box = document.createElement('div');
  box.className = 'thinking' + (live ? ' live open' : '');
  box.innerHTML = '<button class="thinking-head" type="button">' + icon('brain', 17) +
    '<span>' + (live ? 'Thinking…' : 'Thinking') + '</span>' +
    '<span class="chev">' + icon('back', 16) + '</span></button><div class="thinking-body"></div>';
  box.querySelector('.chev').style.transform = 'rotate(-90deg)';
  box.querySelector('.thinking-body').textContent = thinking;
  box.querySelector('.thinking-head').onclick = () => box.classList.toggle('open');
  return box;
}
function sourcesEl(sources) {
  const wrap = document.createElement('div');
  wrap.className = 'sources';
  for (const s of sources) {
    const a = document.createElement('a');
    a.className = 'source-chip';
    a.href = s.url;
    a.dataset.external = '1';
    let host = s.url;
    try { host = new URL(s.url).hostname.replace(/^www\./, ''); } catch { /* keep */ }
    a.innerHTML = icon('globe', 13) + '<span></span>';
    a.querySelector('span').textContent = host + ' — ' + s.title;
    a.title = s.title + '\n' + s.url;
    wrap.appendChild(a);
  }
  return wrap;
}
function msgMetaEl(chat, msg, index) {
  const meta = document.createElement('div');
  meta.className = 'msg-meta';
  const parts = [];
  if (msg.model) { const e = catalogEntry(msg.model); parts.push(e ? e.label : msg.model); }
  if (msg.stats && msg.stats.tokens) {
    let s = msg.stats.tokens + ' tokens';
    if (msg.stats.seconds > 0) s += ' · ' + (msg.stats.tokens / msg.stats.seconds).toFixed(1) + ' tok/s';
    parts.push(s);
  }
  const label = document.createElement('span');
  label.textContent = parts.join(' · ');
  meta.appendChild(label);
  const spacer = document.createElement('span');
  spacer.className = 'spacer';
  meta.appendChild(spacer);
  const mkBtn = (iconName, title, fn) => {
    const b = document.createElement('button');
    b.className = 'icon-btn'; b.type = 'button'; b.title = title;
    b.innerHTML = icon(iconName, 16);
    b.onclick = () => fn(b);
    meta.appendChild(b);
    return b;
  };
  if (msg.content) mkBtn('copy', 'Copy answer', () => copyText(msg.content));
  if (msg.content) mkBtn('speaker', 'Read aloud', (b) => speak(msg.content, b));
  if (msg.generatedImage) mkBtn('download', 'Save image', async () => {
    const res = await api.saveFile({ defaultName: 'mindloom-image.jpg', base64: msg.generatedImage });
    if (res.ok) toast('Image saved.', 'success');
    else if (!res.canceled) toast('Save failed: ' + (res.error || ''), 'error');
  });
  const isLast = index === chat.messages.length - 1;
  if (isLast && !streaming) mkBtn('refresh', 'Regenerate answer', () => regenerate());
  return meta;
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied.', 'success'); }
  catch { toast('Copy failed in this window.', 'error'); }
}
function speak(text, btn) {
  if (!('speechSynthesis' in window)) { toast('Read-aloud is not available in this runtime.', 'error'); return; }
  if (speakingBtn === btn && speechSynthesis.speaking) {
    speechSynthesis.cancel();
    speakingBtn = null;
    return;
  }
  speechSynthesis.cancel();
  const clean = text.replace(/```[\s\S]*?```/g, ' code block. ').replace(/[#>*_`|]/g, ' ').slice(0, 6000);
  const utter = new SpeechSynthesisUtterance(clean);
  utter.rate = settings.ttsRate;
  if (settings.ttsVoice) {
    const voice = speechSynthesis.getVoices().find((v) => v.name === settings.ttsVoice);
    if (voice) utter.voice = voice;
  }
  speakingBtn = btn;
  utter.onend = utter.onerror = () => { if (speakingBtn === btn) speakingBtn = null; };
  speechSynthesis.speak(utter);
}

// ---------- sending ----------
function buildPayloadMessages(chat, searchContext, extraMessages) {
  const msgs = systemContextParts(chat, searchContext).map((content) => ({ role: 'system', content }));
  for (const m of chat.messages) {
    if (m.role === 'user') {
      let content = m.content || '';
      if (m.fileContext) content += '\n\n' + m.fileContext;
      const out = { role: 'user', content };
      if (m.images && m.images.length) {
        out.images = m.images.map((d) => d.replace(/^data:image\/[^;]+;base64,/, ''));
      }
      msgs.push(out);
    } else if (m.content) {
      msgs.push({ role: 'assistant', content: m.content.replace(/\[\[artifact:[^\]]+\]\]/g, '(artifact shown in side panel)') });
    }
  }
  for (const extra of extraMessages || []) msgs.push(extra);
  return msgs;
}
async function sendMessage() {
  if (streaming) {
    toast(streaming.chat && streaming.chat.id !== activeChatId
      ? 'A reply is still finishing in another tab — your draft here is saved. Wait for it, or press Stop.'
      : 'Wait for the current reply, or press Stop.');
    return;
  }
  const input = $('#composer-input');
  const text = input.value.trim();
  if (!text && !attachments.length) return;
  const skillCmd = !attachments.length ? parseSkillCommand(text) : null;
  if (skillCmd) {
    input.value = '';
    autoGrow();
    handleSkillCommand(skillCmd);
    return;
  }
  if (imageMode) return generateImageFlow(text);
  const memCmd = settings.memoryEnabled && !attachments.length ? parseMemoryCommand(text) : null;
  if (memCmd) {
    const chat = ensureChat();
    chat.messages.push({
      role: 'user', content: text, thinking: '', images: [], generatedImage: '', sources: [],
      model: '', fileContext: '', fileNames: [], stats: null, ts: Date.now()
    });
    let reply;
    if (memCmd.action === 'remember') {
      const exists = memories.some((m) => m.text.toLowerCase() === memCmd.text.toLowerCase());
      if (!exists) {
        memories.push({ id: uid(), text: memCmd.text, createdAt: Date.now(), updatedAt: Date.now() });
        saveMemories();
      }
      reply = exists
        ? 'I already remember that: "' + memCmd.text + '" (saved locally, manage it in Settings > Assistant extras).'
        : 'Saved to memory: "' + memCmd.text + '". I will remember it in every chat. Manage memories in Settings > Assistant extras.';
    } else {
      const match = findMemoryMatch(memories, memCmd.text);
      if (match) {
        memories = memories.filter((m) => m.id !== match.id);
        saveMemories();
        reply = 'Forgotten: "' + match.text + '". It is removed from memory on this computer.';
      } else {
        reply = 'I could not find a saved memory matching "' + memCmd.text + '", so nothing was removed. Your saved memories are listed in Settings > Assistant extras.';
      }
    }
    chat.messages.push({
      role: 'assistant', content: reply, thinking: '', images: [], generatedImage: '', sources: [],
      model: '', fileContext: '', fileNames: [], stats: null, ts: Date.now(), toolActivity: [], artifactIds: []
    });
    if (chat.title === 'New chat') chat.title = text.slice(0, 60);
    chat.updatedAt = Date.now();
    input.value = '';
    autoGrow(); saveChats(); renderChatList(); renderMessages();
    return;
  }
  const prov = activeProvider();
  if (prov.id === 'ollama' && ollama.state !== 'connected') {
    toast('Your AI is not running yet — finish the one-time Ollama setup above. It is free, no account.', 'error');
    renderOnboarding();
    return;
  }
  if (prov.id === 'ollama' && !isInstalled(currentModel)) {
    toast('The AI model is not downloaded yet — one click above downloads it free.', 'error');
    renderOnboarding();
    return;
  }
  if (prov.id === 'builtin') {
    if (!builtinStore.currentModel || !builtinStore.downloaded.includes(builtinStore.currentModel)) {
      toast('Download a built-in model first — Models page, "Built-in models" section. Free, no Ollama needed.', 'error');
      showView('models');
      return;
    }
  } else if (prov.id !== 'ollama') {
    const cfg = providerConfig(prov.id);
    if (!cfg.model) { toast('Set a model name for ' + prov.name + ' in Settings > Models & Providers first.', 'error'); showView('settings'); return; }
    if (prov.needsKey && !cfg.apiKey) { toast(prov.name + ' needs your API key — add it in Settings > Models & Providers. The default local AI needs no key.', 'error'); showView('settings'); return; }
  }
  const imageAtts = attachments.filter((a) => a.kind === 'image');
  const sel = currentSelection();
  if (imageAtts.length && sel.caps.vision === false) {
    toast(sel.label + ' cannot see images. Switch to a vision model (e.g. Qwen3-VL, the default AI) in the model picker, or remove the image. Your message and attachments are kept.', 'error');
    return;
  }
  const chat = ensureChat();
  const fileAtts = attachments.filter((a) => a.kind === 'file');
  const userMsg = {
    role: 'user', content: text, thinking: '',
    images: imageAtts.map((a) => a.dataUrl),
    generatedImage: '', sources: [], model: '',
    fileContext: fileAtts.map((f) => '--- File: ' + f.name + ' ---\n' + f.text + '\n--- End of ' + f.name + ' ---').join('\n\n'),
    fileNames: fileAtts.map((f) => f.name),
    stats: null, ts: Date.now()
  };
  chat.messages.push(userMsg);
  if (chat.title === 'New chat' && text) chat.title = text.slice(0, 60);
  chat.updatedAt = Date.now();
  input.value = '';
  attachments = [];
  renderAttachments(); autoGrow(); saveChats(); renderChatList(); renderMessages(); renderOnboarding();
  await runAssistant(chat);
}
async function runAssistant(chat) {
  // Snapshot provider/model/caps/toggles for THIS reply. Switching model,
  // provider or tab mid-stream applies to the next message only and can
  // never hijack or crash the reply already running.
  const runSel = currentSelection();
  const runProv = runSel.provider;
  const runCaps = runSel.caps;
  const runEffort = validEffort((chat && chat.effort) || settings.effort);
  const runEffortSupport = effortSupport(runCaps, runProv.id, runSel.model, runSel.label);
  const runParams = runEffortSupport.enabled ? effortParams(runEffort, runProv.id, settings) : null;
  const runThink = runParams ? runParams.think : thinkOn && runCaps.thinking !== false;
  const runWeb = webOn;
  const runAgent = agentMode && settings.agentModeAvailable;
  const assistantMsg = {
    role: 'assistant', content: '', thinking: '', images: [], generatedImage: '',
    sources: [], model: runProv.id === 'builtin' ? runSel.label : runSel.model,
    fileContext: '', fileNames: [], stats: null, ts: Date.now(), toolActivity: [], artifactIds: []
  };
  chat.messages.push(assistantMsg);
  renderMessages();
  const box = $('#messages');
  const msgEl = box.querySelector('.msg[data-index="' + (chat.messages.length - 1) + '"] .msg-body');
  const typing = document.createElement('div');
  typing.className = 'typing';
  typing.innerHTML = '<i></i><i></i><i></i>';
  msgEl.appendChild(typing);
  scrollMessages(true);
  setStreamingUi(true);
  agentStop = false;

  // Optional free web search first.
  let searchContext = '';
  const lastUser = [...chat.messages].reverse().find((m) => m.role === 'user');
  if (runWeb && lastUser && lastUser.content) {
    const note = document.createElement('div');
    note.className = 'msg-meta';
    note.textContent = 'Searching the web free…';
    msgEl.insertBefore(note, typing);
    const res = await api.webSearch(lastUser.content).catch((e) => ({ ok: false, error: String(e) }));
    note.remove();
    if (res.ok) {
      assistantMsg.sources = res.results.slice(0, 6).map((r) => ({ title: r.title, url: r.url }));
      const lines = ['Web search results (from ' + res.engine + ') for the user question. Use them when helpful, and mention sources naturally. If results do not answer the question, say so honestly. Tap a source below the answer to open it in the built-in browser.'];
      res.results.slice(0, 6).forEach((r, i) => {
        lines.push('[' + (i + 1) + '] ' + r.title + ' — ' + r.url + (r.snippet ? '\n' + r.snippet : ''));
      });
      for (const page of res.pages || []) {
        lines.push('--- Page text from ' + page.url + ' ---\n' + page.text);
      }
      searchContext = lines.join('\n\n');
    } else {
      toast(res.error || 'Web search failed — answering without it.', 'error');
    }
  }

  const useAgent = runAgent;
  let tools = [];
  if (useAgent) {
    if (runCaps.tools === false) {
      toast(runSel.label + ' does not support Agent tools — answering as normal chat. ' +
        'Switch to a tools model (e.g. Qwen3-VL or Hermes 3 built-in) for Agent mode.', 'error');
    } else {
      tools = await collectToolDefinitions();
      if (!tools.length) toast('Agent mode is on, but every tool category is turned off in Settings > Agent — answering as normal chat.');
    }
  }
  const extraOllama = []; // tool-loop messages, Ollama shape
  const extraOpenAi = []; // tool-loop messages, OpenAI shape
  const maxSteps = Math.max(1, settings.maxAgentSteps || 8);
  let toolsRetried = false;
  let finalError = '';
  let stopped = false;

  const activityBox = document.createElement('div');
  activityBox.className = 'tool-activity live';
  if (msgEl.isConnected) msgEl.insertBefore(activityBox, typing);
  const renderActivity = () => {
    const box = (streaming && streaming.activityBox && streaming.activityBox.isConnected)
      ? streaming.activityBox : activityBox;
    if (!box.isConnected) return;
    box.innerHTML = '';
    for (const t of assistantMsg.toolActivity) {
      const chip = document.createElement('span');
      chip.className = 'tool-chip ' + t.status;
      chip.innerHTML = icon(t.status === 'error' || t.status === 'denied' ? 'close' : t.status === 'running' ? 'refresh' : 'check', 13) + '<span></span>';
      chip.querySelector('span').textContent = t.label + (t.detail ? ' — ' + t.detail : '');
      box.appendChild(chip);
    }
    scrollMessages(false);
  };

  for (let round = 0; round <= maxSteps; round++) {
    if (agentStop) { stopped = true; break; }
    const id = uid();
    const roundResult = await new Promise((resolve) => {
      streaming = {
        id, chat, msg: assistantMsg, msgEl, typing, thinkingBox: null, activityBox,
        textEl: msgEl.querySelector('.msg-text'),
        runProvider: runProv.id, runModel: runSel.model,
        toolCalls: [], resolveRound: resolve
      };
      const prov = runProv;
      if (prov.id === 'builtin') {
        const modelId = builtinEngineId(runSel.model);
        const caps = builtinCaps(modelId);
        const systemMsgs = systemContextParts(chat, searchContext).map((content) => ({ role: 'system', content }));
        const history = chat.messages.filter((m) => m !== assistantMsg).map((m) => {
          let content = m.role === 'user' && m.fileContext ? (m.content + '\n\n' + m.fileContext) : m.content;
          if (m.role === 'user' && caps.includes('vision') && m.images && m.images.length) {
            return { role: m.role, content: [
              { type: 'text', text: content || 'Describe this image.' },
              ...m.images.map((url) => ({ type: 'image_url', image_url: { url } }))
            ] };
          }
          return { role: m.role, content };
        }).filter((m) => m.content && (typeof m.content !== 'string' || m.content.trim()));
        // Qwen3: /no_think turns deep thinking off for this reply.
        if (caps.includes('thinking') && !runThink && /^Qwen3/.test(modelId)) {
          const last = [...history].reverse().find((m) => m.role === 'user' && typeof m.content === 'string');
          if (last) last.content += ' /no_think';
        }
        const splitter = createThinkSplitter();
        const cancelFlag = { cancelled: false };
        if (streaming) streaming.builtinCancel = cancelFlag;
        const started = Date.now();
        let tokenEstimate = 0;
        window.BuiltinEngine.chat({
          modelId,
          messages: trimHistory([...systemMsgs, ...history, ...extraOpenAi], runParams ? runParams.historyLimit : 0),
          temperature: runParams && runParams.builtin ? runParams.builtin.temperature : settings.temperature,
          maxTokens: runParams && runParams.builtin ? runParams.builtin.maxTokens : undefined,
          tools: tools.length ? tools : undefined,
          cancelFlag,
          onChunk: ({ content }) => {
            const parts = splitter.feed(content);
            tokenEstimate += Math.max(1, Math.round(content.length / 4));
            if (parts.thinking || parts.content) {
              applyStreamChunk(streaming, { type: 'chunk', thinking: parts.thinking, content: parts.content });
            }
          }
        }).then((res) => {
          const rest = splitter.flush();
          if (rest.thinking || rest.content) {
            applyStreamChunk(streaming, { type: 'chunk', thinking: rest.thinking, content: rest.content });
          }
          const seconds = Math.max(0.1, (Date.now() - started) / 1000);
          const tokens = res.usage && res.usage.completion_tokens ? res.usage.completion_tokens : tokenEstimate;
          resolve({
            type: cancelFlag.cancelled || agentStop ? 'stopped' : 'done',
            toolCalls: res.toolCalls || [],
            stats: { tokens, seconds }
          });
        }).catch((err) => resolve({
          type: 'error',
          error: 'Built-in model failed: ' + String(err && err.message || err) +
            ' If GPU memory ran out, try a smaller built-in model or the Ollama AI.',
          toolCalls: []
        }));
      } else if (prov.id !== 'ollama') {
        const cfg = { ...providerConfig(prov.id), model: runSel.model };
        const systemMsgs = systemContextParts(chat, searchContext).map((content) => ({ role: 'system', content }));
        const history = stripImagesIfNoVision(chat.messages.filter((m) => m !== assistantMsg).map((m) => ({
          role: m.role,
          content: m.role === 'user' && m.fileContext ? (m.content + '\n\n' + m.fileContext) : m.content,
          images: m.images || []
        })), runCaps).filter((m) => m.content || (m.images && m.images.length));
        api.providerChat({
          id, baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model,
          messages: trimHistory([...systemMsgs, ...toOpenAiMessages([...history, ...extraOpenAi])], runParams ? runParams.historyLimit : 0),
          temperature: settings.temperature, providerName: prov.name,
          extra: runParams ? runParams.providerExtra : {},
          tools: tools.length ? tools : undefined
        }).catch((e) => resolve({ type: 'error', error: String(e), toolCalls: [] }));
      } else {
        // Never send the think flag to a model that does not support it.
        const think = runCaps.thinking === true ? runThink : null;
        api.chatStart({
          id,
          host: settings.ollamaHost,
          model: runSel.model,
          messages: trimHistory(stripImagesIfNoVision(buildPayloadMessages(chat, searchContext, extraOllama), runCaps), runParams ? runParams.historyLimit : 0),
          think,
          options: runParams && runParams.ollamaOptions ? runParams.ollamaOptions
            : { temperature: settings.temperature, num_ctx: settings.numCtx },
          keepAlive: settings.keepAlive,
          tools: tools.length ? tools : undefined
        }).catch((e) => resolve({ type: 'error', error: String(e), toolCalls: [] }));
      }
    });
    streaming = null;
    if (roundResult.stats) assistantMsg.stats = roundResult.stats;
    if (roundResult.type === 'stopped' || agentStop) { stopped = true; break; }
    if (roundResult.type === 'error') {
      // Model/provider may not support tools: retry once without them.
      if (tools.length && !toolsRetried && /tool/i.test(roundResult.error || '')) {
        toolsRetried = true;
        tools = [];
        toast('This model/provider does not support tools — continuing as normal chat without tools.', 'error');
        round--; // retry same round without tools
        continue;
      }
      finalError = roundResult.error || 'Unknown error.';
      break;
    }
    const calls = roundResult.toolCalls || [];
    if (!calls.length) break;
    if (round >= maxSteps) {
      assistantMsg.content += (assistantMsg.content ? '\n\n' : '') +
        '*(Agent stopped: reached the max of ' + maxSteps + ' tool steps for one message. Ask me to continue, or raise Max agent steps in Settings > Agent.)*';
      break;
    }
    // Record the assistant tool-call turn for both provider shapes.
    extraOllama.push({
      role: 'assistant', content: '',
      tool_calls: calls.map((c) => ({ function: { name: c.name, arguments: c.args && typeof c.args === 'object' ? c.args : {} } }))
    });
    extraOpenAi.push({
      role: 'assistant', content: '',
      tool_calls: calls.map((c) => ({
        id: c.id || uid(), type: 'function',
        function: { name: c.name, arguments: JSON.stringify(c.args && typeof c.args === 'object' ? c.args : {}) }
      }))
    });
    for (const call of calls) {
      if (agentStop) { stopped = true; break; }
      const label = toolDisplayLabel(call.name);
      const activity = { name: call.name, label, status: 'running', detail: '' };
      assistantMsg.toolActivity.push(activity);
      renderActivity();
      const { res, denied, imageDataUrl } = await executeToolCall(chat, call);
      activity.status = denied ? 'denied' : res && res.ok ? 'done' : 'error';
      if (denied) activity.detail = 'you declined';
      else if (res && !res.ok) activity.detail = String(res.error || '').slice(0, 90);
      renderActivity();
      const text = resultText(res);
      extraOllama.push({ role: 'tool', content: text });
      extraOpenAi.push({ role: 'tool', tool_call_id: call.id || '', content: text });
      if (imageDataUrl) {
        const img = document.createElement('img');
        img.className = 'generated-img';
        img.src = imageDataUrl;
        img.alt = 'Screenshot the AI took';
        const liveBody = streaming && streaming.msgEl && streaming.msgEl.isConnected ? streaming.msgEl : msgEl;
        if (liveBody.isConnected) liveBody.insertBefore(img, liveBody.querySelector('.msg-text'));
        extraOllama.push({
          role: 'user', content: 'Here is the screenshot image. Look at it and continue.',
          images: [imageDataUrl.replace(/^data:image\/[^;]+;base64,/, '')]
        });
        extraOpenAi.push({ role: 'user', content: 'Here is the screenshot image. Look at it and continue.', images: [imageDataUrl] });
        if (!assistantMsg.images) assistantMsg.images = [];
      }
    }
    if (stopped) break;
    // Next round: model sees tool results and continues / answers.
    if (assistantMsg.content && !assistantMsg.content.endsWith('\n')) assistantMsg.content += '\n';
  }

  if (typing.parentNode) typing.remove();
  if (stopped && !assistantMsg.content.trim()) assistantMsg.content = '*(Stopped.)*';
  if (finalError) {
    assistantMsg.content = (assistantMsg.content ? assistantMsg.content + '\n\n' : '') +
      '**Something went wrong.** ' + finalError;
    toast(finalError, 'error');
  }
  const newArtifact = extractArtifacts(chat, assistantMsg);
  chat.updatedAt = Date.now();
  streaming = null;
  setStreamingUi(false);
  saveChats(); renderChatList();
  if (chat.id === activeChatId) { renderMessages(); renderAgentBar(); }
  if (newArtifact && chat.id === activeChatId) openArtifactPanel(chat, newArtifact);
}
function applyStreamChunk(s, ev) {
  if (!s) return;
  // Always update the message object; only touch DOM if it is still live
  // (user may be looking at another tab while this reply streams).
  const live = s.msgEl && s.msgEl.isConnected && s.chat && s.chat.id === activeChatId;
  if (live && s.typing && s.typing.parentNode) s.typing.remove();
  if (ev.thinking) {
    s.msg.thinking += ev.thinking;
    if (live) {
      if (!s.thinkingBox || !s.thinkingBox.isConnected) {
        s.thinkingBox = thinkingEl('', true);
        s.msgEl.insertBefore(s.thinkingBox, s.textEl);
      }
      s.thinkingBox.querySelector('.thinking-body').textContent = s.msg.thinking;
    }
  }
  if (ev.content) {
    s.msg.content += ev.content;
    if (live && s.textEl && s.textEl.isConnected) {
      // Coalesce markdown renders to animation frames for smooth streaming.
      if (!s.renderQueued) {
        s.renderQueued = true;
        requestAnimationFrame(() => {
          s.renderQueued = false;
          if (s.textEl && s.textEl.isConnected) s.textEl.innerHTML = renderMarkdown(s.msg.content);
        });
      }
    }
  }
  if (live) scrollMessages(false);
}
api.onChatEvent((ev) => {
  if (!streaming || ev.id !== streaming.id) return;
  const s = streaming;
  if (ev.type === 'chunk') {
    applyStreamChunk(s, ev);
  } else if (ev.type === 'tool-calls') {
    s.toolCalls = ev.toolCalls || [];
  } else if (ev.type === 'notice') {
    toast(ev.message);
  } else if (ev.type === 'done' || ev.type === 'stopped' || ev.type === 'error') {
    const resolve = s.resolveRound;
    const result = { type: ev.type, error: ev.error, stats: ev.stats, toolCalls: s.toolCalls || [] };
    if (resolve) resolve(result);
  }
});

function setStreamingUi(on) {
  $('#send-btn').hidden = on;
  $('#stop-btn').hidden = !on;
}
async function regenerate() {
  if (streaming) return;
  const chat = activeChat();
  if (!chat || !chat.messages.length) return;
  if (chat.messages[chat.messages.length - 1].role === 'assistant') chat.messages.pop();
  if (!chat.messages.length) { renderMessages(); return; }
  saveChats(); renderMessages();
  await runAssistant(chat);
}
async function generateImageFlow(prompt) {
  if (!prompt) { toast('Describe the image you want first.'); return; }
  const chat = ensureChat();
  chat.messages.push({
    role: 'user', content: prompt, thinking: '', images: [], generatedImage: '', sources: [],
    model: '', fileContext: '', fileNames: [], stats: null, ts: Date.now()
  });
  if (chat.title === 'New chat') chat.title = 'Image: ' + prompt.slice(0, 50);
  const assistantMsg = {
    role: 'assistant', content: 'Creating your image with the free Pollinations online service…',
    thinking: '', images: [], generatedImage: '', sources: [], model: '', fileContext: '', fileNames: [], stats: null, ts: Date.now()
  };
  chat.messages.push(assistantMsg);
  chat.updatedAt = Date.now();
  $('#composer-input').value = '';
  autoGrow(); saveChats(); renderChatList(); renderMessages();
  setStreamingUi(true);
  streaming = { id: 'image-' + uid(), chat, msg: assistantMsg };
  const res = await api.generateImage(prompt).catch((e) => ({ ok: false, error: String(e) }));
  streaming = null;
  setStreamingUi(false);
  if (res.ok) {
    assistantMsg.generatedImage = res.dataUrl;
    assistantMsg.content = '';
    toast('Image created — free, no account.', 'success');
  } else {
    assistantMsg.content = '**Image creation failed.** ' + (res.error || 'Unknown error.');
    toast(res.error || 'Image creation failed.', 'error');
  }
  saveChats();
  if (chat.id === activeChatId) renderMessages(); else renderChatList();
}

// ---------- attachments ----------
const TEXT_EXT = /\.(txt|md|markdown|json|csv|log|js|ts|py|html|css|xml|yml|yaml|ini|toml|sh|bat|c|cpp|h|java|rs|go|rb|php)$/i;
async function addFiles(fileList) {
  for (const file of Array.from(fileList || [])) {
    if (attachments.length >= 8) { toast('Maximum 8 attachments per message.'); break; }
    if (file.type && file.type.startsWith('image/')) {
      const sel = currentSelection();
      if (sel.caps.vision === false) {
        toast(sel.label + ' cannot see images — switch to a vision model (e.g. Qwen3-VL) to attach ' + file.name + '. Text files still work.', 'error');
        continue;
      }
      if (file.size > 12 * 1024 * 1024) { toast(file.name + ' is too big (max 12 MB per image).', 'error'); continue; }
      const dataUrl = await readAsDataUrl(file);
      attachments.push({ kind: 'image', name: file.name || 'image', dataUrl });
    } else if (TEXT_EXT.test(file.name) || (file.type && file.type.startsWith('text/'))) {
      if (file.size > 512 * 1024) { toast(file.name + ' is too big (max 512 KB per text file).', 'error'); continue; }
      const text = await file.text();
      attachments.push({ kind: 'file', name: file.name, text: text.slice(0, 120000) });
    } else if (/\.pdf$/i.test(file.name)) {
      toast('PDF files are not supported yet — copy the text into a .txt file, or paste it into the message.', 'error');
    } else {
      toast(file.name + ': only images and text/code files are supported.', 'error');
    }
  }
  renderAttachments();
}
function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
function renderAttachments() {
  const box = $('#attachments');
  box.innerHTML = '';
  attachments.forEach((att, i) => {
    const chip = document.createElement('div');
    chip.className = 'attach-chip';
    if (att.kind === 'image') {
      const img = document.createElement('img');
      img.src = att.dataUrl; img.alt = att.name;
      chip.appendChild(img);
    } else {
      chip.innerHTML = icon('file', 20);
    }
    const label = document.createElement('span');
    label.textContent = att.name;
    chip.appendChild(label);
    const remove = document.createElement('button');
    remove.className = 'remove'; remove.type = 'button'; remove.title = 'Remove';
    remove.innerHTML = icon('close', 12);
    remove.onclick = () => { attachments.splice(i, 1); renderAttachments(); };
    chip.appendChild(remove);
    box.appendChild(chip);
  });
}

// ---------- settings page ----------
function settingCard(title, sub) {
  const card = document.createElement('div');
  card.className = 'setting-card';
  card.innerHTML = '<h3></h3>' + (sub ? '<p class="sub"></p>' : '');
  card.querySelector('h3').textContent = title;
  if (sub) card.querySelector('.sub').textContent = sub;
  return card;
}
function switchRow(title, sub, value, onChange) {
  const row = document.createElement('div');
  row.className = 'field-row';
  row.innerHTML = '<div class="fr-text"><b></b><span></span></div>' +
    '<label class="switch"><input type="checkbox"><span class="track"></span></label>';
  row.querySelector('b').textContent = title;
  row.querySelector('span').textContent = sub;
  const input = row.querySelector('input');
  input.checked = !!value;
  input.onchange = () => onChange(input.checked);
  return row;
}
function segRow(options, value, onChange) {
  const wrap = document.createElement('div');
  wrap.className = 'seg-row';
  for (const opt of options) {
    const b = document.createElement('button');
    b.className = 'seg-btn' + (opt.value === value ? ' selected' : '');
    b.type = 'button';
    b.textContent = opt.label;
    b.onclick = () => { onChange(opt.value); renderSettings(); };
    wrap.appendChild(b);
  }
  return wrap;
}
function renderSettings() {
  const body = $('#settings-body');
  body.innerHTML = '';
  const grid = document.createElement('div');
  grid.className = 'settings-grid';
  body.appendChild(grid);
  const update = (patch) => { settings = validateSettings({ ...settings, ...patch }); saveSettings(); applyAppearance(); renderModelPicker(); };

  // Assistant
  const assistant = settingCard('Your assistant', 'Name and personality of your free AI. This is sent to the model with every chat.');
  assistant.insertAdjacentHTML('beforeend',
    '<div class="field"><label for="set-name">Assistant name</label><input id="set-name" type="text" maxlength="60"></div>' +
    '<div class="field"><label for="set-preset">Personality preset</label><select id="set-preset">' +
    '<option value="default">Default — helpful and honest</option><option value="coder">Coder</option>' +
    '<option value="teacher">Teacher</option><option value="writer">Writer</option><option value="custom">Custom</option></select></div>' +
    '<div class="field"><label for="set-system">System prompt</label><textarea id="set-system" rows="4"></textarea>' +
    '<div class="hint">Instructions the AI follows in every chat. Editing this switches the preset to Custom.</div></div>');
  const nameInput = assistant.querySelector('#set-name');
  nameInput.value = settings.assistantName;
  nameInput.onchange = () => update({ assistantName: nameInput.value });
  const presetSel = assistant.querySelector('#set-preset');
  presetSel.value = settings.systemPreset;
  const systemArea = assistant.querySelector('#set-system');
  systemArea.value = settings.systemPrompt;
  presetSel.onchange = () => {
    const preset = presetSel.value;
    update({ systemPreset: preset, systemPrompt: preset === 'custom' ? settings.systemPrompt : SYSTEM_PRESETS[preset] });
    renderSettings();
  };
  systemArea.onchange = () => update({ systemPreset: 'custom', systemPrompt: systemArea.value });
  grid.appendChild(assistant);

  // AI behaviour
  const behaviour = settingCard('AI behaviour', 'How the model answers. The defaults work well for most people.');
  behaviour.insertAdjacentHTML('beforeend',
    '<div class="field"><label>Creativity (temperature) — <span class="range-val" id="temp-val"></span></label>' +
    '<input id="set-temp" type="range" min="0" max="2" step="0.1">' +
    '<div class="hint">Lower = focused and factual. Higher = more creative and surprising.</div></div>' +
    '<div class="field"><label for="set-ctx">Memory (context length)</label><select id="set-ctx">' +
    '<option value="4096">4K — lightest</option><option value="8192">8K — recommended</option>' +
    '<option value="16384">16K — longer chats</option><option value="32768">32K — needs more RAM</option>' +
    '<option value="65536">64K — strong computers</option></select>' +
    '<div class="hint">How much conversation the AI remembers at once. Bigger uses more RAM and can be slower.</div></div>' +
    '<div class="field"><label for="set-keepalive">Keep model loaded</label><select id="set-keepalive">' +
    '<option value="5m">5 minutes</option><option value="10m">10 minutes</option><option value="30m">30 minutes</option>' +
    '<option value="1h">1 hour</option><option value="-1">Until I close the app</option></select>' +
    '<div class="hint">Keeping the model in memory makes the next answer start faster.</div></div>');
  const temp = behaviour.querySelector('#set-temp');
  temp.value = settings.temperature;
  behaviour.querySelector('#temp-val').textContent = Number(settings.temperature).toFixed(1);
  temp.oninput = () => { behaviour.querySelector('#temp-val').textContent = Number(temp.value).toFixed(1); };
  temp.onchange = () => update({ temperature: Number(temp.value) });
  const ctx = behaviour.querySelector('#set-ctx');
  ctx.value = String(settings.numCtx);
  if (!ctx.value) ctx.value = '8192';
  ctx.onchange = () => update({ numCtx: Number(ctx.value) });
  const keep = behaviour.querySelector('#set-keepalive');
  keep.value = settings.keepAlive;
  if (!keep.value) keep.value = '10m';
  keep.onchange = () => update({ keepAlive: keep.value });
  behaviour.appendChild(switchRow('Deep thinking by default', 'The AI reasons step by step before answering (thinking models only).', settings.thinkDefault, (v) => { thinkOn = v; update({ thinkDefault: v }); renderToggles(); }));
  behaviour.appendChild(switchRow('Web search by default', 'Search the web free before answering. Needs internet; chat still works offline when this is off.', settings.webSearchDefault, (v) => { webOn = v; update({ webSearchDefault: v }); renderToggles(); }));
  grid.appendChild(behaviour);

  // Model + Ollama
  const modelCard = settingCard('Model & Ollama', 'Free forever. No API key. No account. Models run on your computer through Ollama.');
  modelCard.insertAdjacentHTML('beforeend',
    '<div class="field"><label for="set-model">Default AI model</label><select id="set-model"></select>' +
    '<div class="hint">Downloaded models only. Manage downloads on the Models page.</div></div>' +
    '<div class="field"><label for="set-host">Ollama address</label><input id="set-host" type="text" spellcheck="false">' +
    '<div class="hint">Normally http://localhost:11434 — only change this if Ollama runs on another computer.</div></div>');
  const modelSel = modelCard.querySelector('#set-model');
  const names = installedNames().length ? installedNames() : [DEFAULT_MODEL];
  for (const name of names) {
    const opt = document.createElement('option');
    opt.value = name;
    const entry = catalogEntry(name);
    opt.textContent = (entry ? entry.label + ' (' + name + ')' : name);
    modelSel.appendChild(opt);
  }
  modelSel.value = names.includes(settings.defaultModel) ? settings.defaultModel : names[0];
  modelSel.onchange = () => {
    update({ defaultModel: modelSel.value });
    currentModel = modelSel.value;
    localStorage.setItem(LS_MODEL, currentModel);
    refreshCaps(currentModel);
    renderModelPicker();
    toast('Default AI changed.', 'success');
  };
  const hostInput = modelCard.querySelector('#set-host');
  hostInput.value = settings.ollamaHost;
  hostInput.onchange = async () => {
    update({ ollamaHost: hostInput.value });
    hostInput.value = settings.ollamaHost;
    capsCache = {};
    await refreshStatus();
    toast(ollama.state === 'connected' ? 'Connected to Ollama.' : 'Ollama is not answering at that address.', ollama.state === 'connected' ? 'success' : 'error');
  };
  const modelsBtnRow = document.createElement('div');
  modelsBtnRow.className = 'onboard-actions';
  modelsBtnRow.innerHTML = '<button class="ghost-btn" type="button">' + icon('cube', 17) + 'Open Models page</button>';
  modelsBtnRow.querySelector('button').onclick = () => showView('models');
  modelCard.appendChild(modelsBtnRow);
  grid.appendChild(modelCard);

  // Built-in models summary (full catalog lives on the Models page)
  const builtinCard = settingCard('Built-in models',
    'Free models that run inside MindLoom itself (WebGPU) — no Ollama, no key, no account. Download and manage them on the Models page.');
  const builtinSummary = document.createElement('p');
  builtinSummary.className = 'sub';
  const dlNames = BUILTIN_MODELS.filter((m) => builtinStore.downloaded.includes(m.id)).map((m) => m.label);
  builtinSummary.textContent = dlNames.length
    ? 'Downloaded: ' + dlNames.join(', ') + '.' +
      (builtinStore.isDefault ? ' A built-in model is your default AI.' : '')
    : 'None downloaded yet. Qwen3 4B is the recommended built-in AI.';
  builtinCard.appendChild(builtinSummary);
  const builtinActions = document.createElement('div');
  builtinActions.className = 'onboard-actions';
  builtinActions.innerHTML = '<button class="primary-btn" data-open-builtin type="button">' + icon('cube', 16) + 'Open built-in models</button>' +
    (dlNames.length ? '<button class="ghost-btn" data-use-builtin type="button">Use MindLoom Built-in</button>' : '');
  builtinActions.querySelector('[data-open-builtin]').onclick = () => showView('models');
  const useBuiltinBtn = builtinActions.querySelector('[data-use-builtin]');
  if (useBuiltinBtn) useBuiltinBtn.onclick = () => { setActiveProvider('builtin'); renderSettings(); toast('Using MindLoom Built-in models.'); };
  builtinCard.appendChild(builtinActions);
  grid.appendChild(builtinCard);

  // Appearance
  const appearance = settingCard('Appearance', '');
  const themeField = document.createElement('div');
  themeField.className = 'field';
  themeField.innerHTML = '<label>Theme</label>';
  const themeChoices = document.createElement('div');
  themeChoices.className = 'theme-choices';
  for (const choice of THEME_CHOICES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'theme-choice theme-choice-' + choice.value + (settings.theme === choice.value ? ' selected' : '');
    b.dataset.themeChoice = choice.value;
    b.innerHTML = icon(choice.icon, 20) + '<span><b></b><small></small></span>';
    b.querySelector('b').textContent = choice.label;
    b.querySelector('small').textContent = choice.sub;
    b.onclick = () => { setTheme(choice.value); renderSettings(); };
    themeChoices.appendChild(b);
  }
  themeField.appendChild(themeChoices);
  appearance.appendChild(themeField);
  const accentField = document.createElement('div');
  accentField.className = 'field';
  accentField.innerHTML = '<label>Accent colour</label>';
  const accentRow = document.createElement('div');
  accentRow.className = 'accent-row';
  const accentColors = ACCENT_COLORS;
  for (const [name, color] of Object.entries(accentColors)) {
    const dot = document.createElement('button');
    dot.className = 'accent-dot' + (settings.accent === name ? ' selected' : '');
    dot.type = 'button';
    dot.title = name;
    dot.style.background = color;
    dot.onclick = () => { update({ accent: name }); renderSettings(); };
    accentRow.appendChild(dot);
  }
  accentField.appendChild(accentRow);
  appearance.appendChild(accentField);
  const fontField = document.createElement('div');
  fontField.className = 'field';
  fontField.innerHTML = '<label>Text size</label>';
  fontField.appendChild(segRow(
    [{ value: 'small', label: 'Small' }, { value: 'normal', label: 'Normal' }, { value: 'large', label: 'Large' }],
    settings.fontSize, (v) => update({ fontSize: v })));
  appearance.appendChild(fontField);
  appearance.appendChild(switchRow('Calm Motion', 'Turns off animations. Your system reduced-motion setting is always respected too.', settings.calmMotion, (v) => update({ calmMotion: v })));
  grid.appendChild(appearance);

  // Voice
  const voice = settingCard('Voice', 'Read-aloud uses voices already on your computer — free and offline.');
  voice.insertAdjacentHTML('beforeend',
    '<div class="field"><label for="set-voice">Read-aloud voice</label><select id="set-voice"><option value="">System default</option></select></div>' +
    '<div class="field"><label>Reading speed — <span class="range-val" id="rate-val"></span></label>' +
    '<input id="set-rate" type="range" min="0.5" max="2" step="0.1"></div>');
  const voiceSel = voice.querySelector('#set-voice');
  const fillVoices = () => {
    const voices = ('speechSynthesis' in window) ? speechSynthesis.getVoices() : [];
    voiceSel.innerHTML = '<option value="">System default</option>';
    for (const v of voices) {
      const opt = document.createElement('option');
      opt.value = v.name;
      opt.textContent = v.name + ' (' + v.lang + ')';
      voiceSel.appendChild(opt);
    }
    voiceSel.value = settings.ttsVoice || '';
  };
  fillVoices();
  if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = fillVoices;
  voiceSel.onchange = () => update({ ttsVoice: voiceSel.value });
  const rate = voice.querySelector('#set-rate');
  rate.value = settings.ttsRate;
  voice.querySelector('#rate-val').textContent = Number(settings.ttsRate).toFixed(1) + '×';
  rate.oninput = () => { voice.querySelector('#rate-val').textContent = Number(rate.value).toFixed(1) + '×'; };
  rate.onchange = () => update({ ttsRate: Number(rate.value) });
  grid.appendChild(voice);


  // Providers (optional; default stays the one free local AI)
  const providersCard = settingCard('Providers', 'Optional extras. The default AI (Ollama) is free local — no key, no account. Free-tier providers need your free key; Claude/OpenAI and similar use your own paid API key. Keys are saved only on this computer and sent only to that provider.');
  for (const prov of PROVIDERS) {
    const cfg = providerConfig(prov.id);
    const isActive = activeProvider().id === prov.id;
    const box = document.createElement('div');
    box.className = 'provider-box' + (isActive ? ' active' : '');
    box.innerHTML =
      '<div class="provider-head"><b></b><span class="badge' + (prov.type === 'free-local' ? ' ok' : '') + '"></span>' +
      (isActive ? '<span class="badge accent">In use</span>' : '') + '</div>' +
      '<p class="model-blurb"></p>' +
      (prov.builtin
        ? '<div class="onboard-actions"><button class="primary-btn" data-use type="button">Use MindLoom Built-in</button>' +
          '<button class="ghost-btn" data-builtin-models type="button">Download built-in models</button></div>'
        : prov.native
        ? '<div class="onboard-actions"><button class="primary-btn" data-use type="button">Use the free local AI</button></div>'
        : '<div class="field"><label>Base URL</label><input type="text" data-base spellcheck="false"></div>' +
          '<div class="field"><label>Model</label><input type="text" data-model spellcheck="false" list="models-' + prov.id + '"><datalist id="models-' + prov.id + '"></datalist>' +
          '<div class="hint">Type a model name, or fetch the list from the provider.</div></div>' +
          (prov.needsKey || prov.id === 'custom'
            ? '<div class="field"><label>API key' + (prov.id === 'custom' ? ' (optional)' : '') + '</label>' +
              '<div class="key-row"><input type="password" data-key autocomplete="off" placeholder="Paste your key — stored only on this computer">' +
              '<button class="ghost-btn" data-show type="button">Show</button></div></div>'
            : '') +
          '<div class="onboard-actions">' +
          '<button class="primary-btn" data-use type="button">Use ' + escapeHtml(prov.name) + '</button>' +
          '<button class="ghost-btn" data-test type="button">Test connection</button>' +
          '<button class="ghost-btn" data-fetch type="button">Fetch models</button>' +
          (prov.keyUrl ? '<button class="ghost-btn" data-keylink type="button">' + (prov.needsKey ? 'Get a key' : 'Get the app') + '</button>' : '') +
          '</div><div class="hint" data-result></div>');
    box.querySelector('.provider-head b').textContent = prov.name;
    box.querySelector('.provider-head .badge').textContent = TYPE_LABELS[prov.type];
    box.querySelector('.model-blurb').textContent = prov.blurb;
    const useBtn = box.querySelector('[data-use]');
    useBtn.onclick = () => { setActiveProvider(prov.id); renderSettings(); toast('Now using ' + prov.name + '.', 'success'); };
    const builtinModelsBtn = box.querySelector('[data-builtin-models]');
    if (builtinModelsBtn) builtinModelsBtn.onclick = () => showView('models');
    if (!prov.native && !prov.builtin) {
      const baseInput = box.querySelector('[data-base]');
      const modelInput = box.querySelector('[data-model]');
      const keyInput = box.querySelector('[data-key]');
      const resultEl = box.querySelector('[data-result]');
      baseInput.value = cfg.baseUrl;
      modelInput.value = cfg.model;
      if (keyInput) keyInput.value = cfg.apiKey;
      const persist = () => saveProviderConfig(prov.id, {
        baseUrl: baseInput.value.trim(),
        model: modelInput.value.trim(),
        apiKey: keyInput ? keyInput.value.trim() : ''
      });
      baseInput.onchange = () => { persist(); if (isActive) onSelectionChanged(true); };
      modelInput.onchange = () => { persist(); if (isActive) onSelectionChanged(true); };
      if (keyInput) keyInput.onchange = persist;
      const showBtn = box.querySelector('[data-show]');
      if (showBtn) showBtn.onclick = () => {
        const showing = keyInput.type === 'text';
        keyInput.type = showing ? 'password' : 'text';
        showBtn.textContent = showing ? 'Show' : 'Hide';
      };
      const keyLink = box.querySelector('[data-keylink]');
      if (keyLink) keyLink.onclick = () => api.openExternal(prov.keyUrl);
      const fillModels = (models) => {
        const list = box.querySelector('datalist');
        list.innerHTML = '';
        for (const m of models.slice(0, 300)) {
          const opt = document.createElement('option');
          opt.value = m;
          list.appendChild(opt);
        }
      };
      box.querySelector('[data-fetch]').onclick = async () => {
        persist();
        resultEl.textContent = 'Fetching models…';
        const c = providerConfig(prov.id);
        const res = await api.providerModels({ baseUrl: c.baseUrl, apiKey: c.apiKey, providerName: prov.name });
        if (res.ok) {
          fillModels(res.models);
          resultEl.textContent = res.models.length
            ? 'Found ' + res.models.length + ' model(s) — pick one in the Model field above.'
            : 'Connected, but the provider listed no models — type a model name manually.';
        } else {
          resultEl.textContent = res.error;
          toast(res.error, 'error');
        }
      };
      box.querySelector('[data-test]').onclick = async () => {
        persist();
        resultEl.textContent = 'Testing connection…';
        const c = providerConfig(prov.id);
        const res = await api.providerTest({ baseUrl: c.baseUrl, apiKey: c.apiKey, model: c.model, providerName: prov.name });
        if (res.ok) {
          fillModels(res.models || []);
          resultEl.textContent = res.message;
          toast(prov.name + ': ' + res.message, 'success');
        } else {
          resultEl.textContent = res.error;
          toast(res.error, 'error');
        }
      };
    }
    providersCard.appendChild(box);
  }
  grid.appendChild(providersCard);

  renderSkillsCard(grid);
  renderExtraSettings(grid, update);

  // Updates + about + danger
  const updates = settingCard('Software updates', 'MindLoom checks GitHub for a newer version and opens the download page — it never installs anything by itself.');
  updates.insertAdjacentHTML('beforeend',
    '<div class="update-line"><span class="muted">Current version <b id="upd-current"></b></span>' +
    '<button class="ghost-btn" id="upd-check" type="button">' + icon('refresh', 16) + 'Check for updates</button>' +
    '<span class="muted" id="upd-result"></span></div>');
  updates.querySelector('#upd-current').textContent = 'v' + appInfo.version;
  updates.querySelector('#upd-check').onclick = () => checkForUpdates(true);
  updates.appendChild(switchRow('Check for updates automatically', 'Quietly check once when the app opens.', settings.autoCheckUpdates, (v) => update({ autoCheckUpdates: v })));
  grid.appendChild(updates);

  const about = settingCard('About MindLoom', '');
  about.insertAdjacentHTML('beforeend',
    '<p class="sub" style="margin:0">Version <b id="about-version"></b> · MIT licensed · Made by Makerxm800.<br>' +
    'Free forever. No API key. No account. Your chats and settings stay on this computer' +
    (appInfo.portable ? ' (portable mode: in the MindLoom-data folder beside the app)' : '') +
    '. Internet is only used for model downloads, optional web search, optional image creation and update checks.</p>' +
    '<div class="onboard-actions"><button class="ghost-btn" id="about-github" type="button">' + icon('globe', 16) + 'GitHub page</button>' +
    '<button class="ghost-btn" id="about-ollama" type="button">' + icon('cube', 16) + 'Ollama website</button></div>');
  about.querySelector('#about-version').textContent = 'v' + appInfo.version;
  about.querySelector('#about-github').onclick = () => api.openExternal('https://github.com/Makerxm800/MindLoom');
  about.querySelector('#about-ollama').onclick = () => api.openExternal('https://ollama.com');
  grid.appendChild(about);

  const danger = settingCard('Reset', '');
  danger.insertAdjacentHTML('beforeend',
    '<div class="onboard-actions" style="margin-top:0">' +
    '<button class="ghost-btn danger" id="reset-settings" type="button">Reset settings</button>' +
    '<button class="ghost-btn danger" id="clear-chats" type="button">Delete all chats</button></div>');
  danger.querySelector('#reset-settings').onclick = () => {
    showModal({
      title: 'Reset all settings?', body: 'Assistant, appearance and behaviour settings go back to defaults. Your chats and downloaded models stay.',
      confirmText: 'Reset settings', danger: true,
      onConfirm: () => {
        settings = validateSettings({ onboarded: settings.onboarded, defaultModel: settings.defaultModel });
        thinkOn = settings.thinkDefault;
        webOn = settings.webSearchDefault;
        saveSettings(); applyAppearance(); renderToggles(); renderModelPicker(); renderSettings();
        toast('Settings reset.', 'success');
      }
    });
  };
  danger.querySelector('#clear-chats').onclick = () => {
    showModal({
      title: 'Delete all chats?', body: 'Every chat on this computer will be deleted. This cannot be undone.',
      confirmText: 'Delete all chats', danger: true,
      onConfirm: () => {
        chats = [];
        composerState.clear();
        switchActiveChat(null);
        tabStore = validateTabStore(null);
        saveTabStore();
        saveChats(); renderChatList(); renderMessages(); renderActiveSkills();
        toast('All chats deleted.', 'success');
      }
    });
  };
  grid.appendChild(danger);
  distributeSettings(body, grid);
  // If a connector detail modal is open, refresh it with the new state.
  if (openConnectorEntryId && document.querySelector('[data-connector-detail]')) {
    openConnectorDetail(openConnectorEntryId, update);
  }
}

// ---------- settings centre shell ----------
function distributeSettings(body, grid) {
  const cards = [...grid.querySelectorAll(':scope > .setting-card')];
  body.innerHTML = '';
  const layout = document.createElement('div');
  layout.className = 'settings-centre';
  const nav = document.createElement('div');
  nav.className = 'settings-nav';
  nav.innerHTML = '<div class="search-box settings-search"><span>' + icon('search', 17) + '</span>' +
    '<input type="text" placeholder="Search settings" autocomplete="off"></div><div class="settings-nav-list"></div>';
  const content = document.createElement('div');
  content.className = 'settings-content';
  layout.appendChild(nav);
  layout.appendChild(content);
  body.appendChild(layout);
  const navList = nav.querySelector('.settings-nav-list');
  const panes = {};
  for (const section of SETTINGS_SECTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'settings-nav-btn';
    btn.dataset.section = section.id;
    btn.innerHTML = icon(section.icon, 18) + '<span></span>';
    btn.querySelector('span').textContent = section.label;
    btn.onclick = () => switchSettingsSection(section.id);
    navList.appendChild(btn);
    const pane = document.createElement('div');
    pane.className = 'settings-pane';
    pane.dataset.section = section.id;
    pane.innerHTML = '<div class="settings-pane-head"><h2></h2><p></p></div><div class="settings-grid"></div>';
    pane.querySelector('h2').textContent = section.label;
    pane.querySelector('p').textContent = section.blurb;
    content.appendChild(pane);
    panes[section.id] = pane;
  }
  for (const card of cards) {
    const title = (card.querySelector('h3') || {}).textContent || '';
    const sectionId = sectionForCard(title);
    panes[sectionId].querySelector('.settings-grid').appendChild(card);
  }
  // Search results pane
  const resultsPane = document.createElement('div');
  resultsPane.className = 'settings-pane settings-results';
  resultsPane.dataset.section = '__search';
  resultsPane.innerHTML = '<div class="settings-pane-head"><h2>Search results</h2><p></p></div><div data-results></div>';
  content.appendChild(resultsPane);
  const searchInput = nav.querySelector('.settings-search input');
  searchInput.value = settingsQuery;
  searchInput.oninput = () => {
    settingsQuery = searchInput.value;
    renderSettingsSearch(content, panes, resultsPane);
  };
  if (settingsQuery.trim()) renderSettingsSearch(content, panes, resultsPane);
  else switchSettingsSection(settingsSection, true);
}
function switchSettingsSection(id, keepQuery) {
  settingsSection = sectionById(id).id;
  if (!keepQuery && settingsQuery) {
    settingsQuery = '';
    const input = document.querySelector('.settings-search input');
    if (input) input.value = '';
  }
  document.querySelectorAll('.settings-nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.section === settingsSection && !settingsQuery.trim());
  });
  document.querySelectorAll('.settings-pane').forEach((pane) => {
    const show = settingsQuery.trim()
      ? pane.dataset.section === '__search'
      : pane.dataset.section === settingsSection;
    pane.hidden = !show;
    if (show) { pane.classList.remove('pane-enter'); void pane.offsetWidth; pane.classList.add('pane-enter'); }
  });
  const content = document.querySelector('.settings-content');
  if (content) content.scrollTop = 0;
}
function settingsSearchIndex() {
  const index = [];
  document.querySelectorAll('.settings-pane[data-section]').forEach((pane) => {
    const sectionId = pane.dataset.section;
    if (sectionId === '__search') return;
    const section = sectionById(sectionId);
    pane.querySelectorAll('.setting-card').forEach((card) => {
      const cardTitle = ((card.querySelector('h3') || {}).textContent || '').trim();
      if (cardTitle) index.push({ title: cardTitle, section: sectionId, sectionLabel: section.label, keywords: section.label });
      const seen = new Set();
      card.querySelectorAll('.field-row .fr-text b, .field > label, .provider-head b, .skill-card b, .connector-card-name').forEach((el) => {
        const title = el.textContent.trim();
        if (!title || seen.has(title)) return;
        seen.add(title);
        index.push({ title, section: sectionId, sectionLabel: section.label, keywords: cardTitle + ' ' + section.label });
      });
    });
  });
  return index;
}
function renderSettingsSearch(content, panes, resultsPane) {
  const q = settingsQuery.trim();
  if (!q) { switchSettingsSection(settingsSection, true); return; }
  document.querySelectorAll('.settings-nav-btn').forEach((b) => b.classList.remove('active'));
  document.querySelectorAll('.settings-pane').forEach((pane) => { pane.hidden = pane !== resultsPane; });
  resultsPane.querySelector('.settings-pane-head p').textContent = 'Settings matching "' + q + '"';
  const box = resultsPane.querySelector('[data-results]');
  box.innerHTML = '';
  const results = searchSettings(settingsSearchIndex(), q);
  if (!results.length) {
    box.innerHTML = '<div class="card"><p class="model-blurb" style="margin:0">No settings match "' + escapeHtml(q) + '". Try a shorter word, like "theme", "memory" or "google".</p></div>';
    return;
  }
  for (const entry of results) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'settings-result';
    row.innerHTML = '<span class="settings-result-title"></span><span class="badge"></span>';
    row.querySelector('.settings-result-title').textContent = entry.title;
    row.querySelector('.badge').textContent = entry.sectionLabel;
    row.onclick = () => {
      settingsQuery = '';
      const input = document.querySelector('.settings-search input');
      if (input) input.value = '';
      switchSettingsSection(entry.section);
      // Highlight the matching row/card.
      const pane = document.querySelector('.settings-pane[data-section="' + entry.section + '"]');
      if (!pane) return;
      const candidates = [...pane.querySelectorAll('.field-row, .field, .setting-card, .provider-box, .skill-card, .connector-card')];
      const hit = candidates.find((el) => el.textContent.includes(entry.title));
      if (hit) {
        hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
        hit.classList.add('settings-highlight');
        setTimeout(() => hit.classList.remove('settings-highlight'), 2200);
      }
    };
    box.appendChild(row);
  }
}
async function checkForUpdates(manual) {
  const resultEl = $('#upd-result');
  if (manual && resultEl) resultEl.textContent = 'Checking…';
  const res = await api.checkUpdate().catch((e) => ({ ok: false, error: String(e) }));
  if (!res.ok) {
    if (manual) { if (resultEl) resultEl.textContent = ''; toast(res.error || 'Update check failed.', 'error'); }
    return;
  }
  if (res.state === 'update') {
    if (resultEl) resultEl.textContent = 'v' + res.latest + ' is available.';
    showModal({
      title: 'Update available: v' + res.latest,
      body: 'You have v' + res.current + '. Open the download page to get the new version free.',
      confirmText: 'Open download page',
      onConfirm: () => api.openExternal(res.url)
    });
  } else if (manual) {
    const msg = res.state === 'no-release' ? 'No public release yet — you have the newest build (v' + res.current + ').' : 'You are up to date (v' + res.current + ').';
    if (resultEl) resultEl.textContent = msg;
    toast(msg, 'success');
  }
}

// ---------- composer wiring ----------
function autoGrow() {
  const input = $('#composer-input');
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 180) + 'px';
}
function renderToggles() {
  const gates = currentGates();
  const sel = currentSelection();
  const think = $('#think-toggle');
  think.classList.toggle('on', thinkOn && gates.thinking.enabled);
  think.classList.toggle('unsupported', !gates.thinking.enabled);
  think.setAttribute('aria-disabled', String(!gates.thinking.enabled));
  think.setAttribute('aria-pressed', String(thinkOn && gates.thinking.enabled));
  think.title = gates.thinking.enabled
    ? 'Deep thinking: ' + sel.label + ' reasons step by step before answering' + (gates.thinking.unknown ? ' (support unknown — will try)' : '')
    : gates.thinking.reason;
  think.innerHTML = icon('brain', 16) + '<span>Deep thinking</span>';
  const web = $('#web-toggle');
  web.classList.toggle('on', webOn);
  web.setAttribute('aria-pressed', String(webOn));
  web.title = gates.webSearch.reason;
  web.innerHTML = icon('globe', 16) + '<span>Web search</span>';
  const img = $('#image-toggle');
  img.classList.toggle('on', imageMode);
  img.setAttribute('aria-pressed', String(imageMode));
  img.title = gates.createImage.reason;
  img.innerHTML = icon('image', 16) + '<span>Create image</span>';
  const shot = $('#screenshot-btn');
  shot.style.display = settings.agentScreenshots ? '' : 'none';
  shot.classList.toggle('unsupported', !gates.vision.enabled);
  shot.setAttribute('aria-disabled', String(!gates.vision.enabled));
  shot.title = gates.vision.enabled
    ? 'Screenshot your screen and attach it for the AI to see'
    : gates.vision.reason;
  const attach = $('#attach-btn');
  attach.title = gates.vision.enabled
    ? 'Attach an image or a text file'
    : 'Attach a text file (' + sel.label + ' cannot see images — switch model for images)';
  const effortBtn = $('#effort-btn');
  if (effortBtn) {
    const support = effortSupport(sel.caps, sel.provider.id, sel.model, sel.label);
    const lvl = currentEffort();
    effortBtn.classList.toggle('unsupported', !support.enabled);
    effortBtn.classList.toggle('on', support.enabled && lvl !== 'fast');
    effortBtn.setAttribute('aria-disabled', String(!support.enabled));
    effortBtn.dataset.effort = lvl;
    effortBtn.title = support.enabled
      ? 'Effort: ' + EFFORT_LABELS[lvl] + ' — tap to change (Fast = quick answers, Deep = thinks hardest)'
      : support.reason;
    effortBtn.innerHTML = icon('gauge', 16) + '<span>Effort: ' + EFFORT_LABELS[lvl] + '</span>';
  }
  $('#prompts-btn').style.display = settings.savedPromptsEnabled ? '' : 'none';
  $('#composer-input').placeholder = imageMode
    ? 'Describe the image to create… (free online service, internet needed)'
    : 'Message your free AI…  (Enter to send, Shift+Enter for a new line)';
  renderModeSwitch();
}
function wireUi() {
  $('#new-chat-btn').innerHTML = icon('plus', 18) + '<span>New chat</span>';
  $('#new-chat-btn').onclick = newChat;
  $('#search-icon').innerHTML = icon('search', 18);
  $('#chat-search').oninput = renderChatList;
  $('#nav-models').innerHTML = icon('cube', 19) + '<span>Models</span>';
  $('#nav-models').onclick = () => showView('models');
  $('#nav-settings').innerHTML = icon('gear', 18);
  $('#nav-settings').onclick = () => (settingsOpen ? closeSettings() : openSettings());
  $('#settings-close').innerHTML = icon('close', 17);
  $('#settings-close').onclick = closeSettings;
  $('#settings-popup').addEventListener('mousedown', (e) => {
    if (e.target === e.currentTarget) closeSettings();
  });
  document.querySelectorAll('[data-back]').forEach((b) => {
    b.innerHTML = icon('back', 17) + '<span>Back to chat</span>';
    b.onclick = () => showView('chat');
  });
  $('#export-chat-btn').innerHTML = icon('download', 16) + '<span>Export</span>';
  $('#export-chat-btn').onclick = () => exportChat(activeChat());
  $('#provider-picker').onchange = (e) => {
    setActiveProvider(e.target.value);
    const prov = activeProvider();
    toast(prov.id === 'ollama'
      ? 'Using your free local AI (Ollama) — no key needed.'
      : prov.id === 'builtin'
        ? 'Using MindLoom Built-in models — inside the app, no Ollama needed.'
        : 'Using ' + prov.name + (prov.type === 'free-local' ? ' (free, local).' : prov.type === 'free-tier' ? ' (free tier, your key).' : ' (your API key).'));
  };
  $('#model-picker').onchange = (e) => {
    if (activeProvider().id === 'builtin') {
      if (e.target.value) {
        builtinStore.currentModel = e.target.value; saveBuiltinStore();
        onSelectionChanged(true);
      }
      return;
    }
    if (activeProvider().id !== 'ollama') return;
    currentModel = e.target.value;
    localStorage.setItem(LS_MODEL, currentModel);
    onSelectionChanged(true);
    refreshCaps(currentModel);
  };
  $('#mode-chat').onclick = () => setAgentMode(false, true);
  $('#mode-agent').onclick = () => setAgentMode(true, true);
  $('#browser-open-btn').innerHTML = icon('globe', 16) + '<span>Browser</span>';
  $('#browser-open-btn').onclick = () => { if (browserPanelOpen) closeBrowserPanel(); else openBrowserPanel(); };
  $('#screenshot-btn').innerHTML = icon('camera', 19);
  $('#screenshot-btn').onclick = screenshotToComposer;
  $('#prompts-btn').innerHTML = icon('book', 19);
  $('#prompts-btn').onclick = openPromptLibrary;
  $('#skills-btn').innerHTML = icon('spark', 19);
  $('#skills-btn').onclick = openSkillPicker;
  wireBrowserPanel();
  $('#attach-btn').innerHTML = icon('attach', 19);
  $('#attach-btn').onclick = () => $('#file-input').click();
  $('#file-input').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
  $('#send-btn').innerHTML = icon('send', 20);
  $('#send-btn').onclick = sendMessage;
  $('#stop-btn').innerHTML = icon('stop', 18);
  $('#stop-btn').onclick = () => {
    agentStop = true;
    if (pendingConfirm) pendingConfirm(false);
    if (currentExecId) api.agentCancel(currentExecId).catch(() => {});
    if (streaming && streaming.builtinCancel) streaming.builtinCancel.cancelled = true;
    window.BuiltinEngine.interrupt();
    if (streaming && !streaming.id.startsWith('image-')) api.chatStop(streaming.id);
  };
  $('#think-toggle').onclick = () => {
    const gate = currentGates().thinking;
    if (!gate.enabled) { toast(gate.reason, 'error'); return; }
    thinkOn = !thinkOn;
    if (!thinkOn && currentEffort() !== 'fast') setEffort('fast');
    else if (thinkOn && currentEffort() === 'fast') setEffort('balanced');
    else renderToggles();
  };
  $('#effort-btn').onclick = () => {
    const sel = currentSelection();
    const support = effortSupport(sel.caps, sel.provider.id, sel.model, sel.label);
    if (!support.enabled) { toast(support.reason, 'error'); return; }
    const next = EFFORT_LEVELS[(EFFORT_LEVELS.indexOf(currentEffort()) + 1) % EFFORT_LEVELS.length];
    setEffort(next);
    toast('Effort: ' + EFFORT_LABELS[next] + (next === 'fast' ? ' — quick answers, thinking off.' : next === 'deep' ? ' — thinks hardest, longer answers.' : ' — balanced speed and depth.'));
  };
  $('#theme-btn').onclick = openThemePicker;
  $('#web-toggle').onclick = () => { webOn = !webOn; renderToggles(); };
  $('#image-toggle').onclick = () => { imageMode = !imageMode; renderToggles(); $('#composer-input').focus(); };
  const input = $('#composer-input');
  input.addEventListener('input', () => { autoGrow(); saveComposerState(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });
  input.addEventListener('paste', (e) => {
    const files = e.clipboardData && e.clipboardData.files;
    if (files && files.length) { e.preventDefault(); addFiles(files); }
  });
  const composer = $('#composer');
  composer.addEventListener('dragover', (e) => { e.preventDefault(); composer.classList.add('drag'); });
  composer.addEventListener('dragleave', () => composer.classList.remove('drag'));
  composer.addEventListener('drop', (e) => {
    e.preventDefault();
    composer.classList.remove('drag');
    if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  });
  // mic dictation only when the runtime really supports it
  const micBtn = $('#mic-btn');
  micBtn.innerHTML = icon('mic', 19);
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    micBtn.disabled = true;
    micBtn.style.opacity = '.45';
    micBtn.title = 'Voice dictation is not available in this runtime — read-aloud still works on answers.';
  } else {
    micBtn.onclick = () => {
      if (recognition) { recognition.stop(); return; }
      recognition = new SpeechRecognition();
      recognition.lang = navigator.language || 'en-US';
      recognition.interimResults = true;
      let finalText = '';
      recognition.onresult = (e) => {
        let interim = '';
        for (const result of e.results) {
          if (result.isFinal) finalText += result[0].transcript;
          else interim += result[0].transcript;
        }
        input.value = (finalText + interim).trim();
        autoGrow();
      };
      recognition.onerror = (e) => toast('Dictation error: ' + e.error, 'error');
      recognition.onend = () => { recognition = null; micBtn.classList.remove('recording'); };
      micBtn.classList.add('recording');
      try { recognition.start(); } catch (err) { toast('Could not start dictation: ' + err.message, 'error'); recognition = null; micBtn.classList.remove('recording'); }
    };
  }
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-external]');
    if (link) {
      e.preventDefault();
      if (link.closest('.sources')) {
        openBrowserPanel().then(() => api.browserNavigate(link.href, settings.searchEngine));
      } else {
        api.openExternal(link.href);
      }
    }
    const copyBtn = e.target.closest('[data-copy-code]');
    if (copyBtn) {
      const code = copyBtn.closest('.codeblock').querySelector('code').textContent;
      copyText(code);
    }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); newChat(); }
    if (e.key === 'Escape') {
      if ($('#modal-root').firstChild) closeModal();
      else closeSettings();
      hideContextMenu();
    }
  });
  $('#custom-model-btn').onclick = () => {
    const name = $('#custom-model-input').value.trim();
    if (!name) { toast('Type a model name first, for example llama3.2:3b'); return; }
    if (!/^[\w.\-/]+(:[\w.\-]+)?$/.test(name)) { toast('That does not look like an Ollama model name.', 'error'); return; }
    $('#custom-model-input').value = '';
    startPull(name);
  };
  $('#custom-model-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#custom-model-btn').click(); });
}


// ---------- memory / projects / prompts / connectors state ----------
const LS_MEMORIES = 'waf.memories.v1';
const LS_PROJECTS = 'waf.projects.v1';
const LS_PROMPTS = 'waf.prompts.v1';
const LS_CONNECTORS = 'waf.connectors.v1';
const LS_MCP = 'waf.mcp-servers.v1';
function loadStored(key, validate, fallback) {
  try { return validate(JSON.parse(localStorage.getItem(key) || 'null')); }
  catch { return fallback; }
}
function saveStored(key, value, what) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { toast('Could not save ' + what + ' (storage full?).', 'error'); }
}
let memories = loadStored(LS_MEMORIES, validateMemories, []);
let projects = loadStored(LS_PROJECTS, validateProjects, []);
let savedPrompts = loadStored(LS_PROMPTS, validatePrompts, []);
let connectorStore = loadStored(LS_CONNECTORS, validateConnectorStore, {});
let mcpServers = loadStored(LS_MCP, validateMcpServers, []);
let mcpToolsCache = {}; // serverId -> [{name, description, inputSchema}]
let mcpToolMap = {}; // namespaced name -> {server, toolName}
let activeProjectId = null; // null = all chats
let agentMode = settings.agentEnabled === true && settings.agentModeAvailable !== false;
let screenshotSessionOk = false;
let agentStop = false;
let currentExecId = null;
let pendingConfirm = null; // resolve fn while a confirm modal is open
let artifactPanel = null; // {chatId, artifactId, version, tab, wide}
let browserPanelOpen = false;
let browserStateCache = { tabs: [], activeId: null, visible: false };
chats.forEach((c) => { c.artifacts = validateArtifacts(c.artifacts); });
function saveMemories() { memories = validateMemories(memories); saveStored(LS_MEMORIES, memories, 'memories'); }
function saveProjects() { projects = validateProjects(projects); saveStored(LS_PROJECTS, projects, 'projects'); }
function savePrompts() { savedPrompts = validatePrompts(savedPrompts); saveStored(LS_PROMPTS, savedPrompts, 'saved prompts'); }
function saveConnectorStore() { connectorStore = validateConnectorStore(connectorStore); saveStored(LS_CONNECTORS, connectorStore, 'connectors'); }
function saveMcpServers() { mcpServers = validateMcpServers(mcpServers); saveStored(LS_MCP, mcpServers, 'MCP servers'); }
function projectById(id) { return projects.find((p) => p.id === id) || null; }
function chatProject(chat) { return chat && chat.projectId ? projectById(chat.projectId) : null; }
function effectiveProjectFolder(chat) {
  const proj = chatProject(chat);
  if (proj && proj.linkedFolder) return proj.linkedFolder;
  return settings.agentProjectFolder || '';
}
function updateSettings(patch) {
  settings = validateSettings({ ...settings, ...patch });
  saveSettings();
}

// ---------- projects sidebar ----------
const PROJECT_COLOR_HEX = { violet: '#7c5cff', blue: '#3b82f6', teal: '#14b8a6', green: '#22c55e', amber: '#f59e0b', rose: '#f43f5e' };
function renderProjects() {
  const box = $('#projects-box');
  if (!box) return;
  box.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'projects-head';
  head.innerHTML = '<span>Projects</span>';
  const add = document.createElement('button');
  add.className = 'icon-btn'; add.type = 'button'; add.title = 'New project';
  add.innerHTML = icon('plus', 16);
  add.onclick = () => editProject(null);
  head.appendChild(add);
  box.appendChild(head);
  const mkRow = (label, id, colorHex, iconName, proj) => {
    const row = document.createElement('div');
    row.className = 'project-item' + (activeProjectId === id ? ' active' : '');
    row.innerHTML = '<span class="project-dot" style="background:' + colorHex + '">' + icon(iconName, 13) + '</span>' +
      '<span class="project-name"></span>' +
      (proj ? '<span class="chat-actions"><button class="icon-btn" data-pact="new" title="New chat in project">' + icon('plus', 15) + '</button>' +
        '<button class="icon-btn" data-pact="edit" title="Project settings">' + icon('edit', 15) + '</button></span>' : '');
    row.querySelector('.project-name').textContent = label;
    row.onclick = () => { activeProjectId = id; renderProjects(); renderChatList(); };
    if (proj) {
      row.querySelector('[data-pact="new"]').onclick = (e) => { e.stopPropagation(); newChatInProject(proj.id); };
      row.querySelector('[data-pact="edit"]').onclick = (e) => { e.stopPropagation(); editProject(proj); };
      row.oncontextmenu = (e) => {
        e.preventDefault();
        showContextMenu(e.clientX, e.clientY, [
          { label: 'New chat in project', icon: 'plus', action: () => newChatInProject(proj.id) },
          { label: 'Project settings', icon: 'edit', action: () => editProject(proj) },
          { label: 'Delete project', icon: 'trash', danger: true, action: () => deleteProject(proj) }
        ]);
      };
    }
    box.appendChild(row);
  };
  mkRow('All chats', null, 'var(--panel2)', 'layers', null);
  for (const proj of projects) mkRow(proj.name, proj.id, PROJECT_COLOR_HEX[proj.color] || '#7c5cff', proj.icon, proj);
}
function newChatInProject(projectId) {
  const chat = { id: uid(), projectId, artifacts: [], title: 'New chat', pinned: false, skillIds: [], createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
  chats.unshift(chat);
  switchActiveChat(chat.id);
  activeProjectId = projectId;
  tabStore = openTabOp(tabStore, chat.id, uid);
  saveTabStore();
  saveChats(); renderProjects(); renderChatList(); renderMessages(); renderActiveSkills(); showView('chat');
}
function deleteProject(proj) {
  showModal({
    title: 'Delete project "' + proj.name + '"?',
    body: 'The project, its instructions and knowledge files will be removed. Its chats are kept and move to ungrouped — no chat is deleted.',
    confirmText: 'Delete project', danger: true,
    onConfirm: () => {
      for (const c of chats) if (c.projectId === proj.id) c.projectId = '';
      projects = projects.filter((p) => p.id !== proj.id);
      if (activeProjectId === proj.id) activeProjectId = null;
      saveProjects(); saveChats(); renderProjects(); renderChatList();
      toast('Project deleted. Its chats were kept.', 'success');
    }
  });
}
function editProject(existing) {
  const draft = existing
    ? JSON.parse(JSON.stringify(existing))
    : { id: uid(), name: '', color: 'violet', icon: 'cube', instructions: '', knowledge: [], linkedFolder: '', createdAt: Date.now(), updatedAt: Date.now() };
  const root = $('#modal-root');
  root.innerHTML = '';
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML =
    '<div class="modal wide" role="dialog" aria-modal="true"><h3>' + (existing ? 'Project settings' : 'New project') + '</h3>' +
    '<div class="field"><label>Project name</label><input type="text" data-name maxlength="80" placeholder="e.g. My game, Work, Recipes"></div>' +
    '<div class="field"><label>Colour</label><div class="accent-row" data-colors></div></div>' +
    '<div class="field"><label>Icon</label><div class="accent-row" data-icons></div></div>' +
    '<div class="field"><label>Custom instructions</label><textarea data-instructions rows="3" placeholder="How the AI should behave in this project…"></textarea>' +
    '<div class="hint">Added on top of your assistant settings and memory for chats in this project.</div></div>' +
    '<div class="field"><label>Knowledge files</label><div data-knowledge></div>' +
    '<div class="onboard-actions"><button class="ghost-btn" data-add-knowledge type="button">Add text/code file</button></div>' +
    '<div class="hint">Stored on this computer and shared with the AI in this project (capped, with an honest note if truncated).</div></div>' +
    '<div class="field"><label>Linked folder (Agent mode)</label><div class="inline-form">' +
    '<input type="text" data-folder readonly placeholder="No folder linked">' +
    '<button class="ghost-btn" data-pick-folder type="button">Pick folder</button>' +
    '<button class="ghost-btn" data-clear-folder type="button">Clear</button></div>' +
    '<div class="hint">Agent mode uses this as the project folder for chats in this project.</div></div>' +
    '<input type="file" data-knowledge-input multiple hidden accept=".txt,.md,.markdown,.json,.csv,.log,.js,.ts,.py,.html,.css,.xml,.yml,.yaml,.ini,.toml,.sh,.c,.cpp,.h,.java,.rs,.go,.rb,.php,.lua">' +
    '<div class="modal-actions">' +
    (existing ? '<button class="ghost-btn danger" data-delete type="button">Delete project</button>' : '') +
    '<span class="spacer"></span><button class="ghost-btn" data-cancel type="button">Cancel</button>' +
    '<button class="primary-btn" data-ok type="button">' + (existing ? 'Save project' : 'Create project') + '</button></div></div>';
  const q = (s) => backdrop.querySelector(s);
  q('[data-name]').value = draft.name;
  q('[data-instructions]').value = draft.instructions;
  q('[data-folder]').value = draft.linkedFolder;
  const renderPickers = () => {
    const colors = q('[data-colors]'); colors.innerHTML = '';
    for (const c of PROJECT_COLORS) {
      const b = document.createElement('button');
      b.type = 'button'; b.title = c;
      b.className = 'accent-dot' + (draft.color === c ? ' selected' : '');
      b.style.background = PROJECT_COLOR_HEX[c];
      b.onclick = () => { draft.color = c; renderPickers(); };
      colors.appendChild(b);
    }
    const icons = q('[data-icons]'); icons.innerHTML = '';
    for (const ic of PROJECT_ICONS) {
      const b = document.createElement('button');
      b.type = 'button'; b.title = ic;
      b.className = 'icon-pick' + (draft.icon === ic ? ' selected' : '');
      b.innerHTML = icon(ic, 18);
      b.onclick = () => { draft.icon = ic; renderPickers(); };
      icons.appendChild(b);
    }
  };
  renderPickers();
  const renderKnowledge = () => {
    const box = q('[data-knowledge]');
    box.innerHTML = draft.knowledge.length ? '' : '<div class="hint">No knowledge files yet.</div>';
    draft.knowledge.forEach((k, i) => {
      const row = document.createElement('div');
      row.className = 'list-row';
      row.innerHTML = icon('file', 16) + '<span class="list-row-text"></span>' +
        '<span class="muted">' + Math.max(1, Math.round(k.text.length / 1024)) + ' KB</span>' +
        '<button class="icon-btn" type="button" title="Remove">' + icon('trash', 15) + '</button>';
      row.querySelector('.list-row-text').textContent = k.name;
      row.querySelector('button').onclick = () => { draft.knowledge.splice(i, 1); renderKnowledge(); };
      box.appendChild(row);
    });
  };
  renderKnowledge();
  q('[data-add-knowledge]').onclick = () => q('[data-knowledge-input]').click();
  q('[data-knowledge-input]').onchange = async (e) => {
    for (const file of Array.from(e.target.files || [])) {
      if (file.size > 512 * 1024) { toast(file.name + ' is too big (max 512 KB).', 'error'); continue; }
      draft.knowledge.push({ name: file.name, text: (await file.text()).slice(0, 120000) });
    }
    e.target.value = '';
    renderKnowledge();
  };
  q('[data-pick-folder]').onclick = async () => {
    const res = await api.agentPickFolder().catch(() => null);
    if (res && res.ok && res.path) { draft.linkedFolder = res.path; q('[data-folder]').value = res.path; }
  };
  q('[data-clear-folder]').onclick = () => { draft.linkedFolder = ''; q('[data-folder]').value = ''; };
  q('[data-cancel]').onclick = closeModal;
  const delBtn = q('[data-delete]');
  if (delBtn) delBtn.onclick = () => { closeModal(); deleteProject(existing); };
  q('[data-ok]').onclick = () => {
    draft.name = q('[data-name]').value.trim() || 'Untitled project';
    draft.instructions = q('[data-instructions]').value;
    draft.updatedAt = Date.now();
    if (existing) {
      const idx = projects.findIndex((p) => p.id === existing.id);
      if (idx >= 0) projects[idx] = draft;
    } else {
      projects.push(draft);
      activeProjectId = draft.id;
    }
    saveProjects();
    closeModal();
    renderProjects(); renderChatList(); renderAgentBar();
    toast(existing ? 'Project saved.' : 'Project created.', 'success');
  };
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) closeModal(); });
  root.appendChild(backdrop);
  setTimeout(() => q('[data-name]').focus(), 30);
}


// ---------- skills ----------
function chatSkillIds(chat) { return chat && Array.isArray(chat.skillIds) ? chat.skillIds : []; }
function renderActiveSkills() {
  const box = $('#active-skills');
  if (!box) return;
  box.innerHTML = '';
  const chat = activeChat();
  const ids = chatSkillIds(chat);
  if (!ids.length) { box.hidden = true; return; }
  box.hidden = false;
  const label = document.createElement('span');
  label.className = 'active-skills-label';
  label.textContent = 'Skills:';
  box.appendChild(label);
  for (const id of ids) {
    const skill = skillById(skillsStore, id);
    if (!skill) continue;
    const chip = document.createElement('span');
    chip.className = 'skill-chip' + (skill.enabled ? '' : ' disabled');
    chip.innerHTML = icon(skill.icon || 'spark', 13) + '<span></span>' +
      '<button type="button" title="Turn off for this chat">' + icon('close', 11) + '</button>';
    chip.querySelector('span').textContent = skill.name + (skill.enabled ? '' : ' (disabled in Settings)');
    chip.querySelector('button').onclick = () => toggleChatSkill(id, false);
    box.appendChild(chip);
  }
}
function toggleChatSkill(skillId, force) {
  const chat = ensureChat();
  if (!Array.isArray(chat.skillIds)) chat.skillIds = [];
  const has = chat.skillIds.includes(skillId);
  const turnOn = force === undefined ? !has : !!force;
  if (turnOn && !has) chat.skillIds.push(skillId);
  if (!turnOn) chat.skillIds = chat.skillIds.filter((id) => id !== skillId);
  saveChats();
  renderActiveSkills();
  const skill = skillById(skillsStore, skillId);
  toast((skill ? skill.name : 'Skill') + (turnOn ? ' on for this chat.' : ' off for this chat.'));
  return turnOn;
}
function handleSkillCommand(cmd) {
  if (cmd.action === 'list') { openSkillPicker(); return; }
  if (cmd.action === 'off') {
    const chat = ensureChat();
    chat.skillIds = [];
    saveChats(); renderActiveSkills();
    toast('All skills off for this chat.');
    return;
  }
  const skill = findSkillByQuery(skillsStore, cmd.query);
  if (!skill) {
    toast('No enabled skill matches "' + cmd.query + '". Type /skills to see the list.', 'error');
    return;
  }
  toggleChatSkill(skill.id);
}
function openSkillPicker() {
  const chat = ensureChat();
  const root = $('#modal-root');
  root.innerHTML = '';
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = '<div class="modal wide" role="dialog" aria-modal="true"><h3>Skills for this chat</h3>' +
    '<p>Skills add instructions for this chat only — like Code Helper or Roblox Luau. ' +
    'Tip: type <code>/skill code</code> in the message box, or <code>/skill off</code>.</p>' +
    '<div data-list></div>' +
    '<div class="modal-actions"><button class="ghost-btn" data-manage type="button">Manage skills in Settings</button>' +
    '<span class="spacer"></span><button class="primary-btn" data-cancel type="button">Done</button></div></div>';
  const list = backdrop.querySelector('[data-list]');
  const renderList = () => {
    list.innerHTML = '';
    for (const skill of allSkills(skillsStore)) {
      const active = chatSkillIds(chat).includes(skill.id);
      const row = document.createElement('div');
      row.className = 'list-row skill-row' + (active ? ' active' : '');
      row.innerHTML = '<span class="skill-icon">' + icon(skill.icon || 'spark', 18) + '</span>' +
        '<span class="list-row-text"><b></b><br><span class="muted"></span></span>' +
        (skill.builtin ? '<span class="badge">Built-in</span>' : '<span class="badge">Custom</span>');
      row.querySelector('b').textContent = skill.name;
      row.querySelector('.muted').textContent = skill.enabled ? skill.description : skill.description + ' (disabled in Settings)';
      const sw = connectorSwitch(active, (v) => {
        if (!skill.enabled && v) { toast(skill.name + ' is disabled — enable it in Settings > Skills first.'); renderList(); return; }
        toggleChatSkill(skill.id, v);
        renderList();
      }, 'Use ' + skill.name + ' in this chat');
      row.appendChild(sw);
      list.appendChild(row);
    }
  };
  renderList();
  backdrop.querySelector('[data-cancel]').onclick = closeModal;
  backdrop.querySelector('[data-manage]').onclick = () => {
    closeModal();
    settingsSection = 'skills';
    showView('settings');
  };
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) closeModal(); });
  root.appendChild(backdrop);
}
function editCustomSkill(existing) {
  const root = $('#modal-root');
  root.innerHTML = '';
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = '<div class="modal wide" role="dialog" aria-modal="true"><h3>' +
    (existing ? 'Edit skill' : 'Create skill') + '</h3>' +
    '<p>A skill is a name plus instructions the AI follows when the skill is on in a chat.</p>' +
    '<div class="field"><label>Skill name</label><input type="text" data-name maxlength="80" placeholder="e.g. Homework Helper"></div>' +
    '<div class="field"><label>Short description</label><input type="text" data-desc maxlength="300" placeholder="One line: what this skill is for"></div>' +
    '<div class="field"><label>Instructions</label><textarea data-instructions rows="7" placeholder="How the AI should behave when this skill is on…"></textarea></div>' +
    '<div class="modal-actions">' +
    (existing ? '<button class="ghost-btn danger" data-delete type="button">Delete skill</button>' : '') +
    '<span class="spacer"></span><button class="ghost-btn" data-cancel type="button">Cancel</button>' +
    '<button class="primary-btn" data-ok type="button">' + (existing ? 'Save skill' : 'Create skill') + '</button></div></div>';
  const q = (sel) => backdrop.querySelector(sel);
  if (existing) {
    q('[data-name]').value = existing.name;
    q('[data-desc]').value = existing.description || '';
    q('[data-instructions]').value = existing.instructions;
  }
  q('[data-cancel]').onclick = closeModal;
  const del = q('[data-delete]');
  if (del) del.onclick = () => {
    skillsStore.custom = skillsStore.custom.filter((x) => x.id !== existing.id);
    saveSkillsStore();
    for (const c of chats) if (Array.isArray(c.skillIds)) c.skillIds = c.skillIds.filter((id) => id !== existing.id);
    saveChats(); renderActiveSkills();
    closeModal(); renderSettings();
    toast('Skill deleted.', 'success');
  };
  q('[data-ok]').onclick = () => {
    const name = q('[data-name]').value.trim();
    const instructions = q('[data-instructions]').value.trim();
    if (!name) { toast('Give the skill a name first.'); return; }
    if (!instructions) { toast('Write the skill instructions first.'); return; }
    const baseId = existing ? existing.id
      : name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'custom-skill';
    let id = baseId;
    if (!existing) {
      let n = 2;
      while (skillById(skillsStore, id)) id = baseId + '-' + (n++);
    }
    const skill = {
      id, name, icon: existing ? existing.icon : 'spark',
      description: q('[data-desc]').value.trim(), instructions,
      enabled: existing ? existing.enabled : true,
      createdAt: existing ? existing.createdAt : Date.now(), updatedAt: Date.now()
    };
    if (existing) {
      const idx = skillsStore.custom.findIndex((x) => x.id === existing.id);
      if (idx >= 0) skillsStore.custom[idx] = skill;
    } else {
      skillsStore.custom.push(skill);
    }
    saveSkillsStore();
    closeModal(); renderSettings(); renderActiveSkills();
    toast(existing ? 'Skill saved.' : 'Skill created — turn it on in a chat with the Skills button or /skill.', 'success');
  };
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) closeModal(); });
  root.appendChild(backdrop);
  setTimeout(() => q('[data-name]').focus(), 30);
}
function renderSkillsCard(grid) {
  const card = settingCard('Skills',
    'Instruction packs for your AI — like Code Helper or Roblox Luau. Turn a skill on per chat with the Skills button in the composer or by typing /skill. ' +
    'Enabled skills can be used in chats; disabled ones stay hidden. Custom skills are saved only on this computer.');
  const gridEl = document.createElement('div');
  gridEl.className = 'skills-grid';
  for (const skill of allSkills(skillsStore)) {
    const box = document.createElement('div');
    box.className = 'skill-card' + (skill.enabled ? ' active' : '');
    box.dataset.skillId = skill.id;
    box.innerHTML = '<div class="provider-head"><span class="skill-icon">' + icon(skill.icon || 'spark', 19) + '</span><b></b>' +
      (skill.builtin ? '' : '<span class="badge">Custom</span>') + '<span class="spacer"></span></div>' +
      '<p class="model-blurb"></p>' +
      '<details class="skill-instructions"><summary>Instructions</summary><p></p></details>' +
      '<div class="onboard-actions"></div>';
    box.querySelector('b').textContent = skill.name;
    box.querySelector('.model-blurb').textContent = skill.description;
    box.querySelector('.skill-instructions p').textContent = skill.instructions;
    box.querySelector('.provider-head').appendChild(connectorSwitch(skill.enabled, (v) => {
      if (skill.builtin) {
        skillsStore.disabledBuiltins = v
          ? skillsStore.disabledBuiltins.filter((id) => id !== skill.id)
          : [...new Set([...skillsStore.disabledBuiltins, skill.id])];
      } else {
        const custom = skillsStore.custom.find((x) => x.id === skill.id);
        if (custom) custom.enabled = v;
      }
      saveSkillsStore();
      renderSettings(); renderActiveSkills();
      toast(skill.name + (v ? ' enabled.' : ' disabled.'));
    }, 'Enable ' + skill.name));
    const actions = box.querySelector('.onboard-actions');
    const useBtn = document.createElement('button');
    useBtn.className = 'ghost-btn small'; useBtn.type = 'button';
    useBtn.textContent = 'Use in current chat';
    useBtn.onclick = () => {
      if (!skill.enabled) { toast(skill.name + ' is disabled — enable it first.'); return; }
      toggleChatSkill(skill.id, true);
      showView('chat');
    };
    actions.appendChild(useBtn);
    if (!skill.builtin) {
      const editBtn = document.createElement('button');
      editBtn.className = 'ghost-btn small'; editBtn.type = 'button'; editBtn.textContent = 'Edit';
      editBtn.onclick = () => editCustomSkill(skill);
      actions.appendChild(editBtn);
    }
    const exportBtn = document.createElement('button');
    exportBtn.className = 'ghost-btn small'; exportBtn.type = 'button'; exportBtn.textContent = 'Export .md';
    exportBtn.onclick = async () => {
      const res = await api.saveFile({ defaultName: skill.id + '.md', content: skillToMarkdown(skill) });
      if (res.ok) toast('Skill exported.', 'success');
      else if (!res.canceled) toast('Export failed: ' + (res.error || ''), 'error');
    };
    actions.appendChild(exportBtn);
    gridEl.appendChild(box);
  }
  card.appendChild(gridEl);
  const actions = document.createElement('div');
  actions.className = 'onboard-actions';
  actions.innerHTML = '<button class="primary-btn" data-create type="button">' + icon('plus', 16) + 'Create custom skill</button>' +
    '<button class="ghost-btn" data-import type="button">' + icon('download', 16) + 'Import skill (.md)</button>' +
    '<input type="file" data-import-input hidden accept=".md,.markdown,.txt">';
  actions.querySelector('[data-create]').onclick = () => editCustomSkill(null);
  const importInput = actions.querySelector('[data-import-input]');
  actions.querySelector('[data-import]').onclick = () => importInput.click();
  importInput.onchange = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const skill = skillFromMarkdown(await file.text(), file.name);
    if (!skill) { toast('That file does not look like a skill (.md with a name and instructions).', 'error'); return; }
    let id = skill.id;
    let n = 2;
    while (skillById(skillsStore, id)) id = skill.id + '-' + (n++);
    skill.id = id;
    skillsStore.custom.push(skill);
    saveSkillsStore();
    renderSettings();
    toast('Skill "' + skill.name + '" imported.', 'success');
  };
  card.appendChild(actions);
  grid.appendChild(card);
}

// ---------- saved prompts ----------
function openPromptLibrary() {
  if (!settings.savedPromptsEnabled) { toast('Saved prompts are turned off in Settings > Assistant.'); return; }
  const root = $('#modal-root');
  root.innerHTML = '';
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = '<div class="modal wide" role="dialog" aria-modal="true"><h3>Saved prompts</h3>' +
    '<p>Tap a prompt to put it in the message box. Built-in starters plus your own.</p>' +
    '<div data-list></div>' +
    '<div class="field" style="margin-top:14px"><label>Save the current message as a prompt</label>' +
    '<div class="inline-form"><input type="text" data-title placeholder="Prompt title" maxlength="100">' +
    '<button class="primary-btn" data-save type="button">Save prompt</button></div>' +
    '<div class="hint">Uses whatever is typed in the message box right now.</div></div>' +
    '<div class="modal-actions"><button class="ghost-btn" data-cancel type="button">Close</button></div></div>';
  const list = backdrop.querySelector('[data-list]');
  const insert = (text) => {
    const input = $('#composer-input');
    input.value = text;
    autoGrow(); closeModal(); input.focus();
  };
  const addRow = (prompt, builtin) => {
    const row = document.createElement('div');
    row.className = 'list-row clickable';
    row.innerHTML = icon('book', 16) + '<span class="list-row-text"><b></b><br><span class="muted"></span></span>' +
      (builtin ? '<span class="badge">Built-in</span>' : '<button class="icon-btn" type="button" title="Delete prompt">' + icon('trash', 15) + '</button>');
    row.querySelector('b').textContent = prompt.title;
    row.querySelector('.muted').textContent = prompt.text.replace(/\s+/g, ' ').slice(0, 110);
    row.onclick = () => insert(prompt.text);
    const del = row.querySelector('button');
    if (del) del.onclick = (e) => {
      e.stopPropagation();
      savedPrompts = savedPrompts.filter((p) => p.id !== prompt.id);
      savePrompts(); row.remove();
      toast('Prompt deleted.', 'success');
    };
    list.appendChild(row);
  };
  for (const p of BUILTIN_PROMPTS) addRow(p, true);
  for (const p of savedPrompts) addRow(p, false);
  backdrop.querySelector('[data-save]').onclick = () => {
    const title = backdrop.querySelector('[data-title]').value.trim();
    const text = $('#composer-input').value.trim();
    if (!title) { toast('Give the prompt a title first.'); return; }
    if (!text) { toast('Type the prompt in the message box first, then save it here.'); return; }
    savedPrompts.unshift({ id: uid(), title, text, createdAt: Date.now() });
    savePrompts();
    closeModal();
    toast('Prompt saved.', 'success');
  };
  backdrop.querySelector('[data-cancel]').onclick = closeModal;
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) closeModal(); });
  root.appendChild(backdrop);
}

// ---------- Chat | Agent mode ----------
function setAgentMode(on, announce) {
  if (on && !settings.agentModeAvailable) {
    toast('Agent mode is turned off in Settings > Agent.');
    on = false;
  }
  if (on && !currentGates().tools.enabled) {
    toast(currentGates().tools.reason, 'error');
    on = false;
  }
  agentMode = !!on;
  updateSettings({ agentEnabled: agentMode });
  renderModeSwitch();
  renderAgentBar();
  if (!streaming) renderMessages();
  if (announce) {
    toast(agentMode
      ? 'Agent mode on — the AI can use tools. Writes, commands and opening things ask you first.'
      : 'Chat mode — normal conversation, tools off.');
  }
}
function renderModeSwitch() {
  const sw = $('#mode-switch');
  if (!sw) return;
  sw.style.display = settings.agentModeAvailable ? '' : 'none';
  $('#mode-chat').classList.toggle('selected', !agentMode);
  const agentBtn = $('#mode-agent');
  agentBtn.classList.toggle('selected', agentMode);
  const gate = currentGates().tools;
  agentBtn.classList.toggle('unsupported', !gate.enabled);
  agentBtn.setAttribute('aria-disabled', String(!gate.enabled));
  agentBtn.title = gate.enabled
    ? 'Agent mode: the AI can use tools (files, code, browser, connectors) — always asking before changes'
    : gate.reason;
}
function renderAgentBar() {
  const bar = $('#agent-bar');
  if (!bar) return;
  if (!agentMode) { bar.hidden = true; bar.innerHTML = ''; return; }
  const chat = activeChat();
  const folder = effectiveProjectFolder(chat);
  const proj = chatProject(chat);
  bar.hidden = false;
  bar.innerHTML = icon('tool', 17) +
    '<span class="agent-bar-text"><b>Agent mode</b> · ' +
    (folder ? 'Project folder: <span class="agent-folder"></span>' + (proj && proj.linkedFolder ? ' (from project "' + escapeHtml(proj.name) + '")' : '')
            : 'No project folder picked — pick one for coding tasks, commands and git.') +
    '</span>' +
    '<button class="ghost-btn" data-pick type="button">' + (folder ? 'Change folder' : 'Pick project folder') + '</button>' +
    (folder && !(proj && proj.linkedFolder) ? '<button class="ghost-btn" data-clear type="button">Clear</button>' : '');
  const folderEl = bar.querySelector('.agent-folder');
  if (folderEl) folderEl.textContent = folder;
  bar.querySelector('[data-pick]').onclick = async () => {
    const res = await api.agentPickFolder().catch(() => null);
    if (res && res.ok && res.path) {
      updateSettings({ agentProjectFolder: res.path });
      renderAgentBar();
      toast('Project folder set: ' + res.path, 'success');
    }
  };
  const clearBtn = bar.querySelector('[data-clear]');
  if (clearBtn) clearBtn.onclick = () => { updateSettings({ agentProjectFolder: '' }); renderAgentBar(); };
}

// ---------- screenshot button ----------
async function screenshotToComposer() {
  if (!settings.agentScreenshots) { toast('Screenshots are turned off in Settings > Agent.'); return; }
  const gates = currentGates();
  if (!gates.vision.enabled) { toast(gates.vision.reason, 'error'); return; }
  if (settings.screenshotConfirm && !screenshotSessionOk) {
    const ok = await confirmAction({
      title: 'Take a screenshot?',
      body: 'MindLoom will capture your primary display and attach it to your message so the AI can see it. It stays in this chat on this computer.',
      confirmText: 'Take screenshot'
    });
    if (!ok) return;
    screenshotSessionOk = true;
  }
  const res = await api.captureScreenshot().catch((e) => ({ ok: false, error: String(e) }));
  if (!res.ok) { toast(res.error || 'Screenshot failed.', 'error'); return; }
  if (attachments.length >= 8) { toast('Maximum 8 attachments per message.'); return; }
  attachments.push({ kind: 'image', name: 'Screenshot ' + new Date().toLocaleTimeString(), dataUrl: res.dataUrl });
  renderAttachments();
  toast('Screenshot attached — ask the AI about it, then send.', 'success');
  $('#composer-input').focus();
}

// ---------- confirmation modal (promise) ----------
function confirmAction({ title, body, pre, confirmText, danger }) {
  return new Promise((resolve) => {
    const root = $('#modal-root');
    root.innerHTML = '';
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = '<div class="modal wide" role="dialog" aria-modal="true"><h3></h3><p class="confirm-body"></p>' +
      (pre ? '<pre class="confirm-pre"></pre>' : '') +
      '<div class="modal-actions"><button class="ghost-btn" data-cancel type="button">Cancel</button>' +
      '<button class="primary-btn" data-ok type="button"></button></div></div>';
    backdrop.querySelector('h3').textContent = title;
    backdrop.querySelector('.confirm-body').textContent = body || '';
    if (pre) backdrop.querySelector('.confirm-pre').textContent = pre;
    const okBtn = backdrop.querySelector('[data-ok]');
    okBtn.textContent = confirmText || 'Allow';
    if (danger) okBtn.style.background = 'var(--bad)';
    const done = (val) => { pendingConfirm = null; closeModal(); resolve(val); };
    pendingConfirm = done;
    backdrop.querySelector('[data-cancel]').onclick = () => done(false);
    okBtn.onclick = () => done(true);
    backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) done(false); });
    root.appendChild(backdrop);
    okBtn.focus();
  });
}


// ---------- artifacts ----------
function artifactById(chat, id) {
  return chat && Array.isArray(chat.artifacts) ? chat.artifacts.find((a) => a.id === id) || null : null;
}
// Parse artifact fences out of a finished assistant reply; same title+type
// becomes a new version of the existing artifact in this chat.
function extractArtifacts(chat, msg) {
  if (!settings.artifactsEnabled || !msg.content) return null;
  const parsed = parseArtifacts(msg.content);
  if (!parsed.artifacts.length) return null;
  if (!Array.isArray(chat.artifacts)) chat.artifacts = [];
  const ids = [];
  let firstNew = null;
  parsed.artifacts.forEach((art, i) => {
    let existing = chat.artifacts.find((a) => a.title === art.title && a.type === art.type);
    if (existing) {
      existing.versions.push({ content: art.content, ts: Date.now() });
      existing.updatedAt = Date.now();
    } else {
      existing = {
        id: uid(), type: art.type, title: art.title,
        versions: [{ content: art.content, ts: Date.now() }],
        createdAt: Date.now(), updatedAt: Date.now()
      };
      chat.artifacts.push(existing);
    }
    ids.push(existing.id);
    if (!firstNew) firstNew = existing;
    parsed.text = parsed.text.replace('[[artifact:' + i + ']]', '[[artifact:' + existing.id + ']]');
  });
  msg.content = parsed.text.trim() || 'Here is your artifact:';
  msg.artifactIds = [...new Set([...(msg.artifactIds || []), ...ids])];
  chat.artifacts = validateArtifacts(chat.artifacts);
  return firstNew;
}
function openArtifactPanel(chat, artifact, versionIdx) {
  if (!chat || !artifact) return;
  artifactPanel = {
    chatId: chat.id, artifactId: artifact.id,
    version: typeof versionIdx === 'number' ? versionIdx : artifact.versions.length - 1,
    tab: 'preview', wide: artifactPanel ? artifactPanel.wide : false
  };
  renderArtifactPanel();
}
function closeArtifactPanel() {
  artifactPanel = null;
  const panel = $('#artifact-panel');
  panel.hidden = true;
  panel.innerHTML = '';
  syncBrowserBounds();
}
function renderArtifactPanel() {
  const panel = $('#artifact-panel');
  const chat = chats.find((c) => artifactPanel && c.id === artifactPanel.chatId);
  const art = chat ? artifactById(chat, artifactPanel.artifactId) : null;
  if (!art) { closeArtifactPanel(); return; }
  artifactPanel.version = Math.min(Math.max(0, artifactPanel.version), art.versions.length - 1);
  const version = art.versions[artifactPanel.version];
  panel.hidden = false;
  panel.classList.toggle('wide', !!artifactPanel.wide);
  panel.innerHTML =
    '<div class="panel-head"><span class="panel-title"></span>' +
    '<span class="badge">' + escapeHtml(art.type) + '</span>' +
    '<span class="spacer"></span>' +
    '<button class="icon-btn" data-wide type="button" title="Wider / narrower">' + icon('layers', 16) + '</button>' +
    '<button class="icon-btn" data-close type="button" title="Close artifact">' + icon('close', 16) + '</button></div>' +
    '<div class="panel-tabs">' +
    '<button type="button" data-tab="preview" class="' + (artifactPanel.tab === 'preview' ? 'selected' : '') + '">Preview</button>' +
    '<button type="button" data-tab="code" class="' + (artifactPanel.tab === 'code' ? 'selected' : '') + '">Code</button>' +
    '<span class="spacer"></span>' +
    (art.versions.length > 1
      ? '<label class="version-pick">Version <select data-version>' +
        art.versions.map((v, i) => '<option value="' + i + '"' + (i === artifactPanel.version ? ' selected' : '') + '>' + (i + 1) + ' of ' + art.versions.length + '</option>').join('') +
        '</select></label>'
      : '') +
    '<button class="ghost-btn small" data-copy type="button">' + icon('copy', 14) + 'Copy</button>' +
    '<button class="ghost-btn small" data-save type="button">' + icon('download', 14) + 'Save</button></div>' +
    '<div class="panel-body"></div>';
  panel.querySelector('.panel-title').textContent = art.title;
  panel.querySelector('[data-close]').onclick = closeArtifactPanel;
  panel.querySelector('[data-wide]').onclick = () => { artifactPanel.wide = !artifactPanel.wide; renderArtifactPanel(); };
  panel.querySelectorAll('[data-tab]').forEach((b) => {
    b.onclick = () => { artifactPanel.tab = b.dataset.tab; renderArtifactPanel(); };
  });
  const versionSel = panel.querySelector('[data-version]');
  if (versionSel) versionSel.onchange = () => { artifactPanel.version = Number(versionSel.value); renderArtifactPanel(); };
  panel.querySelector('[data-copy]').onclick = () => copyText(version.content);
  panel.querySelector('[data-save]').onclick = async () => {
    const name = (art.title || 'artifact').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'artifact';
    const res = await api.saveFile({
      defaultName: name + '.' + extensionFor({ type: art.type, content: version.content }),
      content: version.content
    });
    if (res.ok) toast('Artifact saved.', 'success');
    else if (!res.canceled) toast('Save failed: ' + (res.error || ''), 'error');
  };
  const body = panel.querySelector('.panel-body');
  if (artifactPanel.tab === 'code' || art.type === 'code' || art.type === 'data') {
    const pre = document.createElement('pre');
    pre.className = 'artifact-code';
    pre.textContent = version.content;
    body.appendChild(pre);
  } else if (art.type === 'html') {
    const frame = document.createElement('iframe');
    frame.className = 'artifact-frame';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('title', art.title);
    // Private scheme + sandbox (no allow-same-origin): the artifact runs in
    // an opaque origin under its own locked-down CSP, never the app's.
    api.artifactPreview(buildArtifactHtml(version.content)).then((res) => {
      if (res && res.ok) frame.src = res.url;
    }).catch(() => {});
    body.appendChild(frame);
    const note = document.createElement('div');
    note.className = 'hint';
    note.textContent = 'Preview runs sandboxed: no access to MindLoom, your files, or the internet.';
    body.appendChild(note);
  } else if (art.type === 'svg') {
    const wrap = document.createElement('div');
    wrap.className = 'artifact-svg';
    const img = document.createElement('img');
    img.alt = art.title;
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sanitizeSvg(version.content));
    wrap.appendChild(img);
    body.appendChild(wrap);
  } else if (art.type === 'markdown') {
    const div = document.createElement('div');
    div.className = 'msg-text artifact-md';
    div.innerHTML = renderMarkdown(version.content);
    body.appendChild(div);
  }
  syncBrowserBounds();
}
// Turn [[artifact:id]] placeholders in a rendered message into open chips.
function decorateAssistantText(chat, msg, textEl) {
  textEl.innerHTML = renderMarkdown(msg.content || '');
  const walker = document.createTreeWalker(textEl, NodeFilter.SHOW_TEXT);
  const hits = [];
  let node;
  while ((node = walker.nextNode())) {
    if (/\[\[artifact:[^\]]+\]\]/.test(node.nodeValue)) hits.push(node);
  }
  for (const textNode of hits) {
    const parts = textNode.nodeValue.split(/(\[\[artifact:[^\]]+\]\])/g);
    const frag = document.createDocumentFragment();
    for (const part of parts) {
      const m = part.match(/^\[\[artifact:([^\]]+)\]\]$/);
      const art = m ? artifactById(chat, m[1]) : null;
      if (art) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'artifact-chip';
        chip.innerHTML = icon('layers', 16) + '<span></span><span class="badge">' + escapeHtml(art.type) +
          (art.versions.length > 1 ? ' · v' + art.versions.length : '') + '</span>';
        chip.querySelector('span').textContent = art.title;
        chip.title = 'Open artifact';
        chip.onclick = () => openArtifactPanel(chat, art);
        frag.appendChild(chip);
      } else if (part) {
        frag.appendChild(document.createTextNode(part));
      }
    }
    textNode.parentNode.replaceChild(frag, textNode);
  }
  // Large code blocks can be opened as artifacts manually.
  if (settings.artifactsEnabled) {
    textEl.querySelectorAll('.codeblock').forEach((block) => {
      const code = block.querySelector('code');
      if (!code || code.textContent.length < 800) return;
      const head = block.querySelector('.codehead');
      if (!head || head.querySelector('[data-open-artifact]')) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'copy-code';
      b.dataset.openArtifact = '1';
      b.textContent = 'Open as artifact';
      b.onclick = () => {
        if (!Array.isArray(chat.artifacts)) chat.artifacts = [];
        const art = {
          id: uid(), type: 'code', title: 'Code from chat',
          versions: [{ content: code.textContent, ts: Date.now() }],
          createdAt: Date.now(), updatedAt: Date.now()
        };
        chat.artifacts.push(art);
        if (!msg.artifactIds) msg.artifactIds = [];
        msg.artifactIds.push(art.id);
        saveChats();
        openArtifactPanel(chat, art);
      };
      head.appendChild(b);
    });
  }
}
function toolActivityEl(msg) {
  const wrap = document.createElement('div');
  wrap.className = 'tool-activity';
  for (const t of msg.toolActivity || []) {
    const chip = document.createElement('span');
    chip.className = 'tool-chip ' + t.status;
    chip.innerHTML = icon(t.status === 'error' || t.status === 'denied' ? 'close' : t.status === 'running' ? 'refresh' : 'check', 13) + '<span></span>';
    chip.querySelector('span').textContent = t.label + (t.detail ? ' — ' + t.detail : '');
    chip.title = t.name;
    wrap.appendChild(chip);
  }
  return wrap;
}

// ---------- built-in browser panel ----------
function syncBrowserBounds() {
  if (!browserPanelOpen) return;
  const view = $('#browser-viewport');
  if (!view) return;
  const r = view.getBoundingClientRect();
  if (r.width > 50 && r.height > 50) {
    api.browserSetBounds({ x: r.left, y: r.top, width: r.width, height: r.height }).catch(() => {});
  }
}
async function openBrowserPanel(url) {
  browserPanelOpen = true;
  $('#browser-panel').hidden = false;
  const opts = {};
  if (url) opts.url = url;
  else if (!browserStateCache.tabs.length && settings.browserHomepage) opts.url = settings.browserHomepage;
  const state = await api.browserShow(opts).catch(() => null);
  if (state) renderBrowserState(state);
  requestAnimationFrame(syncBrowserBounds);
  setTimeout(syncBrowserBounds, 60);
}
async function closeBrowserPanel() {
  browserPanelOpen = false;
  $('#browser-panel').hidden = true;
  await api.browserHide().catch(() => {});
}
function activeBrowserTab() {
  return browserStateCache.tabs.find((t) => t.id === browserStateCache.activeId) || null;
}
function renderBrowserState(state) {
  browserStateCache = state || browserStateCache;
  const tabsEl = $('#browser-tabs');
  if (!tabsEl) return;
  tabsEl.innerHTML = '';
  for (const tab of browserStateCache.tabs) {
    const el = document.createElement('div');
    el.className = 'browser-tab' + (tab.id === browserStateCache.activeId ? ' active' : '');
    el.innerHTML = '<span class="browser-tab-title"></span><button class="icon-btn" type="button" title="Close tab">' + icon('close', 12) + '</button>';
    el.querySelector('.browser-tab-title').textContent = tab.title || 'New tab';
    el.title = tab.url;
    el.onclick = () => api.browserActivateTab(tab.id);
    el.querySelector('button').onclick = (e) => { e.stopPropagation(); api.browserCloseTab(tab.id); };
    tabsEl.appendChild(el);
  }
  const add = document.createElement('button');
  add.className = 'icon-btn'; add.type = 'button'; add.title = 'New tab';
  add.innerHTML = icon('plus', 15);
  add.onclick = () => api.browserNewTab(settings.browserHomepage || undefined);
  tabsEl.appendChild(add);
  const tab = activeBrowserTab();
  const address = $('#browser-address');
  if (tab && document.activeElement !== address) {
    address.value = tab.url === 'about:blank' ? '' : tab.url;
  }
  $('#browser-title').textContent = tab ? (tab.title || '') : '';
  $('#browser-loading').hidden = !(tab && tab.loading);
  $('#browser-back').disabled = !(tab && tab.canBack);
  $('#browser-forward').disabled = !(tab && tab.canForward);
  $('#browser-reload').innerHTML = icon(tab && tab.loading ? 'close' : 'refresh', 16);
  $('#browser-reload').title = tab && tab.loading ? 'Stop loading' : 'Reload';
  if (browserPanelOpen) syncBrowserBounds();
}
async function askAiAboutPage() {
  const tab = activeBrowserTab();
  if (!tab || tab.url === 'about:blank') { toast('Open a page first, then ask the AI about it.'); return; }
  const res = await api.browserRead().catch((e) => ({ ok: false, error: String(e) }));
  if (!res.ok) { toast(res.error || 'Could not read this page.', 'error'); return; }
  const page = res.page;
  const input = $('#composer-input');
  input.value = 'About this web page ("' + page.title + '", ' + page.url + '):\n\n' +
    page.text.slice(0, 8000) + '\n\nMy question: ';
  autoGrow();
  input.focus();
  toast('Page text added to your message — type your question and send.', 'success');
}
function wireBrowserPanel() {
  $('#browser-back').innerHTML = icon('back', 16);
  $('#browser-forward').innerHTML = icon('back', 16);
  $('#browser-forward').style.transform = 'rotate(180deg)';
  $('#browser-reload').innerHTML = icon('refresh', 16);
  $('#browser-system').innerHTML = icon('globe', 16);
  $('#browser-close').innerHTML = icon('close', 16);
  $('#browser-back').onclick = () => api.browserNavAction('back');
  $('#browser-forward').onclick = () => api.browserNavAction('forward');
  $('#browser-reload').onclick = () => {
    const tab = activeBrowserTab();
    api.browserNavAction(tab && tab.loading ? 'stop' : 'reload');
  };
  $('#browser-system').onclick = async () => {
    const res = await api.browserOpenSystem().catch(() => null);
    if (res && !res.ok) toast(res.error, 'error');
  };
  $('#browser-close').onclick = closeBrowserPanel;
  $('#browser-ask').onclick = askAiAboutPage;
  const address = $('#browser-address');
  address.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    const res = await api.browserNavigate(address.value, settings.searchEngine).catch((err) => ({ ok: false, error: String(err) }));
    if (res && !res.ok) toast(res.error || 'That address is blocked for safety (http/https only).', 'error');
    else address.blur();
  });
  api.onBrowserState((state) => renderBrowserState(state));
  api.onBrowserNotice((notice) => { if (notice && notice.message) toast(notice.message); });
  window.addEventListener('resize', syncBrowserBounds);
}


// ---------- system context (memory + project + artifacts + agent) ----------
function systemContextParts(chat, searchContext) {
  const parts = [];
  const system = (settings.systemPrompt || '').trim();
  if (system) parts.push(system);
  if (settings.memoryEnabled) {
    const mem = formatMemoryContext(memories);
    if (mem) parts.push(mem);
  }
  const proj = chatProject(chat);
  if (proj) {
    const ctx = formatProjectContext(proj);
    if (ctx) parts.push(ctx);
  }
  if (chat && chat.skillIds && chat.skillIds.length) {
    const skillCtx = formatSkillsContext(skillsStore, chat.skillIds);
    if (skillCtx) parts.push(skillCtx);
  }
  if (settings.artifactsEnabled) parts.push(ARTIFACT_GUIDANCE);
  if (agentMode && settings.agentModeAvailable) {
    const folder = effectiveProjectFolder(chat);
    parts.push(
      'Agent mode is ON. You can use tools to read/search files, edit code, run confirmed commands, browse the web in the built-in browser, take screenshots, and use connected services. ' +
      'Work step by step: look before you edit, make small changes, then verify (run tests/build when a project folder is set). ' +
      'Read-only tools run automatically inside allowed folders (Documents, Downloads, Desktop' + (folder ? ', project folder: ' + folder : '') + '). ' +
      'Writing, editing, opening apps/pages, running commands and screenshots ask the user to confirm first — if the user declines, do not retry the same action; explain and offer an alternative. ' +
      'Commands run only in the project folder' + (folder ? '' : ' (none picked yet — ask the user to pick one for coding tasks)') + '. ' +
      'Never type passwords, one-time codes or payment details in the browser; if a page needs login, ask the user to log in manually in the browser panel. ' +
      'Be honest about tool results and errors. You are a local model, so keep steps small and check your work.'
    );
  }
  if (searchContext) parts.push(searchContext);
  return parts;
}
// Tool definitions for this run: built-ins gated by Settings toggles, plus
// enabled token connectors and discovered MCP tools.
async function collectToolDefinitions() {
  const extra = [...connectorToolDefinitions(connectorStore), ...googleToolDefinitions(googleStore)];
  mcpToolMap = {};
  for (const server of mcpServers) {
    if (!server.enabled) continue;
    let tools = mcpToolsCache[server.id];
    if (!tools) {
      const res = await api.mcpListTools(server).catch((e) => ({ ok: false, error: String(e) }));
      if (res.ok) {
        tools = res.tools;
        mcpToolsCache[server.id] = tools;
      } else {
        toast('MCP server "' + server.name + '" could not start: ' + res.error, 'error');
        continue;
      }
    }
    for (const t of tools) {
      const namespaced = mcpToolName(server.id, t.name);
      mcpToolMap[namespaced] = { server, toolName: t.name };
      extra.push({
        type: 'function',
        function: {
          name: namespaced,
          description: '[' + server.name + '] ' + (t.description || t.name),
          parameters: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} }
        }
      });
    }
  }
  return toolDefinitionsForSettings(settings, extra);
}
function toolDisplayLabel(name) {
  if (isGoogleTool(name)) {
    const svc = googleServiceForTool(name);
    return (svc ? svc.name + ': ' : '') + name.replace(/^(gmail|drive|calendar)_/, '').replace(/_/g, ' ');
  }
  if (isConnectorTool(name)) {
    const conn = connectorForTool(name);
    return (conn ? conn.name + ': ' : '') + name.replace(/^(github|notion|slack|discord)_/, '').replace(/_/g, ' ');
  }
  const mcp = mcpToolMap[name];
  if (mcp) return mcp.server.name + ': ' + mcp.toolName.replace(/_/g, ' ');
  return toolLabel(name);
}
function resultText(res) {
  if (!res) return 'Error: no result from the tool.';
  if (!res.ok) return 'Error: ' + (res.error || 'tool failed');
  const r = res.result;
  const text = typeof r === 'string' ? r : JSON.stringify(r, null, 1);
  return String(text || 'Done.').slice(0, 12000);
}
// Execute one tool call with confirmations. Returns {res, denied, imageDataUrl}.
async function executeToolCall(chat, call) {
  const name = call.name;
  const args = call.args && typeof call.args === 'object' ? call.args : {};
  const folder = effectiveProjectFolder(chat);
  // Google connectors (OAuth, user's own client).
  if (isGoogleTool(name)) {
    const svc = googleServiceForTool(name);
    const cfg = googleStore[svc.id] || {};
    if (!cfg.enabled || !cfg.refreshToken) {
      return { res: { ok: false, error: svc.name + ' is not connected. Ask the user to connect it in Settings > Connectors.' } };
    }
    if (name === 'gmail_send') {
      const ok = await confirmAction({
        title: 'Send this email?',
        body: 'To: ' + (args.to || '') + '\nSubject: ' + (args.subject || '') +
          '\n\nThe AI will send exactly this email from your Gmail. MindLoom asks every time.',
        pre: String(args.body || ''),
        confirmText: 'Send email'
      });
      if (!ok) return { denied: true, res: { ok: false, error: 'The user declined to send the email.' } };
    }
    if (name === 'calendar_create_event') {
      const ok = await confirmAction({
        title: 'Create this calendar event?',
        body: (args.title || '') + '\n' + (args.start || '') + ' → ' + (args.end || '') +
          (args.location ? '\nLocation: ' + args.location : '') +
          '\n\nMindLoom asks every time before creating events.',
        pre: args.description ? String(args.description) : undefined,
        confirmText: 'Create event'
      });
      if (!ok) return { denied: true, res: { ok: false, error: 'The user declined to create the calendar event.' } };
    }
    const res = await api.googleTool({ serviceId: svc.id, cfg, name, args })
      .catch((e) => ({ ok: false, error: String(e) }));
    if (res && res.tokens) {
      googleStore[svc.id] = { ...cfg, ...res.tokens };
      saveGoogleStore();
    }
    return { res };
  }
  // Token connectors.
  if (isConnectorTool(name)) {
    const conn = connectorForTool(name);
    const cfg = connectorStore[conn.id] || {};
    if (!cfg.enabled || !cfg.token) {
      return { res: { ok: false, error: conn.name + ' is not connected. Ask the user to connect it in Settings > Connectors.' } };
    }
    if (name === 'discord_send_message') {
      const ok = await confirmAction({
        title: 'Send this Discord message?',
        body: 'Channel ID: ' + (args.channelId || '') + '\n\nThe AI will send exactly this message as your Discord bot. MindLoom asks every time.',
        pre: String(args.text || ''),
        confirmText: 'Send message'
      });
      if (!ok) return { denied: true, res: { ok: false, error: 'The user declined to send the Discord message.' } };
    }
    if (name === 'slack_send_message') {
      const ok = await confirmAction({
        title: 'Send this Slack message?',
        body: 'Channel: ' + (args.channel || '') + '\n\nThe AI will send exactly this message as your Slack token. MindLoom asks every time.',
        pre: String(args.text || ''),
        confirmText: 'Send message'
      });
      if (!ok) return { denied: true, res: { ok: false, error: 'The user declined to send the Slack message.' } };
    }
    const res = await api.connectorTool({ id: conn.id, token: cfg.token, baseUrl: cfg.baseUrl, name, args })
      .catch((e) => ({ ok: false, error: String(e) }));
    return { res };
  }
  // Custom MCP servers (incl. Roblox Studio preset).
  const mcp = mcpToolMap[name];
  if (mcp) {
    if (mcpToolNeedsConfirm(mcp.server, mcp.toolName)) {
      const ok = await confirmAction({
        title: 'Allow ' + mcp.server.name + ' tool?',
        body: 'The AI wants to run "' + mcp.toolName + '" on the ' + mcp.server.name + ' MCP server' +
          (mcp.server.preset === 'roblox-studio' ? ' — this can change your Roblox place.' : '.'),
        pre: JSON.stringify(args, null, 2).slice(0, 3000),
        confirmText: 'Allow tool call'
      });
      if (!ok) return { denied: true, res: { ok: false, error: 'The user declined this MCP tool call.' } };
    }
    const res = await api.mcpCallTool({ server: mcp.server, toolName: mcp.toolName, args })
      .catch((e) => ({ ok: false, error: String(e) }));
    return { res };
  }
  // Built-in tools.
  const checked = validateToolArgs(name, args);
  if (!checked.ok) return { res: { ok: false, error: checked.error } };
  const cleanArgs = checked.args;
  const isBrowserTool = name.startsWith('browser_');
  if (isBrowserTool && !browserPanelOpen) await openBrowserPanel();
  let confirmed = false;
  let confirmedAction = false;
  const screenshotNeedsConfirm = name === 'take_screenshot' && settings.screenshotConfirm && !screenshotSessionOk;
  const readTools = ['search_files', 'list_folder', 'read_text_file', 'search_code'];
  let readOutsideConfirm = false;
  if (settings.confirmReadsOutsideProject && folder && readTools.includes(name)) {
    const target = String(cleanArgs.path || cleanArgs.folder || '');
    const norm = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    if (target && /^[a-z]:[\\/]|^\//i.test(target) && !norm(target).startsWith(norm(folder))) readOutsideConfirm = true;
  }
  if (needsConfirm(name) || screenshotNeedsConfirm || readOutsideConfirm) {
    let pre = '';
    let body = describeTool(name, cleanArgs);
    if (name === 'run_command') body += '\n\nFolder: ' + (folder || '(no project folder picked)');
    if (readOutsideConfirm && !needsConfirm(name)) {
      body = 'The AI wants to read outside the project folder:\n' + (cleanArgs.path || cleanArgs.folder || '') +
        '\n\nYou turned on "confirm reads outside project" in Settings > Agent.';
    }
    if (name === 'edit_file') {
      const preview = await api.agentPreviewEdit({ args: cleanArgs, projectFolder: folder, allowedFolders: settings.agentAllowedFolders })
        .catch((e) => ({ ok: false, error: String(e) }));
      if (!preview.ok) return { res: { ok: false, error: preview.error } };
      body = 'Edit this file:\n' + preview.path + '\n\nReview the diff, then allow or cancel. Nothing is applied silently.';
      pre = preview.diff;
    }
    if (name === 'write_text_file' || name === 'create_file') {
      pre = String(cleanArgs.content || '').slice(0, 4000);
    }
    const ok = await confirmAction({
      title: toolLabel(name) + ' — allow?',
      body,
      pre: pre || undefined,
      confirmText: name === 'run_command' ? 'Run command' : 'Allow'
    });
    if (!ok) return { denied: true, res: { ok: false, error: 'The user declined this action. Do not retry it; explain or offer an alternative.' } };
    confirmed = true;
    if (name === 'take_screenshot') screenshotSessionOk = true;
  }
  const execId = uid();
  currentExecId = execId;
  let res = await api.agentExecute({
    execId, name, args: cleanArgs, confirmed, confirmedAction,
    overwriteConfirmed: false,
    projectFolder: folder,
    allowedFolders: settings.agentAllowedFolders,
    allowCommands: settings.allowCommands,
    agentBrowserEnabled: settings.agentBrowserEnabled
  }).catch((e) => ({ ok: false, error: String(e) }));
  currentExecId = null;
  // Overwrite needs a second explicit confirmation with clear wording.
  if (res && res.needsOverwriteConfirm) {
    const ok = await confirmAction({
      title: 'Overwrite existing file?',
      body: 'This file already exists and will be REPLACED completely:\n' + (res.path || cleanArgs.path) +
        '\n\nThis cannot be undone from MindLoom.',
      pre: String(cleanArgs.content || '').slice(0, 4000),
      confirmText: 'Overwrite file',
      danger: true
    });
    if (!ok) return { denied: true, res: { ok: false, error: 'The user declined to overwrite the existing file.' } };
    res = await api.agentExecute({
      execId: uid(), name, args: cleanArgs, confirmed: true, overwriteConfirmed: true,
      projectFolder: folder, allowedFolders: settings.agentAllowedFolders,
      allowCommands: settings.allowCommands, agentBrowserEnabled: settings.agentBrowserEnabled
    }).catch((e) => ({ ok: false, error: String(e) }));
  }
  // Browser submit/purchase/sign-in actions confirm with site + action.
  if (res && res.needsActionConfirm) {
    const ok = await confirmAction({
      title: 'Confirm browser action?',
      body: (res.actionDescription || 'The AI wants to submit something in the browser.') +
        '\n\nSite: ' + (res.site || 'current page') +
        '\n\nThe AI never enters passwords, codes or payment details. If this needs a login, cancel and log in yourself in the browser panel.',
      confirmText: 'Allow action'
    });
    if (!ok) return { denied: true, res: { ok: false, error: 'The user declined this browser action.' } };
    res = await api.agentExecute({
      execId: uid(), name, args: cleanArgs, confirmed: true, confirmedAction: true,
      projectFolder: folder, allowedFolders: settings.agentAllowedFolders,
      allowCommands: settings.allowCommands, agentBrowserEnabled: settings.agentBrowserEnabled
    }).catch((e) => ({ ok: false, error: String(e) }));
  }
  return { res, imageDataUrl: res && res.imageDataUrl ? res.imageDataUrl : '' };
}


// ---------- extra settings: memory, agent, browser, connectors ----------
function renderExtraSettings(grid, update) {
  // Assistant extras (artifacts / prompts) appended to behaviour card area.
  const assistantExtras = settingCard('Assistant extras', 'Memory, artifacts and saved prompts. Everything stays on this computer.');
  assistantExtras.appendChild(switchRow('Memory', 'Things you ask MindLoom to remember ("remember that …") are shared with the AI in every chat. Only what you save — nothing is collected silently.', settings.memoryEnabled, (v) => update({ memoryEnabled: v })));
  assistantExtras.appendChild(switchRow('Artifacts', 'Big standalone results (web pages, code, documents) open in a side panel with preview, versions and save.', settings.artifactsEnabled, (v) => update({ artifactsEnabled: v })));
  assistantExtras.appendChild(switchRow('Saved prompts', 'Prompt library button in the composer, with built-in starters and your own prompts.', settings.savedPromptsEnabled, (v) => { update({ savedPromptsEnabled: v }); renderToggles(); }));
  const memHead = document.createElement('div');
  memHead.className = 'field';
  memHead.innerHTML = '<label>Saved memories (<span data-count></span>)</label><div data-list></div>' +
    '<div class="inline-form"><input type="text" data-new maxlength="500" placeholder="Add a memory, e.g. My name is Sam">' +
    '<button class="primary-btn" data-add type="button">Add</button></div>' +
    '<div class="onboard-actions"><button class="ghost-btn danger" data-clear type="button">Clear all memories</button></div>';
  memHead.querySelector('[data-count]').textContent = memories.length;
  const memList = memHead.querySelector('[data-list]');
  if (!memories.length) memList.innerHTML = '<div class="hint">No memories yet. Say "remember that …" in chat, or add one here.</div>';
  for (const mem of memories) {
    const row = document.createElement('div');
    row.className = 'list-row';
    row.innerHTML = icon('brain', 15) + '<span class="list-row-text"></span>' +
      '<button class="icon-btn" data-edit type="button" title="Edit memory">' + icon('edit', 15) + '</button>' +
      '<button class="icon-btn" data-del type="button" title="Delete memory">' + icon('trash', 15) + '</button>';
    row.querySelector('.list-row-text').textContent = mem.text;
    row.querySelector('[data-edit]').onclick = () => {
      showModal({
        title: 'Edit memory', body: '', inputValue: mem.text, confirmText: 'Save memory',
        onConfirm: (val) => {
          const text = String(val || '').trim();
          if (text) { mem.text = text; mem.updatedAt = Date.now(); saveMemories(); renderSettings(); }
        }
      });
    };
    row.querySelector('[data-del]').onclick = () => {
      memories = memories.filter((m) => m.id !== mem.id);
      saveMemories(); renderSettings();
      toast('Memory deleted.', 'success');
    };
    memList.appendChild(row);
  }
  memHead.querySelector('[data-add]').onclick = () => {
    const text = memHead.querySelector('[data-new]').value.trim();
    if (!text) { toast('Type the memory first.'); return; }
    memories.push({ id: uid(), text, createdAt: Date.now(), updatedAt: Date.now() });
    saveMemories(); renderSettings();
    toast('Memory saved.', 'success');
  };
  memHead.querySelector('[data-clear]').onclick = () => {
    if (!memories.length) { toast('No memories to clear.'); return; }
    showModal({
      title: 'Clear all memories?', body: 'All ' + memories.length + ' saved memories will be deleted from this computer.',
      confirmText: 'Clear all', danger: true,
      onConfirm: () => { memories = []; saveMemories(); renderSettings(); toast('Memories cleared.', 'success'); }
    });
  };
  assistantExtras.appendChild(memHead);
  grid.appendChild(assistantExtras);

  // Agent
  const agent = settingCard('Agent mode', 'Chat | Agent switch at the top of the chat. Agent mode lets the AI use tools on this computer. ' +
    'A local 4B model is helpful for small tasks but weaker than Claude Code or big cloud agents — for stronger coding, download qwen2.5-coder on the Models page or use a provider key.');
  agent.appendChild(switchRow('Agent mode available', 'Show the Chat | Agent switch. Chat mode never uses tools.', settings.agentModeAvailable, (v) => {
    update({ agentModeAvailable: v });
    if (!v && agentMode) setAgentMode(false);
    renderModeSwitch(); renderAgentBar();
  }));
  agent.appendChild(switchRow('Read files & search code', 'search_files, list_folder, read_text_file, search_code, git status/diff. Read-only, inside allowed folders.', settings.agentToolsFilesRead, (v) => update({ agentToolsFilesRead: v })));
  agent.appendChild(switchRow('Write & edit files', 'write/edit/create files and folders. Every write asks you first, edits show a diff.', settings.agentToolsFilesWrite, (v) => update({ agentToolsFilesWrite: v })));
  agent.appendChild(switchRow('Run commands', 'Run a command in the project folder only. The exact command is shown and confirmed every time — there is no always-allow.', settings.allowCommands, (v) => update({ allowCommands: v })));
  agent.appendChild(switchRow('Browser tools', 'Open, read, click, type and scroll in the built-in browser. Never passwords, codes or payment details.', settings.agentBrowserEnabled, (v) => update({ agentBrowserEnabled: v })));
  agent.appendChild(switchRow('Screenshots', 'Screenshot button and the take_screenshot tool, so the AI can see your screen when you ask.', settings.agentScreenshots, (v) => { update({ agentScreenshots: v }); renderToggles(); }));
  agent.appendChild(switchRow('Confirm screenshot first', 'Ask before the first screenshot each session.', settings.screenshotConfirm, (v) => update({ screenshotConfirm: v })));
  agent.appendChild(switchRow('Clipboard', 'Let the AI copy text to your clipboard.', settings.agentClipboard, (v) => update({ agentClipboard: v })));
  agent.appendChild(switchRow('Open apps & links', 'Open web pages, files, folders and apps — always with your confirmation first.', settings.agentOpenAppsLinks, (v) => update({ agentOpenAppsLinks: v })));
  agent.appendChild(switchRow('Also confirm reads outside project', 'Extra safety: ask before reading files outside the picked project folder.', settings.confirmReadsOutsideProject, (v) => update({ confirmReadsOutsideProject: v })));
  const locked = document.createElement('div');
  locked.className = 'hint locked-note';
  locked.innerHTML = icon('check', 14) + '<span><b>Confirmations for writes and commands are always on.</b> This safety cannot be turned off.</span>';
  agent.appendChild(locked);
  const stepsField = document.createElement('div');
  stepsField.className = 'field';
  stepsField.innerHTML = '<label>Max agent steps — <span class="range-val"></span></label>' +
    '<input type="range" min="1" max="25" step="1">' +
    '<div class="hint">How many tool rounds the AI may do for one message before it stops and reports back.</div>';
  const stepsInput = stepsField.querySelector('input');
  stepsInput.value = settings.maxAgentSteps;
  stepsField.querySelector('.range-val').textContent = settings.maxAgentSteps;
  stepsInput.oninput = () => { stepsField.querySelector('.range-val').textContent = stepsInput.value; };
  stepsInput.onchange = () => update({ maxAgentSteps: Number(stepsInput.value) });
  agent.appendChild(stepsField);
  const folderField = document.createElement('div');
  folderField.className = 'field';
  folderField.innerHTML = '<label>Project folder</label><div class="inline-form">' +
    '<input type="text" data-project readonly placeholder="No project folder picked">' +
    '<button class="ghost-btn" data-pick type="button">Pick folder</button>' +
    '<button class="ghost-btn" data-clear type="button">Clear</button></div>' +
    '<div class="hint">Coding tasks, commands and git work here. A project\'s linked folder wins for its chats.</div>' +
    '<label style="margin-top:12px">Allowed folders</label><div data-allowed></div>' +
    '<div class="onboard-actions"><button class="ghost-btn" data-add-folder type="button">Add allowed folder</button></div>' +
    '<div class="hint">Documents, Downloads and Desktop are always allowed for read-only tools. Add more folders here.</div>';
  folderField.querySelector('[data-project]').value = settings.agentProjectFolder;
  folderField.querySelector('[data-pick]').onclick = async () => {
    const res = await api.agentPickFolder().catch(() => null);
    if (res && res.ok && res.path) { update({ agentProjectFolder: res.path }); renderSettings(); renderAgentBar(); }
  };
  folderField.querySelector('[data-clear]').onclick = () => { update({ agentProjectFolder: '' }); renderSettings(); renderAgentBar(); };
  const allowedBox = folderField.querySelector('[data-allowed]');
  if (!settings.agentAllowedFolders.length) allowedBox.innerHTML = '<div class="hint">No extra folders added.</div>';
  for (const folder of settings.agentAllowedFolders) {
    const row = document.createElement('div');
    row.className = 'list-row';
    row.innerHTML = icon('folder', 15) + '<span class="list-row-text"></span>' +
      '<button class="icon-btn" type="button" title="Remove folder">' + icon('trash', 15) + '</button>';
    row.querySelector('.list-row-text').textContent = folder;
    row.querySelector('button').onclick = () => {
      update({ agentAllowedFolders: settings.agentAllowedFolders.filter((f) => f !== folder) });
      renderSettings();
    };
    allowedBox.appendChild(row);
  }
  folderField.querySelector('[data-add-folder]').onclick = async () => {
    const res = await api.agentPickFolder().catch(() => null);
    if (res && res.ok && res.path) {
      update({ agentAllowedFolders: [...new Set([...settings.agentAllowedFolders, res.path])] });
      renderSettings();
    }
  };
  agent.appendChild(folderField);
  grid.appendChild(agent);

  // Browser
  const browser = settingCard('Built-in browser', 'A real browser panel inside MindLoom, with its own isolated storage. Some sites block embedded browsers or logins (for example Google sign-in) — use "open in your normal browser" then. Local-model browsing is weaker than big cloud agents.');
  browser.appendChild(switchRow('Agent browsing', 'Let the AI use the browser in Agent mode. Manual browsing always works.', settings.agentBrowserEnabled, (v) => update({ agentBrowserEnabled: v })));
  const engineField = document.createElement('div');
  engineField.className = 'field';
  engineField.innerHTML = '<label>Search engine (address bar)</label>';
  engineField.appendChild(segRow(
    [{ value: 'duckduckgo', label: 'DuckDuckGo' }, { value: 'bing', label: 'Bing' }, { value: 'google', label: 'Google' }],
    settings.searchEngine, (v) => update({ searchEngine: v })));
  browser.appendChild(engineField);
  const homeField = document.createElement('div');
  homeField.className = 'field';
  homeField.innerHTML = '<label>Homepage (optional)</label><input type="text" data-home spellcheck="false" placeholder="https://example.com">' +
    '<div class="hint">Opened when you open the browser panel or a new tab. Leave empty for a blank tab.</div>';
  const homeInput = homeField.querySelector('[data-home]');
  homeInput.value = settings.browserHomepage;
  homeInput.onchange = () => { update({ browserHomepage: homeInput.value.trim() }); homeInput.value = settings.browserHomepage; };
  browser.appendChild(homeField);
  const browserActions = document.createElement('div');
  browserActions.className = 'onboard-actions';
  browserActions.innerHTML = '<button class="ghost-btn" data-open type="button">' + icon('globe', 16) + 'Open browser panel</button>' +
    '<button class="ghost-btn danger" data-clear type="button">Clear browsing data</button>';
  browserActions.querySelector('[data-open]').onclick = () => { showView('chat'); openBrowserPanel(); };
  browserActions.querySelector('[data-clear]').onclick = () => {
    showModal({
      title: 'Clear browsing data?', body: 'Cookies and cache for the MindLoom browser panel will be deleted. You will be signed out of sites in the panel. Your normal browser is not touched.',
      confirmText: 'Clear data', danger: true,
      onConfirm: async () => {
        const res = await api.browserClearData().catch((e) => ({ ok: false, error: String(e) }));
        toast(res.ok ? 'Browsing data cleared.' : 'Could not clear: ' + (res.error || ''), res.ok ? 'success' : 'error');
      }
    });
  };
  browser.appendChild(browserActions);
  grid.appendChild(browser);

  renderConnectorsCard(grid, update);
}


// ---------- connectors settings ----------
function connectorSwitch(value, onChange, title) {
  const label = document.createElement('label');
  label.className = 'switch';
  label.title = title || 'Enable';
  label.innerHTML = '<input type="checkbox"><span class="track"></span>';
  const input = label.querySelector('input');
  input.checked = !!value;
  input.onchange = () => onChange(input.checked);
  return label;
}
let openConnectorEntryId = '';
function connectorEntries() {
  return connectorRegistry({
    settings, connectorStore, googleStore, mcpServers, googleServices: GOOGLE_SERVICES
  });
}
function renderConnectorsCard(grid, update) {
  const card = settingCard('Connectors',
    'Extra tools for the AI in Agent mode. Built-ins need no account. Google uses your own Google Cloud client; ' +
    'token connectors use your own token. Secrets are saved only on this computer and sent only to that service. ' +
    'Custom MCP servers run commands you choose — only add servers you trust.');
  card.classList.add('connectors-centre-card');
  const controls = document.createElement('div');
  controls.className = 'connectors-controls';
  controls.innerHTML = '<div class="search-box"><span>' + icon('search', 17) + '</span>' +
    '<input type="text" data-conn-search placeholder="Search connectors" autocomplete="off"></div>' +
    '<div class="connector-categories"></div>';
  const searchInput = controls.querySelector('[data-conn-search]');
  searchInput.value = connectorsQuery;
  const cats = controls.querySelector('.connector-categories');
  for (const cat of [{ id: 'all', label: 'All' }, ...CONNECTOR_CATEGORIES]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'seg-btn small' + (connectorsCategory === cat.id ? ' selected' : '');
    b.dataset.category = cat.id;
    b.textContent = cat.label;
    b.onclick = () => {
      connectorsCategory = cat.id;
      cats.querySelectorAll('.seg-btn').forEach((x) => x.classList.toggle('selected', x.dataset.category === cat.id));
      renderConnectorGrid(gridEl, update);
    };
    cats.appendChild(b);
  }
  card.appendChild(controls);
  const gridEl = document.createElement('div');
  gridEl.className = 'connectors-grid';
  card.appendChild(gridEl);
  searchInput.oninput = () => {
    connectorsQuery = searchInput.value;
    renderConnectorGrid(gridEl, update);
  };
  renderConnectorGrid(gridEl, update);
  grid.appendChild(card);
}
const CONNECTOR_CATEGORY_COLORS = {
  builtin: '#7c5cff', google: '#3b82f6', productivity: '#14b8a6',
  developer: '#f59e0b', chat: '#f43f5e', games: '#22c55e', custom: '#9aa3c7'
};
function renderConnectorGrid(gridEl, update) {
  gridEl.innerHTML = '';
  const entries = filterConnectors(connectorEntries(), connectorsQuery, connectorsCategory);
  if (!entries.length) {
    gridEl.innerHTML = '<div class="card"><p class="model-blurb" style="margin:0">No connectors match. Try another search or category.</p></div>';
    return;
  }
  for (const entry of entries) {
    const card = document.createElement('div');
    card.className = 'connector-card' + (entry.status === 'connected' || entry.status === 'on' ? ' active' : '');
    card.dataset.connectorId = entry.id;
    const connected = entry.status === 'connected' || entry.status === 'on';
    card.innerHTML =
      '<div class="connector-card-head">' +
      '<span class="connector-avatar" style="background:' + (CONNECTOR_CATEGORY_COLORS[entry.category] || '#7c5cff') + '"></span>' +
      '<div class="connector-card-titles"><span class="connector-card-name"></span>' +
      '<span class="connector-card-purpose"></span></div></div>' +
      '<div class="connector-card-meta">' +
      '<span class="badge status-pill-conn' + (connected ? ' ok' : '') + '"></span>' +
      (entry.readOnly ? '<span class="badge">Read-only</span>' : '') +
      (entry.account ? '<span class="connector-account"></span>' : '') +
      '</div>' +
      (entry.tools.length
        ? '<details class="connector-tools"><summary>' + entry.tools.length + ' tool' + (entry.tools.length === 1 ? '' : 's') + ' for the AI</summary><ul>' +
          entry.tools.map((t) => '<li><code>' + escapeHtml(t) + '</code></li>').join('') + '</ul></details>'
        : '') +
      '<div class="connector-card-actions"></div>';
    card.querySelector('.connector-avatar').textContent = entry.name.replace(/^Google /, '').slice(0, 1).toUpperCase();
    card.querySelector('.connector-card-name').textContent = entry.name;
    card.querySelector('.connector-card-purpose').textContent = entry.purpose;
    card.querySelector('.status-pill-conn').textContent = entry.statusLabel;
    const accountEl = card.querySelector('.connector-account');
    if (accountEl) accountEl.textContent = entry.account;
    const actions = card.querySelector('.connector-card-actions');
    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = connected ? 'ghost-btn' : 'primary-btn';
    mainBtn.textContent = entry.kind === 'add-custom' ? 'Add server'
      : entry.kind === 'builtin' ? 'Details'
      : connected ? 'Manage' : 'Connect';
    mainBtn.onclick = () => {
      if (entry.kind === 'add-custom') editMcpServer(null);
      else openConnectorDetail(entry.id, update);
    };
    actions.appendChild(mainBtn);
    // Enable toggle where it makes sense.
    const toggle = connectorEnableToggle(entry, update);
    if (toggle) {
      const wrap = document.createElement('span');
      wrap.className = 'connector-toggle-wrap';
      const lab = document.createElement('span');
      lab.textContent = 'Enabled';
      wrap.appendChild(lab);
      wrap.appendChild(toggle);
      actions.appendChild(wrap);
    }
    gridEl.appendChild(card);
  }
}
function connectorEnableToggle(entry, update) {
  if (entry.kind === 'builtin') {
    const conn = BUILTIN_CONNECTORS.find((c) => c.id === entry.refId);
    if (!conn) return null;
    return connectorSwitch(settings[conn.setting], (v) => {
      const patch = {};
      patch[conn.setting] = v;
      if (conn.setting === 'webSearchDefault') webOn = v;
      update(patch);
      renderToggles();
      renderSettings();
    }, 'Enable ' + conn.name);
  }
  if (entry.kind === 'token') {
    const cfg = connectorStore[entry.refId];
    if (!cfg || !cfg.token) return null;
    return connectorSwitch(cfg.enabled, (v) => {
      connectorStore[entry.refId] = { ...cfg, enabled: v };
      saveConnectorStore();
      renderSettings();
      toast(entry.name + (v ? ' enabled for Agent mode.' : ' disabled.'));
    }, 'Enable ' + entry.name + ' tools');
  }
  if (entry.kind === 'google') {
    const cfg = googleStore[entry.refId];
    if (!cfg || !cfg.refreshToken) return null;
    return connectorSwitch(cfg.enabled, (v) => {
      googleStore[entry.refId] = { ...cfg, enabled: v };
      saveGoogleStore();
      renderSettings();
      toast(entry.name + (v ? ' enabled for Agent mode.' : ' disabled.'));
    }, 'Enable ' + entry.name + ' tools');
  }
  if (entry.kind === 'mcp-preset' || entry.kind === 'custom-mcp') {
    const server = entry.kind === 'mcp-preset'
      ? mcpServers.find((sv) => sv.preset === entry.refId)
      : mcpServers.find((sv) => sv.id === entry.refId);
    if (!server) return null;
    return connectorSwitch(server.enabled, (v) => {
      server.enabled = v;
      saveMcpServers();
      if (!v) api.mcpStop(server.id).catch(() => {});
      renderSettings();
      toast(server.name + ' tools ' + (v ? 'enabled' : 'disabled') + '.');
    }, 'Enable ' + server.name + ' tools');
  }
  return null;
}
// Connect / manage modal: steps, permissions, token or OAuth, tools, test,
// disconnect. Reuses the detailed builders for MCP presets/custom servers.
function openConnectorDetail(entryId, update) {
  const entry = connectorEntries().find((e) => e.id === entryId);
  if (!entry) return;
  openConnectorEntryId = entryId;
  const root = $('#modal-root');
  root.innerHTML = '';
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = '<div class="modal wide connector-detail" role="dialog" aria-modal="true" data-connector-detail>' +
    '<div class="connector-detail-head"><span class="connector-avatar" style="background:' +
    (CONNECTOR_CATEGORY_COLORS[entry.category] || '#7c5cff') + '"></span>' +
    '<div><h3></h3><p class="connector-detail-purpose"></p></div>' +
    '<span class="spacer"></span><span class="badge' + (entry.status === 'connected' || entry.status === 'on' ? ' ok' : '') + '"></span>' +
    '<button class="icon-btn" data-close type="button" title="Close">' + icon('close', 18) + '</button></div>' +
    '<div data-detail-body></div></div>';
  backdrop.querySelector('.connector-avatar').textContent = entry.name.replace(/^Google /, '').slice(0, 1).toUpperCase();
  backdrop.querySelector('h3').textContent = entry.name;
  backdrop.querySelector('.connector-detail-purpose').textContent = entry.purpose;
  backdrop.querySelector('.badge').textContent = entry.statusLabel + (entry.account ? ' · ' + entry.account : '');
  backdrop.querySelector('[data-close]').onclick = () => { openConnectorEntryId = ''; closeModal(); };
  backdrop.addEventListener('mousedown', (e) => {
    if (e.target === backdrop) { openConnectorEntryId = ''; closeModal(); }
  });
  const body = backdrop.querySelector('[data-detail-body]');
  buildConnectorDetailBody(body, entry, update);
  root.appendChild(backdrop);
}
function detailSection(title, items) {
  if (!items || !items.length) return '';
  return '<div class="field"><label>' + escapeHtml(title) + '</label><ul class="steps">' +
    items.map((i) => '<li>' + escapeHtml(i) + '</li>').join('') + '</ul></div>';
}
function detailTools(tools) {
  if (!tools || !tools.length) return '';
  return '<details class="connector-tools" open><summary>Tools the AI can use (' + tools.length + ')</summary><ul>' +
    tools.map((t) => '<li><code>' + escapeHtml(t.name) + '</code> — ' + escapeHtml(t.description) + '</li>').join('') +
    '</ul></details>';
}
function buildConnectorDetailBody(body, entry, update) {
  body.innerHTML = '';
  if (entry.kind === 'builtin') {
    const conn = BUILTIN_CONNECTORS.find((c) => c.id === entry.refId);
    const box = document.createElement('div');
    box.innerHTML = '<p class="model-blurb"></p>';
    box.querySelector('.model-blurb').textContent = conn.blurb;
    box.appendChild(switchRow('Enabled', 'Built-in connector — no account needed. This is the same toggle as in the rest of Settings.',
      settings[conn.setting], (v) => {
        const patch = {};
        patch[conn.setting] = v;
        if (conn.setting === 'webSearchDefault') webOn = v;
        update(patch);
        renderToggles();
        renderSettings();
      }));
    body.appendChild(box);
    return;
  }
  if (entry.kind === 'google') { buildGoogleDetail(body, entry); return; }
  if (entry.kind === 'token') { buildTokenDetail(body, entry); return; }
  if (entry.kind === 'mcp-preset' && entry.refId === 'roblox-studio') { renderRobloxPreset(body); return; }
  if (entry.kind === 'mcp-preset' && entry.refId === 'mcp-filesystem') { renderFilesystemPreset(body); return; }
  if (entry.kind === 'custom-mcp') {
    const holder = document.createElement('div');
    renderMcpServers(holder, entry.refId);
    body.appendChild(holder);
    return;
  }
}
function buildTokenDetail(body, entry) {
  const conn = TOKEN_CONNECTORS.find((c) => c.id === entry.refId);
  const cfg = connectorStore[conn.id] || { enabled: false, token: '', baseUrl: '', account: '' };
  const steps = conn.id === 'discord'
    ? ['Open the Discord Developer Portal (link below) and create an application, then a Bot.',
       'Copy the bot token and paste it below.',
       'Invite the bot to your server with View Channel, Read Message History and Send Messages permission.',
       'Press Connect, then Test connection.']
    : ['Open the token page (link below) and create a token with the permissions listed here.',
       'Paste the token below and press Connect.',
       'Press Test connection to verify — MindLoom only calls it connected after the service answers.'];
  const box = document.createElement('div');
  box.innerHTML =
    '<p class="model-blurb"></p>' +
    detailSection('How to connect', steps) +
    detailSection('Permissions', conn.permissions || []) +
    detailTools(conn.tools) +
    '<div class="field"><label></label><div class="key-row">' +
    '<input type="password" data-token autocomplete="off" placeholder="Paste your token — stored only on this computer">' +
    '<button class="ghost-btn" data-show type="button">Show</button></div></div>' +
    '<div class="onboard-actions">' +
    '<button class="primary-btn" data-connect type="button">' + (cfg.token ? 'Save token' : 'Connect') + '</button>' +
    '<button class="ghost-btn" data-test type="button">Test connection</button>' +
    (cfg.token ? '<button class="ghost-btn danger" data-disconnect type="button">Disconnect</button>' : '') +
    '<button class="ghost-btn" data-get-token type="button">Get a token</button></div>' +
    '<div class="hint" data-result></div>';
  box.querySelector('.model-blurb').textContent = conn.blurb;
  box.querySelector('.field label').textContent = conn.tokenLabel;
  const tokenInput = box.querySelector('[data-token]');
  tokenInput.value = cfg.token || '';
  const resultEl = box.querySelector('[data-result]');
  if (cfg.account) resultEl.textContent = 'Connected as ' + cfg.account + '.';
  box.querySelector('[data-show]').onclick = (e) => {
    const showing = tokenInput.type === 'text';
    tokenInput.type = showing ? 'password' : 'text';
    e.target.textContent = showing ? 'Show' : 'Hide';
  };
  box.querySelector('[data-connect]').onclick = () => {
    const token = tokenInput.value.trim();
    if (!token) { toast('Paste a ' + conn.name + ' token first.'); return; }
    connectorStore[conn.id] = { enabled: true, token, baseUrl: cfg.baseUrl || '', account: cfg.account || '' };
    saveConnectorStore();
    renderSettings();
    toast(conn.name + ' token saved. Use Test connection to verify it.', 'success');
  };
  box.querySelector('[data-test]').onclick = async () => {
    const token = tokenInput.value.trim();
    if (!token) { toast('Paste a token first, then test.'); return; }
    resultEl.textContent = 'Testing…';
    const res = await api.connectorTest({ id: conn.id, token, baseUrl: cfg.baseUrl || '' })
      .catch((e) => ({ ok: false, error: String(e) }));
    if (res.ok) {
      connectorStore[conn.id] = { enabled: true, token, baseUrl: cfg.baseUrl || '', account: res.account || cfg.account || '' };
      saveConnectorStore();
      resultEl.textContent = res.message;
      toast(res.message, 'success');
      renderSettings();
    } else {
      resultEl.textContent = res.error;
      toast(res.error, 'error');
    }
  };
  const disconnect = box.querySelector('[data-disconnect]');
  if (disconnect) disconnect.onclick = () => {
    delete connectorStore[conn.id];
    saveConnectorStore();
    renderSettings();
    toast(conn.name + ' disconnected. Token removed from this computer.', 'success');
  };
  box.querySelector('[data-get-token]').onclick = () => api.openExternal(conn.tokenUrl);
  body.appendChild(box);
}
function buildGoogleDetail(body, entry) {
  const svc = googleServiceById(entry.refId);
  const cfg = googleStore[svc.id] || { enabled: false, clientId: '', clientSecret: '', accessToken: '', refreshToken: '', expiresAt: 0, account: '' };
  const connected = !!(cfg.refreshToken && cfg.clientId);
  const box = document.createElement('div');
  box.innerHTML =
    '<p class="model-blurb">Google needs your own free Google Cloud OAuth client — MindLoom has no Google credentials of its own, ' +
    'so nothing is faked: you sign in with Google in your browser and tokens stay on this computer.</p>' +
    detailSection('One-time setup (about 5 minutes)', GOOGLE_SETUP_STEPS) +
    detailSection('Permissions MindLoom will ask Google for', svc.permissions) +
    detailTools(svc.tools) +
    '<div class="field"><label>Google Cloud Client ID</label>' +
    '<input type="text" data-client-id spellcheck="false" placeholder="1234567890-abc.apps.googleusercontent.com"></div>' +
    '<div class="field"><label>Client secret</label><div class="key-row">' +
    '<input type="password" data-client-secret autocomplete="off" placeholder="Stored only on this computer">' +
    '<button class="ghost-btn" data-show type="button">Show</button></div></div>' +
    '<div class="onboard-actions">' +
    '<button class="primary-btn" data-connect type="button">' + (connected ? 'Reconnect with Google' : 'Connect with Google') + '</button>' +
    (connected ? '<button class="ghost-btn" data-test type="button">Test connection</button>' : '') +
    (connected ? '<button class="ghost-btn danger" data-disconnect type="button">Disconnect</button>' : '') +
    '<button class="ghost-btn" data-console type="button">Open Google Cloud Console</button></div>' +
    '<div class="hint" data-result></div>';
  const idInput = box.querySelector('[data-client-id]');
  const secretInput = box.querySelector('[data-client-secret]');
  idInput.value = cfg.clientId || '';
  secretInput.value = cfg.clientSecret || '';
  const resultEl = box.querySelector('[data-result]');
  if (connected) resultEl.textContent = 'Connected' + (cfg.account ? ' as ' + cfg.account : '') + '. Tokens are stored only on this computer.';
  box.querySelector('[data-show]').onclick = (e) => {
    const showing = secretInput.type === 'text';
    secretInput.type = showing ? 'password' : 'text';
    e.target.textContent = showing ? 'Show' : 'Hide';
  };
  box.querySelector('[data-console]').onclick = () => api.openExternal('https://console.cloud.google.com/apis/credentials');
  box.querySelector('[data-connect]').onclick = async (e) => {
    const clientId = idInput.value.trim();
    const clientSecret = secretInput.value.trim();
    if (!clientId || !clientSecret) {
      toast('Paste your Google Cloud Client ID and Client secret first — setup steps are above.', 'error');
      return;
    }
    e.target.disabled = true;
    resultEl.textContent = 'Opening Google sign-in in your browser… approve there, then come back. Waiting for Google…';
    const res = await api.googleConnect({ serviceId: svc.id, clientId, clientSecret })
      .catch((err) => ({ ok: false, error: String(err) }));
    e.target.disabled = false;
    if (res.ok) {
      googleStore[svc.id] = {
        enabled: true, clientId: res.clientId, clientSecret: res.clientSecret,
        accessToken: res.accessToken, refreshToken: res.refreshToken,
        expiresAt: res.expiresAt, account: res.account || ''
      };
      saveGoogleStore();
      resultEl.textContent = 'Connected' + (res.account ? ' as ' + res.account : '') + '.';
      toast(svc.name + ' connected' + (res.account ? ' as ' + res.account : '') + '.', 'success');
      renderSettings();
    } else {
      resultEl.textContent = res.error || 'Google connection failed.';
      toast(res.error || 'Google connection failed.', 'error');
    }
  };
  const testBtn = box.querySelector('[data-test]');
  if (testBtn) testBtn.onclick = async () => {
    resultEl.textContent = 'Testing…';
    const res = await api.googleTest({ serviceId: svc.id, cfg: googleStore[svc.id] })
      .catch((err) => ({ ok: false, error: String(err) }));
    if (res.tokens) {
      googleStore[svc.id] = { ...googleStore[svc.id], ...res.tokens };
      if (res.account) googleStore[svc.id].account = res.account;
      saveGoogleStore();
    }
    resultEl.textContent = res.ok ? res.message : res.error;
    toast(res.ok ? res.message : res.error, res.ok ? 'success' : 'error');
    if (res.ok) renderSettings();
  };
  const disconnect = box.querySelector('[data-disconnect]');
  if (disconnect) disconnect.onclick = () => {
    const keep = { clientId: cfg.clientId, clientSecret: cfg.clientSecret };
    googleStore[svc.id] = { enabled: false, ...keep, accessToken: '', refreshToken: '', expiresAt: 0, account: '' };
    saveGoogleStore();
    renderSettings();
    toast(svc.name + ' disconnected. Tokens removed from this computer (client ID/secret kept for easy reconnect).', 'success');
  };
  body.appendChild(box);
}
// Roblox Studio one-click preset.
function renderRobloxPreset(card) {
  const existing = mcpServers.find((s) => s.preset === 'roblox-studio');
  const box = document.createElement('div');
  box.className = 'provider-box' + (existing ? ' active' : '');
  box.innerHTML = '<div class="provider-head">' + icon('game', 18) + '<b>Roblox Studio</b>' +
    '<span class="badge' + (existing ? ' ok' : '') + '">' + (existing ? 'Added' : 'Preset MCP') + '</span><span class="spacer"></span></div>' +
    '<p class="model-blurb"></p>' +
    '<ol class="steps" data-steps></ol>' +
    '<div class="field"><label>Launch command (filled automatically for your system)</label>' +
    '<input type="text" data-command spellcheck="false" placeholder="Checking your system…">' +
    '<div class="hint">Advanced: you can edit this if Roblox installed somewhere unusual. It is split into command + arguments when saved.</div></div>' +
    '<div class="onboard-actions">' +
    '<button class="primary-btn" data-connect type="button">' + (existing ? 'Reconnect / update' : 'Connect Roblox Studio') + '</button>' +
    '<button class="ghost-btn" data-test type="button">Test connection</button>' +
    (existing ? '<button class="ghost-btn danger" data-remove type="button">Remove</button>' : '') +
    '</div><div class="hint" data-result></div>';
  box.querySelector('.model-blurb').textContent = ROBLOX_PRESET.blurb;
  const stepsEl = box.querySelector('[data-steps]');
  for (const step of ROBLOX_PRESET.steps) {
    const li = document.createElement('li');
    li.textContent = step;
    stepsEl.appendChild(li);
  }
  const commandInput = box.querySelector('[data-command]');
  const resultEl = box.querySelector('[data-result]');
  let presetInfo = null;
  const serverFromInput = () => {
    const raw = commandInput.value.trim();
    if (!raw) return null;
    // Split "cmd.exe /c C:\path\mcp.bat" or a plain executable path.
    const m = raw.match(/^(\S+)\s+\/c\s+(.+)$/i);
    if (m) return { command: m[1], args: ['/c', m[2].trim()] };
    return { command: raw, args: [] };
  };
  const buildServer = () => {
    const parsed = serverFromInput();
    if (!parsed) return null;
    return {
      id: existing ? existing.id : 'roblox-studio',
      name: 'Roblox Studio', type: 'stdio',
      command: parsed.command, args: parsed.args, env: {},
      url: '', authToken: '',
      enabled: existing ? existing.enabled : true,
      confirmEvery: existing ? existing.confirmEvery : true,
      preset: 'roblox-studio'
    };
  };
  api.robloxPreset().then((info) => {
    presetInfo = info;
    if (!info.available) {
      commandInput.value = '';
      commandInput.placeholder = 'Not available on this system';
      commandInput.disabled = true;
      box.querySelector('[data-connect]').disabled = true;
      box.querySelector('[data-test]').disabled = true;
      resultEl.textContent = info.reason;
      return;
    }
    commandInput.value = existing
      ? [existing.command, ...(existing.args || [])].join(' ')
      : info.display;
    if (info.fileExists === false) {
      resultEl.textContent = 'Heads-up: that Roblox MCP file was not found yet. Install/open Roblox Studio once and enable "Studio as MCP server" (steps above), then Test connection. MindLoom will not pretend it is connected.';
    } else if (info.fileExists === true) {
      resultEl.textContent = 'Roblox MCP launcher found on this computer. Keep Studio open with the MCP server enabled, then Test connection.';
    }
  }).catch(() => { resultEl.textContent = 'Could not check the Roblox preset on this system.'; });
  if (existing) {
    box.querySelector('.provider-head').appendChild(connectorSwitch(existing.enabled, (v) => {
      existing.enabled = v;
      saveMcpServers();
      if (!v) api.mcpStop(existing.id).catch(() => {});
      toast('Roblox Studio tools ' + (v ? 'enabled' : 'disabled') + '.');
    }, 'Enable Roblox Studio tools'));
    const confirmRow = document.createElement('div');
    box.appendChild(confirmRow);
    confirmRow.appendChild(switchRow('Confirm every Roblox tool call', 'Recommended: Roblox tools can change your place. Turn off only if you trust the run — mutating tools still ask.', existing.confirmEvery, (v) => {
      existing.confirmEvery = v;
      saveMcpServers();
    }));
  }
  box.querySelector('[data-connect]').onclick = () => {
    const server = buildServer();
    if (!server) { toast('No launch command yet — Roblox Studio may not be available on this system.'); return; }
    const idx = mcpServers.findIndex((s) => s.preset === 'roblox-studio');
    if (idx >= 0) mcpServers[idx] = server; else mcpServers.push(server);
    delete mcpToolsCache[server.id];
    saveMcpServers();
    renderSettings();
    toast('Roblox Studio connector saved. Now press Test connection with Studio open.', 'success');
  };
  box.querySelector('[data-test]').onclick = async () => {
    const server = buildServer();
    if (!server) { toast('No launch command to test.'); return; }
    resultEl.textContent = 'Testing — starting the Roblox Studio MCP server…';
    const res = await api.mcpListTools(server).catch((e) => ({ ok: false, error: String(e) }));
    if (res.ok) {
      mcpToolsCache[server.id] = res.tools;
      resultEl.textContent = 'Connected to Roblox Studio. ' + res.tools.length + ' tool(s): ' +
        res.tools.map((t) => t.name).slice(0, 12).join(', ') + (res.tools.length > 12 ? ', …' : '') +
        '. They appear in Agent mode.';
      toast('Roblox Studio connected — ' + res.tools.length + ' tools.', 'success');
    } else {
      resultEl.textContent = 'Not connected: ' + res.error;
      toast('Roblox Studio test failed — see the steps above.', 'error');
    }
  };
  const removeBtn = box.querySelector('[data-remove]');
  if (removeBtn) removeBtn.onclick = () => {
    api.mcpStop(existing.id).catch(() => {});
    mcpServers = mcpServers.filter((s) => s.preset !== 'roblox-studio');
    saveMcpServers();
    renderSettings();
    toast('Roblox Studio connector removed.', 'success');
  };
  card.appendChild(box);
}
// Official MCP filesystem server preset (npx; downloads on first run).
function renderFilesystemPreset(card) {
  const existing = mcpServers.find((s) => s.preset === 'mcp-filesystem');
  const box = document.createElement('div');
  box.className = 'provider-box' + (existing ? ' active' : '');
  box.innerHTML = '<div class="provider-head">' + icon('folder', 18) + '<b>Filesystem (MCP)</b>' +
    '<span class="badge' + (existing ? ' ok' : '') + '">' + (existing ? 'Added' : 'Preset MCP') + '</span><span class="spacer"></span></div>' +
    '<p class="model-blurb">The official MCP filesystem server for one folder you pick. Uses npx, which downloads the server on first run (internet needed once, Node.js required). ' +
    'MindLoom\'s built-in Filesystem connector already covers Documents/Downloads/Desktop without any download.</p>' +
    '<div class="field"><label>Folder</label><div class="inline-form">' +
    '<input type="text" data-folder readonly placeholder="Pick a folder">' +
    '<button class="ghost-btn" data-pick type="button">Pick folder</button></div></div>' +
    '<div class="onboard-actions"><button class="primary-btn" data-connect type="button">' + (existing ? 'Update folder' : 'Connect filesystem MCP') + '</button>' +
    '<button class="ghost-btn" data-test type="button">Test connection</button>' +
    (existing ? '<button class="ghost-btn danger" data-remove type="button">Remove</button>' : '') +
    '</div><div class="hint" data-result></div>';
  const folderInput = box.querySelector('[data-folder]');
  if (existing && existing.args && existing.args.length) folderInput.value = existing.args[existing.args.length - 1];
  const resultEl = box.querySelector('[data-result]');
  const buildServer = () => {
    const preset = filesystemPresetCommand(folderInput.value);
    if (!preset.available) return null;
    return {
      id: existing ? existing.id : 'mcp-filesystem', name: 'Filesystem (MCP)', type: 'stdio',
      command: preset.command, args: preset.args, env: {}, url: '', authToken: '',
      enabled: existing ? existing.enabled : true,
      confirmEvery: existing ? existing.confirmEvery : true,
      preset: 'mcp-filesystem'
    };
  };
  box.querySelector('[data-pick]').onclick = async () => {
    const res = await api.agentPickFolder().catch(() => null);
    if (res && res.ok && res.path) folderInput.value = res.path;
  };
  box.querySelector('[data-connect]').onclick = () => {
    const server = buildServer();
    if (!server) { toast('Pick a folder first.'); return; }
    const idx = mcpServers.findIndex((s) => s.preset === 'mcp-filesystem');
    if (idx >= 0) mcpServers[idx] = server; else mcpServers.push(server);
    delete mcpToolsCache[server.id];
    saveMcpServers();
    renderSettings();
    toast('Filesystem MCP saved. Test it to download and check the server.', 'success');
  };
  box.querySelector('[data-test]').onclick = async () => {
    const server = buildServer();
    if (!server) { toast('Pick a folder first.'); return; }
    resultEl.textContent = 'Testing — npx may download the server first, this can take a moment…';
    const res = await api.mcpListTools(server).catch((e) => ({ ok: false, error: String(e) }));
    resultEl.textContent = res.ok
      ? 'Connected. ' + res.tools.length + ' tool(s): ' + res.tools.map((t) => t.name).join(', ')
      : 'Not connected: ' + res.error;
    if (res.ok) mcpToolsCache[server.id] = res.tools;
  };
  const removeBtn = box.querySelector('[data-remove]');
  if (removeBtn) removeBtn.onclick = () => {
    api.mcpStop(existing.id).catch(() => {});
    mcpServers = mcpServers.filter((s) => s.preset !== 'mcp-filesystem');
    saveMcpServers();
    renderSettings();
  };
  if (existing) {
    box.querySelector('.provider-head').appendChild(connectorSwitch(existing.enabled, (v) => {
      existing.enabled = v;
      saveMcpServers();
      if (!v) api.mcpStop(existing.id).catch(() => {});
    }, 'Enable filesystem MCP tools'));
  }
  card.appendChild(box);
}
// Custom MCP servers list + editor.
function renderMcpServers(card, onlyServerId) {
  const head = document.createElement('div');
  head.className = 'field';
  head.innerHTML = '<label>Custom MCP servers</label>' +
    '<div class="hint">Model Context Protocol servers you add yourself (stdio command or HTTP URL). Their tools appear in Agent mode, namespaced by server. Confirm-every-call is on by default for custom servers.</div>';
  card.appendChild(head);
  for (const server of mcpServers.filter((s) => !s.preset && (!onlyServerId || s.id === onlyServerId))) {
    const box = document.createElement('div');
    box.className = 'provider-box' + (server.enabled ? ' active' : '');
    const tools = mcpToolsCache[server.id];
    box.innerHTML = '<div class="provider-head">' + icon('plug', 18) + '<b></b>' +
      '<span class="badge">' + (server.type === 'http' ? 'HTTP MCP' : 'Stdio MCP') + '</span>' +
      '<span class="badge' + (tools ? ' ok' : '') + '">' + (tools ? tools.length + ' tools' : 'Not tested') + '</span>' +
      '<span class="spacer"></span></div>' +
      '<p class="model-blurb"></p>' +
      '<div class="onboard-actions">' +
      '<button class="ghost-btn" data-test type="button">Test / discover tools</button>' +
      '<button class="ghost-btn" data-restart type="button">Restart</button>' +
      '<button class="ghost-btn" data-edit type="button">Edit</button>' +
      '<button class="ghost-btn danger" data-remove type="button">Remove</button></div>' +
      '<div class="hint" data-result>' + (tools ? 'Tools: ' + escapeHtml(tools.map((t) => t.name).join(', ')) : '') + '</div>';
    box.querySelector('b').textContent = server.name;
    box.querySelector('.model-blurb').textContent = server.type === 'http'
      ? server.url
      : [server.command, ...(server.args || [])].join(' ');
    box.querySelector('.provider-head').appendChild(connectorSwitch(server.enabled, (v) => {
      server.enabled = v;
      saveMcpServers();
      if (!v) api.mcpStop(server.id).catch(() => {});
      renderSettings();
    }, 'Enable ' + server.name));
    const resultEl = box.querySelector('[data-result]');
    const test = async (restart) => {
      resultEl.textContent = restart ? 'Restarting…' : 'Testing…';
      const res = await (restart ? api.mcpRestart(server) : api.mcpListTools(server))
        .catch((e) => ({ ok: false, error: String(e) }));
      if (res.ok) {
        mcpToolsCache[server.id] = res.tools;
        resultEl.textContent = 'Connected. ' + res.tools.length + ' tool(s): ' + res.tools.map((t) => t.name).join(', ');
        toast(server.name + ': ' + res.tools.length + ' tools discovered.', 'success');
      } else {
        resultEl.textContent = 'Not connected: ' + res.error;
        toast(server.name + ' failed: ' + res.error, 'error');
      }
    };
    box.querySelector('[data-test]').onclick = () => test(false);
    box.querySelector('[data-restart]').onclick = () => test(true);
    box.querySelector('[data-edit]').onclick = () => editMcpServer(server);
    box.querySelector('[data-remove]').onclick = () => {
      api.mcpStop(server.id).catch(() => {});
      mcpServers = mcpServers.filter((s) => s.id !== server.id);
      delete mcpToolsCache[server.id];
      saveMcpServers();
      renderSettings();
      toast('MCP server removed.', 'success');
    };
    const confirmRow = document.createElement('div');
    confirmRow.appendChild(switchRow('Confirm every tool call', 'Ask before each tool from this server. Off still asks for tools that look mutating (create/edit/delete/send/run…).', server.confirmEvery, (v) => {
      server.confirmEvery = v;
      saveMcpServers();
    }));
    box.appendChild(confirmRow);
    card.appendChild(box);
  }
  if (onlyServerId) return;
  const addRow = document.createElement('div');
  addRow.className = 'onboard-actions';
  addRow.innerHTML = '<button class="primary-btn" type="button">' + icon('plus', 16) + 'Add custom MCP server</button>';
  addRow.querySelector('button').onclick = () => editMcpServer(null);
  card.appendChild(addRow);
}
function editMcpServer(existing) {
  const draft = existing ? JSON.parse(JSON.stringify(existing)) : {
    id: 'mcp-' + uid(), name: '', type: 'stdio', command: '', args: [], env: {},
    url: '', authToken: '', enabled: true, confirmEvery: true, preset: ''
  };
  const root = $('#modal-root');
  root.innerHTML = '';
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  const envText = Object.entries(draft.env || {})
    .map(([k, v]) => k + '=' + (/key|token|secret|password/i.test(k) ? '••••••' : v)).join('\n');
  backdrop.innerHTML = '<div class="modal wide" role="dialog" aria-modal="true"><h3>' + (existing ? 'Edit MCP server' : 'Add MCP server') + '</h3>' +
    '<p>Only add servers you trust — a stdio server runs a command on this computer with your permissions.</p>' +
    '<div class="field"><label>Name</label><input type="text" data-name maxlength="80" placeholder="e.g. My tools"></div>' +
    '<div class="field"><label>Type</label><select data-type><option value="stdio">Stdio command</option><option value="http">HTTP URL</option></select></div>' +
    '<div data-stdio><div class="field"><label>Command</label><input type="text" data-command spellcheck="false" placeholder="e.g. npx"></div>' +
    '<div class="field"><label>Arguments (one per line)</label><textarea data-args rows="3" spellcheck="false" placeholder="-y&#10;@modelcontextprotocol/server-filesystem&#10;C:\\Users\\you\\Documents"></textarea></div>' +
    '<div class="field"><label>Environment (KEY=value, one per line)</label><textarea data-env rows="2" spellcheck="false"></textarea>' +
    '<div class="hint">Secret values are masked when you reopen this editor; retype a line to change it, leave the mask to keep it.</div></div></div>' +
    '<div data-http hidden><div class="field"><label>Server URL</label><input type="text" data-url spellcheck="false" placeholder="https://example.com/mcp"></div>' +
    '<div class="field"><label>Auth token (optional)</label><input type="password" data-auth autocomplete="off"></div></div>' +
    '<div class="modal-actions"><button class="ghost-btn" data-cancel type="button">Cancel</button>' +
    '<button class="primary-btn" data-ok type="button">' + (existing ? 'Save server' : 'Add server') + '</button></div></div>';
  const q = (s) => backdrop.querySelector(s);
  q('[data-name]').value = draft.name;
  q('[data-type]').value = draft.type;
  q('[data-command]').value = draft.command;
  q('[data-args]').value = (draft.args || []).join('\n');
  q('[data-env]').value = envText;
  q('[data-url]').value = draft.url;
  q('[data-auth]').value = draft.authToken;
  const syncType = () => {
    const http = q('[data-type]').value === 'http';
    q('[data-stdio]').hidden = http;
    q('[data-http]').hidden = !http;
  };
  q('[data-type]').onchange = syncType;
  syncType();
  q('[data-cancel]').onclick = closeModal;
  q('[data-ok]').onclick = () => {
    draft.name = q('[data-name]').value.trim() || 'MCP server';
    draft.type = q('[data-type]').value;
    draft.command = q('[data-command]').value.trim();
    draft.args = q('[data-args]').value.split('\n').map((s) => s.trim()).filter(Boolean);
    const env = {};
    for (const line of q('[data-env]').value.split('\n')) {
      const idx = line.indexOf('=');
      if (idx < 1) continue;
      const key = line.slice(0, idx).trim();
      let value = line.slice(idx + 1).trim();
      if (value === '••••••' && draft.env && draft.env[key]) value = draft.env[key];
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) env[key] = value;
    }
    draft.env = env;
    draft.url = q('[data-url]').value.trim();
    draft.authToken = q('[data-auth]').value.trim();
    if (draft.type === 'stdio' && !draft.command) { toast('Type the server command first.'); return; }
    if (draft.type === 'http' && !/^https?:\/\//.test(draft.url)) { toast('Type a valid http(s) server URL.'); return; }
    if (existing) {
      const idx = mcpServers.findIndex((s) => s.id === existing.id);
      if (idx >= 0) mcpServers[idx] = draft;
      api.mcpStop(draft.id).catch(() => {});
    } else {
      mcpServers.push(draft);
    }
    delete mcpToolsCache[draft.id];
    saveMcpServers();
    closeModal();
    renderSettings();
    toast('MCP server saved. Press Test / discover tools to check it.', 'success');
  };
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) closeModal(); });
  root.appendChild(backdrop);
}

// ---------- init ----------
async function init() {
  applyAppearance();
  wireUi();
  renderToggles();
  renderModeSwitch();
  renderChatList();
  renderAgentBar();
  renderProviderPicker();
  tabStore = pruneTabs(tabStore, chats.map((c) => c.id));
  const restoredTab = tabStore.tabs.find((t) => t.id === tabStore.activeTabId);
  if (restoredTab) activeChatId = restoredTab.chatId;
  else if (chats.length) {
    activeChatId = sortedChats()[0].id;
    tabStore = openTabOp(tabStore, activeChatId, uid);
  }
  saveTabStore();
  renderChatList();
  renderMessages();
  renderActiveSkills();
  renderStatusPill();
  try {
    appInfo = await api.info();
    if (appInfo.defaultHost && !localStorage.getItem(LS_SETTINGS)) {
      settings.ollamaHost = appInfo.defaultHost;
    }
  } catch { /* keep defaults */ }
  await refreshStatus();
  if (settings.autoCheckUpdates) setTimeout(() => checkForUpdates(false), 2500);
  $('#composer-input').focus();
}
// Small hook used by the automated smoke test (read-only state + actions already in the UI).
window.__mindloom = {
  state: () => ({
    ollama: ollama.state, models: installedNames(), currentModel, chats: chats.length, settings,
    agentMode, memories: memories.length, projects: projects.length,
    mcpServers: mcpServers.map((s) => s.name), browserOpen: browserPanelOpen,
    artifactOpen: !!artifactPanel, tabs: tabStore.tabs.length, activeChatId,
    caps: currentCaps(), gates: currentGates(), selection: { provider: currentSelection().provider.id, model: currentSelection().model },
    draft: $('#composer-input').value, attachments: attachments.length, streaming: !!streaming, effort: currentEffort()
  }),
  send: (text) => { $('#composer-input').value = text; return sendMessage(); },
  showView,
  refreshStatus,
  setProvider: (id, cfg) => { if (cfg) saveProviderConfig(id, cfg); setActiveProvider(id); },
  setAgentMode: (on) => setAgentMode(on),
  setSettings: (patch) => { updateSettings(patch); renderModeSwitch(); renderAgentBar(); renderToggles(); },
  openBrowser: (url) => openBrowserPanel(url),
  addMcpServer: (server) => { mcpServers.push(server); saveMcpServers(); },
  addProject: (proj) => { projects.push(proj); saveProjects(); renderProjects(); renderChatList(); },
  newChatInProject,
  toolNames: async () => (await collectToolDefinitions()).map((d) => d.function.name),
  tabs: () => JSON.parse(JSON.stringify(tabStore)),
  skills: () => ({ store: JSON.parse(JSON.stringify(skillsStore)), active: chatSkillIds(activeChat()) }),
  builtin: () => ({ store: JSON.parse(JSON.stringify(builtinStore)), probe: builtinProbe }),
  openSettingsSection: (id) => { settingsSection = id; showView('settings'); },
  openConnector: (entryId) => openConnectorDetail(entryId, updateSettings),
  connectorEntries: () => connectorEntries().map((e) => e.id),
  resetBuiltinProbe: () => { builtinProbe = null; builtinCacheChecked = false; }
};
init();
