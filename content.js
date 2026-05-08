// ── State ──────────────────────────────────────────────────────────────────
let currentUrl = location.href;
const injectedBars = new WeakSet();

// ── Storage helpers ────────────────────────────────────────────────────────
function storageGet(keys) {
  return new Promise(resolve =>
    chrome.runtime.sendMessage({ action: 'storageGet', keys }, res => resolve(res?.data || {}))
  );
}
function storageSet(data) {
  return new Promise(resolve =>
    chrome.runtime.sendMessage({ action: 'storageSet', data }, () => resolve())
  );
}
function storageRemove(keys) {
  return new Promise(resolve =>
    chrome.runtime.sendMessage({ action: 'storageRemove', keys }, () => resolve())
  );
}

// ── DOM helpers ────────────────────────────────────────────────────────────

// Per-message action bar — the row with copy/thumbs/retry under each AI reply
// Identified by the stable aria-label (NOT wiggle-controls-actions which is the Share bar)
function getMessageActionBars() {
  return Array.from(document.querySelectorAll('div[role="group"][aria-label="Message actions"]'));
}

// The AI message container has data-is-streaming attribute
function getMessageContainer(actionBar) {
  let el = actionBar.parentElement;
  while (el) {
    if (el.hasAttribute('data-is-streaming')) return el;
    el = el.parentElement;
  }
  // Fallback: 4 levels up from action bar
  el = actionBar;
  for (let i = 0; i < 4; i++) el = el.parentElement || el;
  return el;
}

function getHumanTurns() {
  return Array.from(document.querySelectorAll('[data-testid="user-message"]'));
}

function getInputBox() {
  const chatInput = document.querySelector('[data-testid="chat-input"]');
  if (chatInput) {
    const ce = chatInput.querySelector('div[contenteditable="true"]');
    if (ce) return ce;
  }
  return document.querySelector('div[contenteditable="true"]');
}

function getSendButton() {
  return (
    document.querySelector('[data-testid="send-button"]') ||
    document.querySelector('button[aria-label="Send message"]') ||
    document.querySelector('button[type="submit"]')
  );
}

// ── Entry point ────────────────────────────────────────────────────────────
console.log('[LLMFork] content.js loaded on', location.href);
init();

function init() {
  injectAllForkButtons();
  observeMessages();
  observeRouteChanges();
  checkForPendingFork();
  trackFirstUserMessage();
}

