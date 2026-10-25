importScripts('page-bridge.js');

const connections = new Map();
let restoring = false;
const STUDIO = /^\/(projects|project\/[a-f0-9-]{36})(\/|$)/i;
// What a tab shows: its signed-in account, its address, and whether the studio is loaded
// (the same page data runFlowOperation needs; a start or sign-in page has no studio data).
const tabInfo = async id => {
  let timer;
  try {
    const [value] = await Promise.race([
      chrome.scripting.executeScript({target: {tabId: id}, world: 'MAIN', func: () => {
        if (location.origin !== 'https://flow.google.com') return null;
        const wiz = window.WIZ_global_data || {};
        const bl = wiz.cfb2h || /boq_labs-ai-sandbox-frontend_[A-Za-z0-9_.-]+/.test(document.documentElement.innerHTML);
        return {email: String(wiz.oPEP7c || '').trim().toLowerCase(), href: location.href, studio: Boolean(bl && wiz.FdrFJe && wiz.SNlM0e)};
      }}),
      new Promise(resolve => { timer = setTimeout(() => resolve([]), 2000); })
    ]);
    return value?.result || null;
  } catch { return null; }
  finally { clearTimeout(timer); }
};
const identityInTab = async id => (await tabInfo(id))?.email || '';

async function findAccountTab(binding) {
  const found = await searchAccountTab(binding);
  if (found) return found;
  // The browser may have put the Flow tab to sleep (memory saver / sleeping tabs). Wake it and look again.
  if (await wakeFlowTabs()) return searchAccountTab(binding);
  return null;
}

async function searchAccountTab(binding) {
  const candidates = [];
  const own = await tabInfo(binding.tab_id);
  if (own?.email === binding.email) candidates.push({id: binding.tab_id, info: own});
  const tabs = await chrome.tabs.query({url: 'https://flow.google.com/*'});
  tabs.sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)) || (b.lastAccessed || 0) - (a.lastAccessed || 0));
  for (const tab of tabs) {
    if (tab.id === binding.tab_id || tab.discarded) continue;
    const info = await tabInfo(tab.id);
    if (info?.email === binding.email) candidates.push({id: tab.id, info});
  }
  const ready = candidates.find(c => c.info.studio);
  if (ready) { void rememberStudio(binding, ready.info.href); return keepAwake(ready.id); }
  // The account's tab is on the start page, not the studio: send it to the studio and use it.
  if (candidates.length) return openStudioIn(candidates[0].id, binding);
  return null;
}

/** The studio address for an account: the last one it worked on, else the projects list. */
function studioUrl(binding) {
  try { const u = new URL(binding.studio_url || ''); if (u.origin === 'https://flow.google.com' && STUDIO.test(u.pathname)) return u.href; } catch { /* none saved */ }
  return `https://flow.google.com/projects?authuser=${encodeURIComponent(binding.email)}`;
}

async function rememberStudio(binding, href) {
  try {
    const u = new URL(href);
    if (!STUDIO.test(u.pathname)) return;
    const clean = u.origin + u.pathname + (u.searchParams.get('authuser') ? `?authuser=${encodeURIComponent(u.searchParams.get('authuser'))}` : '');
    if (binding.studio_url === clean) return;
    binding.studio_url = clean;
    const {flowBridgeAccounts = {}} = await chrome.storage.local.get('flowBridgeAccounts');
    const key = `${binding.port}:${binding.account_id}`;
    if (flowBridgeAccounts[key]) { flowBridgeAccounts[key].studio_url = clean; await chrome.storage.local.set({flowBridgeAccounts}); }
  } catch { /* only a hint for next time */ }
}

async function openStudioIn(tabId, binding) {
  try { await chrome.tabs.update(tabId, {url: studioUrl(binding)}); } catch { return null; }
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 800));
    const info = await tabInfo(tabId);
    if (info?.email === binding.email && info.studio) return keepAwake(tabId);
  }
  return null;
}

/** A paired tab must never be discarded by the browser to save memory. Returns the tab id. */
async function keepAwake(tabId) {
  try { await chrome.tabs.update(tabId, {autoDiscardable: false}); } catch { /* older browsers */ }
  return tabId;
}

