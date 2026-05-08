// Tracks tabs opened for forks: tabId -> forkId
const forkTabs = {};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'openFork') {
    openForkTab(message.forkId, message.pendingFork).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (message.action === 'goToFork') {
    navigateToFork(message.url).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (message.action === 'storageGet') {
    chrome.storage.local.get(message.keys).then(data => sendResponse({ data }));
    return true;
  }
  if (message.action === 'storageSet') {
    chrome.storage.local.set(message.data).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (message.action === 'storageRemove') {
    chrome.storage.local.remove(message.keys).then(() => sendResponse({ ok: true }));
    return true;
  }
});

async function openForkTab(forkId, pendingFork) {
  // Save pendingFork to storage so the new tab's content script can read it
  await chrome.storage.local.set({ pendingFork });
  const tab = await chrome.tabs.create({ url: 'https://claude.ai/new', active: true });
  forkTabs[tab.id] = forkId;
}

// When a fork tab navigates from /new to /chat/<id>, save the URL into the fork record
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!forkTabs[tabId]) return;
  if (changeInfo.status !== 'complete') return;
  if (!tab.url || !tab.url.includes('/chat/')) return;

  const forkId = forkTabs[tabId];
  delete forkTabs[tabId];

  const data = await chrome.storage.local.get('forks');
  const forks = data.forks || {};
  for (const sourceUrl in forks) {
    const entry = forks[sourceUrl].find(f => f.forkId === forkId);
    if (entry) {
      entry.forkedChatUrl = tab.url;
      await chrome.storage.local.set({ forks });
      break;
    }
  }
});

async function navigateToFork(url) {
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find(t => t.url === url);
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url, active: true });
  }
}
