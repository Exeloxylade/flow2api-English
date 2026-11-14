document.getElementById('connect').addEventListener('click', async () => {
  const button = document.getElementById('connect');
  const status = document.getElementById('status');
  button.disabled = true;
  status.setAttribute('role', 'status');
  status.textContent = 'Verifying your account with local Flow2API. Keep this popup open…';
  try {
    const account = await flowConnector.connect(document.getElementById('code').value);
    document.getElementById('code').value = '';
    status.textContent = `${account.email} is connected. Keep this signed-in Flow studio tab open while using Bang Story or Flow2API.`;
    void refreshAccounts();
  } catch (error) {
    status.setAttribute('role', 'alert');
    // Network and extension API errors can contain request details; show only our fixed messages.
    status.textContent = error instanceof FlowConnectorError ? error.message : 'Could not connect to local Flow2API. Keep the app running, check extension permissions, and create a fresh pairing code.';
  } finally { button.disabled = false; }
});


// Saved accounts: live status, one-click "open & connect all", and forget.
const accountsBox = document.getElementById('accounts');
function drawAccounts(list) {
  accountsBox.replaceChildren();
  if (!Array.isArray(list) || !list.length) { accountsBox.textContent = 'No saved accounts yet. Connect one below.'; return; }
  for (const a of list) {
    const row = document.createElement('div');
    row.className = 'acct';
    const dot = document.createElement('span');
    dot.className = 'dot ' + (a.ready ? 'on' : a.connected ? 'waiting' : 'off');
    dot.title = a.ready ? 'Flow studio loaded and connected' : a.connected ? 'Connector connected, but the Flow studio is not loaded' : 'App disconnected';
    const name = document.createElement('span');
    name.className = 'email';
    name.textContent = `${a.email} · port ${a.port}`;
    const state = document.createElement('small');
    state.className = 'account-state';
    state.textContent = a.ready ? 'Connected · Flow studio ready' : a.connected ? 'Connected · studio not ready' : 'Disconnected from app';
    name.appendChild(state);
    const forget = document.createElement('button');
    forget.className = 'link';
    forget.textContent = 'Forget';
    forget.title = 'Remove this saved connection from the extension';
    forget.addEventListener('click', async () => drawAccounts(await chrome.runtime.sendMessage({type: 'flow_bridge_forget', key: a.key})));
    row.append(dot, name, forget);
    accountsBox.appendChild(row);
  }
}
let refreshingAccounts = false;
async function refreshAccounts() {
  if (refreshingAccounts) return;
  refreshingAccounts = true;
  try {
    const list = await chrome.runtime.sendMessage({type: 'flow_bridge_status'});
    if (!Array.isArray(list)) throw new Error('Status unavailable');
    drawAccounts(list);
  } catch {
    accountsBox.textContent = 'Connector status unavailable. Retrying…';
  } finally { refreshingAccounts = false; }
}
const accountsTimer = setInterval(refreshAccounts, 2000);
window.addEventListener('unload', () => clearInterval(accountsTimer), {once: true});
document.getElementById('all').addEventListener('click', async () => {
  const button = document.getElementById('all');
  const status = document.getElementById('status');
  button.disabled = true;
  status.removeAttribute('role');
  status.textContent = 'Opening and connecting your saved accounts…';
  try {
    const result = await chrome.runtime.sendMessage({type: 'flow_bridge_open_all'});
    if (!result) throw new Error();
    drawAccounts(result.accounts);
    const live = result.accounts.filter(a => a.ready).length;
    status.textContent = `${live} of ${result.accounts.length} Flow studios loaded and connected${result.opened.length ? `; opened ${result.opened.length} tab(s)` : ''}.` + (live < result.accounts.length ? ' Sign in on any tab that asks, keep the app running, and press again.' : ' Use Check accounts in the app to verify requests.');
  } catch {
    status.setAttribute('role', 'alert');
    status.textContent = 'Could not reconnect. Keep the app running and try again.';
  } finally { button.disabled = false; }
});
chrome.commands?.getAll?.(commands => {
  const c = (commands || []).find(x => x.name === 'open-and-connect-all');
  if (c) document.getElementById('shortcut').textContent = c.shortcut || 'not set (edge://extensions/shortcuts)';
});
void refreshAccounts();