/** Reload Flow tabs the browser discarded, and wait until they finish loading. Returns how many woke. */
async function wakeFlowTabs() {
  let tabs = [];
  try { tabs = await chrome.tabs.query({url: 'https://flow.google.com/*'}); } catch { return 0; }
  const sleeping = tabs.filter(t => t.discarded || t.status === 'unloaded');
  if (!sleeping.length) return 0;
  await Promise.allSettled(sleeping.map(t => chrome.tabs.reload(t.id)));
  const ids = new Set(sleeping.map(t => t.id));
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const now = await chrome.tabs.query({url: 'https://flow.google.com/*'}).catch(() => []);
    if (now.filter(t => ids.has(t.id)).every(t => t.status === 'complete' && !t.discarded)) break;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  await new Promise(resolve => setTimeout(resolve, 1500)); // the studio fills its page data after load
  return sleeping.length;
}

async function dispatchBoundRequest(binding, job) {
  if (job.email !== binding.email) return {success: false, error_code: 'account_mismatch'};
  let timer, executing = false, expired = false;
  const budget = Math.max(250, Math.min(115000, (Number(job.timeout_ms) || 120000) - 1000));
  try {
    return await Promise.race([
      (async () => {
        // A live websocket does not prove its original browser tab is still responsive.
        const tabId = await findAccountTab(binding);
        if (expired || !tabId) return {success: false, error_code: 'page_not_ready'};
        binding.tab_id = tabId;
        executing = true;
        const [value] = await chrome.scripting.executeScript({target: {tabId}, world: 'MAIN', func: runFlowOperation, args: [job]});
        return value?.result || {success: false, error_code: 'page_not_ready'};
      })(),
      new Promise(resolve => { timer = setTimeout(() => { expired = true; resolve({success: false, error_code: executing ? 'request_timeout' : 'page_not_ready'}); }, budget); })
    ]);
  } catch { return {success: false, error_code: executing ? 'request_timeout' : 'page_not_ready'}; }
  finally { expired = true; clearTimeout(timer); }
}

async function connectBinding(binding) {
  const key = `${binding.port}:${binding.account_id}`;
  if (connections.has(key)) return;
  const tabId = await findAccountTab(binding);
  if (!tabId) throw new Error('Flow tab unavailable');
  binding.tab_id = tabId;
  const socket = new WebSocket(`ws://127.0.0.1:${binding.port}/api/browser-session/ws`);
  connections.set(key, {socket, binding});
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.close(); reject(new Error('Bridge unavailable')); }, 8000);
    let heartbeat;
    socket.onopen = () => socket.send(JSON.stringify({account_id: binding.account_id, secret: binding.secret}));
    socket.onmessage = async event => {
      let job;
      try { job = JSON.parse(event.data); } catch { return; }
      if (job.type === 'ready') {
        clearTimeout(timer);
        heartbeat = setInterval(() => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({type: 'ping'})); }, 20000);
        void updateBadge();
        resolve(); return;
      }
      if (job.type !== 'request' || typeof job.req_id !== 'string') return;
      const result = await dispatchBoundRequest(binding, job);
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({...result, req_id: job.req_id}));
    };
    socket.onerror = () => { clearTimeout(timer); reject(new Error('Bridge unavailable')); };
    socket.onclose = () => {
      clearTimeout(timer); clearInterval(heartbeat);
      if (connections.get(key)?.socket === socket) { connections.delete(key); scheduleRetry(); }
      void updateBadge();
      reject(new Error('Bridge closed'));
    };
  });
}

async function restoreBindings() {
  if (restoring) return;
  restoring = true;
  try {
    const {flowBridgeAccounts = {}} = await chrome.storage.local.get('flowBridgeAccounts');
    // Old/deleted pairings and suspended tabs must not delay a valid account.
    const results = await Promise.allSettled(Object.values(flowBridgeAccounts).map(connectBinding));
    const missing = results.filter(r => r.status === 'rejected').length;
    if (missing) scheduleRetry(); else retryDelay = 2000;
  } finally { restoring = false; void updateBadge(); }
}

// Fast reconnect: when the local server restarts (the app was reopened), try again after 2 s,
// then back off to 30 s. The alarm below is only the backstop if the worker was asleep.
let retryDelay = 2000;
let retryTimer = null;
function scheduleRetry() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => { retryTimer = null; void restoreBindings(); }, retryDelay);
  retryDelay = Math.min(30000, retryDelay * 2);
}