// ── SPA route change detection ──────────────────────────────────────────────
function observeRouteChanges() {
  const observer = new MutationObserver(() => {
    if (location.href !== currentUrl) {
      currentUrl = location.href;
      setTimeout(() => {
        injectAllForkButtons();
        renderForkReturnIcons();
        checkForPendingFork();
        trackFirstUserMessage();
      }, 900);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

// ── Message observation ─────────────────────────────────────────────────────
function observeMessages() {
  const observer = new MutationObserver(() => injectAllForkButtons());
  observer.observe(document.body, { childList: true, subtree: true });
}

// ── Inject Fork buttons ──────────────────────────────────────────────────────
function injectAllForkButtons() {
  getMessageActionBars().forEach((bar, idx) => {
    if (injectedBars.has(bar)) return;
    injectedBars.add(bar);

    const btn = document.createElement('button');
    btn.className = 'llmfork-fork-btn';
    btn.title = 'Fork conversation from here';
    btn.innerHTML = '&#9906; Fork';
    btn.addEventListener('click', e => { e.stopPropagation(); handleForkClick(btn, bar, idx); });

    bar.appendChild(btn);
    console.log('[LLMFork] injected Fork button into message action bar #', idx);
  });
}

// ── Scrape messages up to a given action bar ─────────────────────────────────
function scrapeMessagesUpTo(targetBar) {
  const targetContainer = getMessageContainer(targetBar);

  const humanEls = getHumanTurns().map(el => ({ role: 'User', el }));
  const aiBars = getMessageActionBars();
  const aiEls = aiBars.map(bar => ({ role: 'Assistant', el: getMessageContainer(bar) }));

  const all = [...humanEls, ...aiEls].sort((a, b) =>
    a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
  );

  let cutoff = all.length - 1;
  all.forEach(({ el }, i) => { if (el === targetContainer) cutoff = i; });

  return all.slice(0, cutoff + 1)
    .map(({ role, el }) => ({ role, text: el.innerText.trim() }))
    .filter(m => m.text);
}

// ── Fork click handler ───────────────────────────────────────────────────────
function handleForkClick(btn, bar, barIdx) {
  const messages = scrapeMessagesUpTo(bar);
  const briefing = buildBriefingMessage(messages);
  const forkId = 'fork_' + Date.now();

  const pendingFork = {
    forkId,
    messages: briefing,
    sourceChatUrl: location.href,
    forkPointBarIndex: barIdx
  };

  console.log('[LLMFork] Fork clicked, idx=', barIdx, 'messages scraped=', messages.length);
  showPopover(btn, forkId, pendingFork);
}

function buildBriefingMessage(messages) {
  const lines = messages.map(m => `${m.role}: ${m.text}`).join('\n');
  return (
    'The following is the context from a previous conversation.\n' +
    'Read it carefully and reply only with "Context received." — nothing else.\n\n' +
    `---\n${lines}\n---`
  );
}

// ── Popover ──────────────────────────────────────────────────────────────────
function showPopover(anchorBtn, forkId, pendingFork) {
  removePopover();

  const pop = document.createElement('div');
  pop.id = 'llmfork-popover';
  pop.innerHTML = `
    <span class="llmfork-pop-title">&#9906; Fork ready</span>
    <button id="llmfork-open-btn">Open Fork</button>
    <button id="llmfork-cancel-btn">Cancel</button>
  `;
  document.body.appendChild(pop);

  const rect = anchorBtn.getBoundingClientRect();
  pop.style.top = (window.scrollY + rect.bottom + 8) + 'px';
  pop.style.left = (window.scrollX + rect.left) + 'px';

  document.getElementById('llmfork-open-btn').addEventListener('click', () => {
    removePopover();
    console.log('[LLMFork] Sending openFork message to background');
    chrome.runtime.sendMessage({ action: 'openFork', forkId, pendingFork }, res => {
      console.log('[LLMFork] openFork response:', res);
    });
  });

  document.getElementById('llmfork-cancel-btn').addEventListener('click', removePopover);
  setTimeout(() => document.addEventListener('click', removePopoverOnOutsideClick), 50);
}

function removePopoverOnOutsideClick(e) {
  const pop = document.getElementById('llmfork-popover');
  if (pop && !pop.contains(e.target)) {
    removePopover();
    document.removeEventListener('click', removePopoverOnOutsideClick);
  }
}
function removePopover() {
  document.getElementById('llmfork-popover')?.remove();
  document.removeEventListener('click', removePopoverOnOutsideClick);
}

// ── Fork landing page: auto-type briefing ────────────────────────────────────
async function checkForPendingFork() {
  if (!location.href.includes('/new') && !location.href.endsWith('claude.ai/')) return;

  const data = await storageGet('pendingFork');
  if (!data.pendingFork) return;

  const { forkId, messages, sourceChatUrl, forkPointBarIndex } = data.pendingFork;
  console.log('[LLMFork] Found pendingFork, auto-typing briefing...');

  try {
    await waitForInput();
    await typeAndSendBriefing(messages);
    await storageRemove('pendingFork');
    waitForContextReceivedAndSave(forkId, sourceChatUrl, forkPointBarIndex);
  } catch (e) {
    console.warn('[LLMFork] checkForPendingFork error:', e);
  }
}

function waitForInput(timeout = 10000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const iv = setInterval(() => {
      const input = getInputBox();
      if (input) { clearInterval(iv); resolve(input); }
      else if (Date.now() - start > timeout) { clearInterval(iv); reject(new Error('No input box')); }
    }, 200);
  });
}

async function typeAndSendBriefing(text) {
  const input = getInputBox();
  if (!input) return;
  input.focus();
  document.execCommand('selectAll', false, null);
  document.execCommand('insertText', false, text);
  await new Promise(r => setTimeout(r, 400));
  const sendBtn = getSendButton();
  if (sendBtn) sendBtn.click();
  else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}

function waitForContextReceivedAndSave(forkId, sourceChatUrl, forkPointBarIndex) {
  const maxWait = 30000;
  const start = Date.now();

  const observer = new MutationObserver(async () => {
    const bars = getMessageActionBars();
    if (bars.length === 0) return;
    const lastContainer = getMessageContainer(bars[bars.length - 1]);
    const text = lastContainer.innerText.trim().toLowerCase();

    if (text.includes('context received')) {
      observer.disconnect();
      const forkedChatUrl = location.href.includes('/chat/') ? location.href : null;
      await saveForkRecord({ forkId, sourceChatUrl, forkPointBarIndex, forkedChatUrl, firstUserMessage: null, createdAt: Date.now() });
      getInputBox()?.focus();
    }
    if (Date.now() - start > maxWait) observer.disconnect();
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

async function saveForkRecord(record) {
  const data = await storageGet('forks');
  const forks = data.forks || {};
  if (!forks[record.sourceChatUrl]) forks[record.sourceChatUrl] = [];
  if (!forks[record.sourceChatUrl].find(f => f.forkId === record.forkId)) {
    forks[record.sourceChatUrl].push(record);
  }
  await storageSet({ forks });
}

// ── Fork return icons ────────────────────────────────────────────────────────
async function renderForkReturnIcons() {
  const data = await storageGet('forks');
  const forks = data.forks || {};
  const currentForks = forks[location.href] || [];
  if (currentForks.length === 0) return;

  const byIndex = {};
  currentForks.forEach(f => {
    if (!byIndex[f.forkPointBarIndex]) byIndex[f.forkPointBarIndex] = [];
    byIndex[f.forkPointBarIndex].push(f);
  });

  const bars = getMessageActionBars();
  for (const [idx, group] of Object.entries(byIndex)) {
    const bar = bars[parseInt(idx)];
    if (!bar) continue;
    bar.querySelector('.llmfork-badge')?.remove();

    const badge = document.createElement('button');
    badge.className = 'llmfork-badge';
    badge.innerHTML = `&#9906; ${group.length}`;
    badge.title = group.length === 1 ? (group[0].firstUserMessage || 'Go to fork') : `${group.length} forks`;
    badge.addEventListener('click', e => {
      e.stopPropagation();
      if (group.length === 1) navigateToFork(group[0].forkedChatUrl);
      else showForkDropdown(badge, group);
    });
    bar.appendChild(badge);
  }
}

function navigateToFork(url) {
  if (url) chrome.runtime.sendMessage({ action: 'goToFork', url });
}

function showForkDropdown(anchor, group) {
  document.querySelector('.llmfork-dropdown')?.remove();
  const drop = document.createElement('div');
  drop.className = 'llmfork-dropdown';
  group.forEach((fork, i) => {
    const item = document.createElement('button');
    item.className = 'llmfork-dropdown-item';
    item.textContent = fork.firstUserMessage || `Fork ${i + 1}`;
    item.addEventListener('click', () => { drop.remove(); navigateToFork(fork.forkedChatUrl); });
    drop.appendChild(item);
  });
  document.body.appendChild(drop);
  const rect = anchor.getBoundingClientRect();
  drop.style.top = (window.scrollY + rect.bottom + 4) + 'px';
  drop.style.left = (window.scrollX + rect.left) + 'px';
  setTimeout(() => document.addEventListener('click', () => drop.remove(), { once: true }), 50);
}

// ── Track first user message in forked chat ───────────────────────────────────
async function trackFirstUserMessage() {
  const data = await storageGet('forks');
  const forks = data.forks || {};
  for (const sourceUrl in forks) {
    const entry = forks[sourceUrl].find(f => f.forkedChatUrl === location.href && !f.firstUserMessage);
    if (!entry) continue;
    const observer = new MutationObserver(async () => {
      const humanTurns = getHumanTurns();
      if (humanTurns.length >= 2) {
        observer.disconnect();
        entry.firstUserMessage = humanTurns[1].innerText.trim().slice(0, 80);
        await storageSet({ forks });
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    break;
  }
}
