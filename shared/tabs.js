(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Chat tabs across the top, like browser tabs. A tab points at a chat;
  // pinned tabs are compact and stay first; groups have a name + colour and
  // can collapse. All operations are pure so they are unit-testable.
  const TAB_GROUP_COLORS = ['violet', 'blue', 'teal', 'green', 'amber', 'rose'];
  function cleanId(v) { return typeof v === 'string' && v ? v.slice(0, 80) : ''; }
  function validateTabStore(raw) {
    const out = { tabs: [], groups: [], activeTabId: '' };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    const groupIds = new Set();
    if (Array.isArray(raw.groups)) {
      for (const g of raw.groups.slice(0, 30)) {
        if (!g || typeof g !== 'object') continue;
        const id = cleanId(g.id);
        if (!id || groupIds.has(id)) continue;
        groupIds.add(id);
        out.groups.push({
          id,
          name: typeof g.name === 'string' && g.name.trim() ? g.name.trim().slice(0, 40) : 'Group',
          color: TAB_GROUP_COLORS.includes(g.color) ? g.color : 'violet',
          collapsed: g.collapsed === true
        });
      }
    }
    const seenChats = new Set();
    const seenTabs = new Set();
    if (Array.isArray(raw.tabs)) {
      for (const t of raw.tabs.slice(0, 100)) {
        if (!t || typeof t !== 'object') continue;
        const id = cleanId(t.id);
        const chatId = cleanId(t.chatId);
        if (!id || !chatId || seenTabs.has(id) || seenChats.has(chatId)) continue;
        seenTabs.add(id);
        seenChats.add(chatId);
        out.tabs.push({
          id, chatId,
          pinned: t.pinned === true,
          groupId: groupIds.has(t.groupId) ? t.groupId : ''
        });
      }
    }
    out.tabs = sortTabs(out.tabs);
    out.activeTabId = out.tabs.some((t) => t.id === raw.activeTabId) ? raw.activeTabId : (out.tabs[0] ? out.tabs[0].id : '');
    // Drop groups with no tabs left (except keep shape stable for UI edits).
    const used = new Set(out.tabs.map((t) => t.groupId).filter(Boolean));
    out.groups = out.groups.filter((g) => used.has(g.id));
    return out;
  }
  // Pinned first, stable order otherwise.
  function sortTabs(tabs) {
    return tabs.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  }
  function clone(store) { return validateTabStore(JSON.parse(JSON.stringify(store || {}))); }
  function tabForChat(store, chatId) { return store.tabs.find((t) => t.chatId === chatId) || null; }
  function activeTab(store) { return store.tabs.find((t) => t.id === store.activeTabId) || null; }

  function openTab(store, chatId, makeId) {
    const s = clone(store);
    const existing = tabForChat(s, chatId);
    if (existing) { s.activeTabId = existing.id; return s; }
    const tab = { id: makeId(), chatId, pinned: false, groupId: '' };
    s.tabs = sortTabs([...s.tabs, tab]);
    s.activeTabId = tab.id;
    return validateTabStore(s);
  }
  function closeTab(store, tabId) {
    const s = clone(store);
    const idx = s.tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) return s;
    const wasActive = s.activeTabId === tabId;
    s.tabs.splice(idx, 1);
    if (wasActive) {
      const next = s.tabs[Math.min(idx, s.tabs.length - 1)] || s.tabs[s.tabs.length - 1] || null;
      s.activeTabId = next ? next.id : '';
    }
    return validateTabStore(s);
  }
  function closeOtherTabs(store, tabId) {
    const s = clone(store);
    s.tabs = s.tabs.filter((t) => t.id === tabId || t.pinned);
    if (!s.tabs.some((t) => t.id === s.activeTabId)) s.activeTabId = tabId;
    return validateTabStore(s);
  }
  function setTabPinned(store, tabId, pinned) {
    const s = clone(store);
    const tab = s.tabs.find((t) => t.id === tabId);
    if (tab) { tab.pinned = !!pinned; s.tabs = sortTabs(s.tabs); }
    return validateTabStore(s);
  }
  function moveTab(store, tabId, targetTabId) {
    const s = clone(store);
    const from = s.tabs.findIndex((t) => t.id === tabId);
    const to = s.tabs.findIndex((t) => t.id === targetTabId);
    if (from < 0 || to < 0 || from === to) return s;
    // Pinned and unpinned zones stay separate.
    if (!!s.tabs[from].pinned !== !!s.tabs[to].pinned) return s;
    const [tab] = s.tabs.splice(from, 1);
    s.tabs.splice(to, 0, tab);
    return validateTabStore(s);
  }
  function createGroup(store, tabId, name, color, makeId) {
    const s = clone(store);
    const group = {
      id: makeId(),
      name: String(name || 'Group').trim().slice(0, 40) || 'Group',
      color: TAB_GROUP_COLORS.includes(color) ? color : 'violet',
      collapsed: false
    };
    s.groups.push(group);
    const tab = s.tabs.find((t) => t.id === tabId);
    if (tab) tab.groupId = group.id;
    return validateTabStore(s);
  }
  function assignTabToGroup(store, tabId, groupId) {
    const s = clone(store);
    const tab = s.tabs.find((t) => t.id === tabId);
    if (tab) tab.groupId = s.groups.some((g) => g.id === groupId) ? groupId : '';
    return validateTabStore(s);
  }
  function updateGroup(store, groupId, patch) {
    const s = clone(store);
    const group = s.groups.find((g) => g.id === groupId);
    if (group && patch) {
      if (typeof patch.name === 'string' && patch.name.trim()) group.name = patch.name.trim().slice(0, 40);
      if (TAB_GROUP_COLORS.includes(patch.color)) group.color = patch.color;
      if (typeof patch.collapsed === 'boolean') group.collapsed = patch.collapsed;
    }
    return validateTabStore(s);
  }
  function deleteGroup(store, groupId) {
    const s = clone(store);
    for (const t of s.tabs) if (t.groupId === groupId) t.groupId = '';
    s.groups = s.groups.filter((g) => g.id !== groupId);
    return validateTabStore(s);
  }
  // Remove tabs whose chat no longer exists.
  function pruneTabs(store, chatIds) {
    const keep = new Set(chatIds || []);
    const s = clone(store);
    s.tabs = s.tabs.filter((t) => keep.has(t.chatId));
    if (!s.tabs.some((t) => t.id === s.activeTabId)) {
      s.activeTabId = s.tabs.length ? s.tabs[s.tabs.length - 1].id : '';
    }
    return validateTabStore(s);
  }
  return {
    TAB_GROUP_COLORS, validateTabStore, sortTabs, tabForChat, activeTab,
    openTab, closeTab, closeOtherTabs, setTabPinned, moveTab,
    createGroup, assignTabToGroup, updateGroup, deleteGroup, pruneTabs
  };
});