async function savedBindings() {
  const {flowBridgeAccounts = {}} = await chrome.storage.local.get('flowBridgeAccounts');
  return Object.entries(flowBridgeAccounts).map(([key, binding]) => ({key, binding}));
}

/** Badge on the toolbar icon: connected / saved accounts. */
async function updateBadge() {
  try {
    const all = await savedBindings();
    const live = all.filter(({key}) => connections.get(key)?.socket.readyState === WebSocket.OPEN).length;
    await chrome.action.setBadgeText({text: all.length ? `${live}/${all.length}` : ''});
    await chrome.action.setBadgeBackgroundColor({color: all.length && live === all.length ? '#2e7d32' : '#b9341b'});
  } catch { /* the badge is only a hint */ }
}

async function bindingStatus() {
  const all = await savedBindings();
  return all.map(({key, binding}) => ({key, email: binding.email, port: binding.port, connected: connections.get(key)?.socket.readyState === WebSocket.OPEN}));
}

/**
 * One key press: open a Flow studio tab for every saved account that has none, then connect them all.
 * Accounts signed in to this browser profile open with ?authuser=<email>, so each tab gets its own account.
 */
async function openAndConnectAll() {
  const all = await savedBindings();
  const opened = [];
  for (const {binding} of all) {
    if (await findAccountTab(binding)) continue;
    const tab = await chrome.tabs.create({url: studioUrl(binding), active: false});
    binding.tab_id = tab.id;
    opened.push(binding.email);
  }
  retryDelay = 2000;
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    await restoreBindings();
    const status = await bindingStatus();
    if (status.every(s => s.connected)) break;
    await new Promise(resolve => setTimeout(resolve, 2500));
  }
  return {opened, accounts: await bindingStatus()};
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type === 'flow_bridge_status') { bindingStatus().then(respond, () => respond([])); return true; }
  if (message?.type === 'flow_bridge_open_all') { openAndConnectAll().then(respond, () => respond(null)); return true; }
  if (message?.type === 'flow_bridge_forget' && typeof message.key === 'string') {
    (async () => {
      const {flowBridgeAccounts = {}} = await chrome.storage.local.get('flowBridgeAccounts');
      delete flowBridgeAccounts[message.key];
      await chrome.storage.local.set({flowBridgeAccounts});
      const live = connections.get(message.key);
      if (live) { connections.delete(message.key); live.socket.close(); }
      await updateBadge();
      respond(await bindingStatus());
    })().catch(() => respond(null));
    return true;
  }
  if (message?.type !== 'flow_bridge_connect') return;
  (async () => {
    const binding = message.binding;
    if (!binding || !Number.isInteger(binding.account_id) || !Number.isInteger(binding.port) || binding.port < 1024 || binding.port > 65535 || !/^[a-f0-9]{64}$/.test(binding.secret) || !Number.isInteger(binding.tab_id) || typeof binding.email !== 'string') throw new Error('Invalid binding');
    const key = `${binding.port}:${binding.account_id}`;
    const previous = connections.get(key);
    if (previous) { connections.delete(key); previous.socket.close(); }
    const {flowBridgeAccounts = {}} = await chrome.storage.local.get('flowBridgeAccounts');
    flowBridgeAccounts[key] = binding;
    await chrome.storage.local.set({flowBridgeAccounts});
    await connectBinding(binding);
    respond({success: true});
  })().catch(() => respond({success: false}));
  return true;
});
chrome.tabs.onRemoved.addListener(tabId => {
  for (const {socket, binding} of connections.values()) if (binding.tab_id === tabId) socket.close();
});
chrome.tabs.onUpdated.addListener((_id, change) => { if (change.status === 'complete') void restoreBindings(); });
chrome.alarms.create('flowBridgeReconnect', {periodInMinutes: 0.5});
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'flowBridgeReconnect') void restoreBindings(); });
chrome.runtime.onStartup.addListener(restoreBindings);
chrome.commands.onCommand.addListener(command => { if (command === 'open-and-connect-all') void openAndConnectAll(); });
void restoreBindings();
