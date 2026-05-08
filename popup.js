const listEl = document.getElementById('list');
const clearBtn = document.getElementById('clear-btn');

async function render() {
  const data = await chrome.storage.local.get('forks');
  const forks = data.forks || {};

  listEl.innerHTML = '';

  const sources = Object.keys(forks);
  if (sources.length === 0) {
    listEl.innerHTML = '<p class="empty">No forks yet.<br>Click ⑂ Fork on any Claude reply to branch the conversation.</p>';
    return;
  }

  for (const sourceUrl of sources) {
    const group = forks[sourceUrl];
    if (!group || group.length === 0) continue;

    const groupEl = document.createElement('div');
    groupEl.className = 'source-group';

    const label = document.createElement('div');
    label.className = 'source-label';
    label.textContent = sourceUrl.replace('https://claude.ai/chat/', 'Chat: ');
    groupEl.appendChild(label);

    for (const fork of group) {
      const item = document.createElement('div');
      item.className = 'fork-item';
      item.title = fork.forkedChatUrl || 'URL not yet captured';

      const icon = document.createElement('div');
      icon.className = 'fork-icon';
      icon.textContent = '⑂';

      const info = document.createElement('div');
      info.className = 'fork-info';

      const msg = document.createElement('div');
      msg.className = 'fork-msg';
      msg.textContent = fork.firstUserMessage || '(no message yet)';

      const date = document.createElement('div');
      date.className = 'fork-date';
      date.textContent = fork.createdAt ? new Date(fork.createdAt).toLocaleString() : '';

      info.appendChild(msg);
      info.appendChild(date);
      item.appendChild(icon);
      item.appendChild(info);
      groupEl.appendChild(item);

      item.addEventListener('click', () => {
        if (fork.forkedChatUrl) {
          chrome.tabs.create({ url: fork.forkedChatUrl });
        }
      });
    }

    listEl.appendChild(groupEl);
  }
}

clearBtn.addEventListener('click', async () => {
  await chrome.storage.local.remove('forks');
  render();
});

render();
