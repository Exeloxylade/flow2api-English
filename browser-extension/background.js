importScripts('page-session.js', 'page-bridge.js');

const connections = new Map();
const verifiedTabs = new Map();
const backgroundHealth = {disconnects: 0, lastCloseCode: null, lastDisconnectAt: null, lastMaintenanceAt: null, protectedTabs: 0};
let restoring = false;
let bindingWrites = Promise.resolve();
// Account checks run in parallel. Serialize whole-map writes so one account's
// fresh tab id cannot overwrite another account's update or restore a forgotten key.
function mutateBindings(change) {
  const next = bindingWrites.catch(() => {}).then(async () => {
    const {flowBridgeAccounts = {}} = await chrome.storage.local.get('flowBridgeAccounts');
    change(flowBridgeAccounts);
    await chrome.storage.local.set({flowBridgeAccounts});
  });
  bindingWrites = next;
  return next;
}
function rememberTab(binding, tabId) {
  binding.tab_id = tabId;
  return mutateBindings(accounts => {
    const saved = accounts[`${binding.port}:${binding.account_id}`];
    if (saved && saved.email === binding.email && saved.secret === binding.secret) saved.tab_id = tabId;
  });
}
function clearTabSession(tabId) {
  verifiedTabs.delete(tabId);
}
const STUDIO = /^\/(?:u\/\d+\/)?(projects|project\/[a-f0-9-]{36})(\/|$)/i;
// What a tab shows: its signed-in account, its address, and whether the studio is loaded.
// Reads occur cleanly without leaving any global objects on page window.
const tabInfo = async (id, recover = false, probeCache = null) => {
  if (probeCache && !recover && probeCache.has(id)) return probeCache.get(id);
  const run = async () => {
    let timer;
    try {
      const tab = await chrome.tabs.get(id);
      if (tab.discarded || tab.status !== 'complete') return null;
      const [value] = await Promise.race([
        chrome.scripting.executeScript({target: {tabId: id}, world: 'MAIN', func: readFlowPageState}),
        new Promise(resolve => { timer = setTimeout(() => resolve([]), recover ? 14000 : 2000); })
      ]);
      const snap = value?.result || null;
      if (!snap) return null;
      // Preserve test mocks / legacy shape where executeScript returns { email, studio, href, projectHref } directly.
      if (!Object.hasOwn(snap, 'hasSession')) {
        if (snap.studio && snap.email) verifiedTabs.set(id, {email: snap.email, selector: null, verified: true, lastRefreshAt: Date.now()});
        else if (snap.studio === false && verifiedTabs.has(id)) verifiedTabs.delete(id);
        return snap;
      }
      const prev = verifiedTabs.get(id);
      if (prev && (prev.selector !== snap.selector || (snap.email && snap.email !== prev.email))) {
        verifiedTabs.delete(id);
      }
      if (snap.hasSession) {
        verifiedTabs.set(id, {
          email: snap.email, selector: snap.selector, verified: true,
          verifiedAt: Date.now(), lastRefreshAt: prev?.lastRefreshAt || 0
        });
        return {email: snap.email, href: snap.href, projectHref: snap.projectHref, studio: snap.studioPath};
      }
      const current = verifiedTabs.get(id);
      if (current?.verified && current.email && current.selector === snap.selector && (!snap.email || snap.email === current.email)) {
        return {email: current.email, href: snap.href, projectHref: snap.projectHref, studio: snap.studioPath};
      }
      if (recover && snap.studioPath && (!current?.lastRefreshAt || Date.now() - current.lastRefreshAt > 60000)) {
        verifiedTabs.set(id, {email: snap.email, selector: snap.selector, verified: false, lastRefreshAt: Date.now()});
        let rTimer;
        try {
          const [rec] = await Promise.race([
            chrome.scripting.executeScript({target: {tabId: id}, world: 'ISOLATED', func: recoverFlowPageMetadata, args: [snap.email]}),
            new Promise(resolve => { rTimer = setTimeout(() => resolve([]), 12500); })
          ]);
          const recovered = rec?.result || null;
          if (recovered?.studio && recovered.email) {
            verifiedTabs.set(id, {email: recovered.email, selector: recovered.selector, verified: true, verifiedAt: Date.now(), lastRefreshAt: Date.now()});
            return {email: recovered.email, href: recovered.href, projectHref: snap.projectHref, studio: true};
          }
        } finally { clearTimeout(rTimer); }
      }
      return {email: snap.email, href: snap.href, projectHref: snap.projectHref, studio: false};
    } catch { return null; }
    finally { clearTimeout(timer); }
  };
  const pending = run();
  if (probeCache && !recover) probeCache.set(id, pending);
  return pending;
};
const identityInTab = async id => (await tabInfo(id))?.email || '';

async function findAccountTab(binding) {
  // Renew the existing account's page session without navigating/reopening it.
  const own = await tabInfo(binding.tab_id, true);
  if (own?.email === binding.email && own.studio) { void rememberStudio(binding, own.href); return keepAwake(binding.tab_id); }
  const found = await searchAccountTab(binding);
  if (found) return found;
  // The browser may have put the Flow tab to sleep (memory saver / sleeping tabs). Wake it and look again.
  if (await wakeFlowTabs()) return searchAccountTab(binding);
  return null;
}

// Inspect only: popup/status checks can find an already open replacement tab
// without waking, opening, navigating or otherwise controlling browser tabs.
async function inspectAccountTabs(binding, sharedTabs = null, probeCache = null) {
  const candidates = [];
  const own = await tabInfo(binding.tab_id, false, probeCache);
  if (own?.email === binding.email) candidates.push({id: binding.tab_id, info: own});
  const tabs = sharedTabs || await chrome.tabs.query({url: 'https://flow.google.com/*'});
  const sorted = [...tabs].sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)) || (b.lastAccessed || 0) - (a.lastAccessed || 0));
  for (const tab of sorted) {
    if (tab.id === binding.tab_id || tab.discarded) continue;
    const info = await tabInfo(tab.id, false, probeCache);
    if (info?.email === binding.email) candidates.push({id: tab.id, info});
  }
  return candidates;
}

async function searchAccountTab(binding) {
  const candidates = await inspectAccountTabs(binding);
  const ready = candidates.find(c => c.info.studio);
  if (ready) { await rememberTab(binding, ready.id); void rememberStudio(binding, ready.info.href); return keepAwake(ready.id); }
  // The account's tab is on the start page, not the studio: send it to the studio and use it.
  if (candidates.length) {
    const candidate = candidates[0];
    await rememberStudio(binding, candidate.info.projectHref || candidate.info.href);
    return openStudioIn(candidate.id, binding);
  }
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
    if (u.origin !== 'https://flow.google.com' || !STUDIO.test(u.pathname)) return;
    // Never replace a known working project with a landing/projects-list page.
    try { if (/\/project\//i.test(new URL(binding.studio_url).pathname) && !/\/project\//i.test(u.pathname)) return; } catch { /* first studio */ }
    const clean = u.origin + u.pathname + (u.searchParams.get('authuser') ? `?authuser=${encodeURIComponent(u.searchParams.get('authuser'))}` : '');
    if (binding.studio_url === clean) return;
    binding.studio_url = clean;
    await mutateBindings(accounts => {
      const saved = accounts[`${binding.port}:${binding.account_id}`];
      if (saved && saved.email === binding.email && saved.secret === binding.secret) saved.studio_url = clean;
    });
  } catch { /* only a hint for next time */ }
}

async function openStudioIn(tabId, binding) {
  try { await chrome.tabs.update(tabId, {url: studioUrl(binding)}); } catch { return null; }
  const deadline = Date.now() + 25000;
  let openedProject = false;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 800));
    const info = await tabInfo(tabId);
    if (info?.email === binding.email && info.studio) return keepAwake(tabId);
    // Project links can appear only after the list finishes loading. Recover once in
    // the same account instead of repeatedly reopening its incomplete project list.
    if (!openedProject && info?.email === binding.email && info.projectHref) {
      await rememberStudio(binding, info.projectHref);
      try { await chrome.tabs.update(tabId, {url: studioUrl(binding)}); openedProject = true; } catch { return null; }
    }
  }
  return null;
}

/** A paired tab must never be discarded by the browser to save memory. Returns the tab id. */
async function keepAwake(tabId) {
  try { await chrome.tabs.update(tabId, {autoDiscardable: false}); } catch { /* older browsers */ }
  return tabId;
}

// Protect idle studios too, before any generation/check request has used them.
// This changes tab discard policy only: no focus, navigation, reload or Google request.
async function protectFlowTabs() {
  const tabs = await chrome.tabs.query({url: 'https://flow.google.com/*'}).catch(() => []);
  await Promise.allSettled(tabs.filter(tab => tab.autoDiscardable !== false)
    .map(tab => chrome.tabs.update(tab.id, {autoDiscardable: false})));
  backgroundHealth.protectedTabs = tabs.length;
  backgroundHealth.lastMaintenanceAt = Date.now();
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
        await rememberTab(binding, tabId);
        executing = true;
        const [value] = await chrome.scripting.executeScript({target: {tabId}, world: 'MAIN', func: runFlowOperation, args: [job]});
        const outcome = value?.result || {success: false, error_code: 'page_not_ready'};
        if (outcome.error_code === 'authentication_required') clearTabSession(tabId);
        return outcome;
      })(),
      new Promise(resolve => { timer = setTimeout(() => { expired = true; resolve({success: false, error_code: executing ? 'request_timeout' : 'page_not_ready'}); }, budget); })
    ]);
  } catch { return {success: false, error_code: executing ? 'request_timeout' : 'page_not_ready'}; }
  finally { expired = true; clearTimeout(timer); }
}

async function connectBinding(binding) {
  const key = `${binding.port}:${binding.account_id}`;
  // Keep account-bound transport available even while a studio is loading or its
  // page data are missing. Otherwise Check accounts cannot reach the connector to
  // recover that tab. Badge readiness is checked separately, and EVERY request
  // still verifies the actual tab and signed-in identity in dispatchBoundRequest.
  const previous = connections.get(key);
  const stale = previous?.authenticated && previous.heartbeatSupported && Date.now() - previous.lastAck > 65000;
  if (previous && !stale && [WebSocket.OPEN, WebSocket.CONNECTING].includes(previous.socket.readyState)) {
    // Storage may still contain a tab id from before a browser/session restart.
    // Keep the working live binding; explicit re-pairing closes it first below.
    return previous.ready;
  }
  if (previous) { connections.delete(key); previous.socket.close(); }
  const socket = new WebSocket(`ws://127.0.0.1:${binding.port}/api/browser-session/ws`);
  const live = {socket, binding, authenticated: false, heartbeatSupported: false, lastAck: Date.now()};
  connections.set(key, live);
  live.ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.close(); reject(new Error('Bridge unavailable')); }, 8000);
    let heartbeat;
    socket.onopen = () => socket.send(JSON.stringify({account_id: binding.account_id, secret: binding.secret}));
    socket.onmessage = async event => {
      let job;
      try { job = JSON.parse(event.data); } catch { return; }
      if (job.type === 'ready') {
        if (live.authenticated) return;
        live.authenticated = true;
        live.heartbeatSupported = job.heartbeat === true;
        live.lastAck = Date.now();
        clearTimeout(timer);
        heartbeat = setInterval(() => {
          if (socket.readyState !== WebSocket.OPEN) return;
          if (live.heartbeatSupported && Date.now() - live.lastAck > 65000) { socket.close(); return; }
          try { socket.send(JSON.stringify({type: 'ping'})); } catch { socket.close(); }
        }, 20000);
        queueBadgeUpdate();
        resolve(); return;
      }
      if (job.type === 'pong') { live.lastAck = Date.now(); return; }
      if (job.type !== 'request' || typeof job.req_id !== 'string') return;
      const result = await dispatchBoundRequest(live.binding, job);
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({...result, req_id: job.req_id}));
    };
    socket.onerror = () => { clearTimeout(timer); socket.close(); reject(new Error('Bridge unavailable')); };
    socket.onclose = event => {
      backgroundHealth.disconnects++;
      backgroundHealth.lastCloseCode = Number.isInteger(event?.code) ? event.code : null;
      backgroundHealth.lastDisconnectAt = Date.now();
      clearTimeout(timer); clearInterval(heartbeat);
      if (connections.get(key)?.socket === socket) { connections.delete(key); scheduleRetry(); }
      queueBadgeUpdate();
      reject(new Error('Bridge closed'));
    };
  });
  return live.ready;
}

async function restoreBindings() {
  if (restoring) return;
  restoring = true;
  let newConnections = false;
  try {
    const {flowBridgeAccounts = {}} = await chrome.storage.local.get('flowBridgeAccounts');
    await protectFlowTabs();
    const entries = Object.entries(flowBridgeAccounts);
    const hadMissing = entries.some(([key]) => {
      const prev = connections.get(key);
      return !prev || !prev.authenticated || prev.socket.readyState !== WebSocket.OPEN;
    });
    // Old/deleted pairings and suspended tabs must not delay a valid account.
    const results = await Promise.allSettled(entries.map(([, binding]) => connectBinding(binding)));
    const missing = results.filter(r => r.status === 'rejected').length;
    if (missing) scheduleRetry(); else retryDelay = 2000;
    newConnections = hadMissing;
  } finally {
    restoring = false;
    if (newConnections || !badgeUpdatedAt || Date.now() - badgeUpdatedAt > 45000) void updateBadge();
  }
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

/** Badge counts loaded, account-matching studios; a websocket alone is not ready. */
let badgeRevision = 0;
let badgeTimer = null;
let badgeUpdatedAt = 0;
function queueBadgeUpdate() {
  if (badgeTimer) return;
  badgeTimer = setTimeout(() => { badgeTimer = null; void updateBadge(); }, 300);
}
async function updateBadge(accounts) {
  const revision = ++badgeRevision;
  try {
    const all = accounts || await bindingStatus();
    if (revision !== badgeRevision) return;
    badgeUpdatedAt = Date.now();
    const live = all.filter(a => a.ready).length;
    await chrome.action.setBadgeText({text: all.length ? `${live}/${all.length}` : ''});
    await chrome.action.setBadgeBackgroundColor({color: all.length && live === all.length ? '#2e7d32' : '#b9341b'});
    await chrome.action.setTitle({title: `${live} of ${all.length} Flow studios loaded and connected. Use Check accounts in the app to verify requests.`});
  } catch { /* the badge is only a hint */ }
}

async function bindingStatus() {
  const all = await savedBindings();
  const probeCache = new Map();
  let sharedTabsPromise = null;
  const sharedTabs = () => {
    if (!sharedTabsPromise) sharedTabsPromise = chrome.tabs.query({url: 'https://flow.google.com/*'});
    return sharedTabsPromise;
  };
  return Promise.all(all.map(async ({key, binding}) => {
    const live = connections.get(key);
    const connected = !!live?.authenticated && live.socket.readyState === WebSocket.OPEN;
    // Status reads never navigate or open tabs. Recovery belongs to reconnect/check requests.
    let info = connected ? await tabInfo(live.binding.tab_id, false, probeCache) : null;
    if (connected && (info?.email !== binding.email || !info.studio)) {
      const replacement = (await inspectAccountTabs(live.binding, await sharedTabs(), probeCache)).find(c => c.info.studio);
      if (replacement) {
        info = replacement.info;
        await rememberTab(live.binding, replacement.id);
      }
    }
    const ready = !!(connected && info?.email === binding.email && info.studio);
    return {key, email: binding.email, port: binding.port, connected, ready};
  }));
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
    if (status.every(s => s.ready)) break;
    await new Promise(resolve => setTimeout(resolve, 2500));
  }
  return {opened, accounts: await bindingStatus()};
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type === 'flow_bridge_background_health') { respond({...backgroundHealth}); return; }
  if (message?.type === 'flow_bridge_status') { bindingStatus().then(list => { void updateBadge(list); respond(list); }, () => respond([])); return true; }
  if (message?.type === 'flow_bridge_open_all') { openAndConnectAll().then(respond, () => respond(null)); return true; }
  if (message?.type === 'flow_bridge_forget' && typeof message.key === 'string') {
    (async () => {
      await mutateBindings(accounts => { delete accounts[message.key]; });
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
    await mutateBindings(accounts => { accounts[key] = binding; });
    await connectBinding(binding);
    respond({success: true});
  })().catch(() => respond({success: false}));
  return true;
});
chrome.tabs.onRemoved.addListener(tabId => {
  clearTabSession(tabId);
  for (const {socket, binding} of connections.values()) if (binding.tab_id === tabId) socket.close();
});
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  const url = String(change.url || tab?.url || '');
  if (url && !url.startsWith('https://flow.google.com/')) return;
  if (change.url || change.status === 'loading') clearTabSession(id);
  if (change.url || change.status === 'complete') queueBadgeUpdate();
  if (change.status === 'complete') void restoreBindings();
});
chrome.alarms.create('flowBridgeReconnect', {periodInMinutes: 0.5});
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'flowBridgeReconnect') void restoreBindings(); });
chrome.runtime.onStartup.addListener(restoreBindings);
chrome.runtime.onInstalled?.addListener(() => { void restoreBindings(); });
chrome.commands.onCommand.addListener(command => { if (command === 'open-and-connect-all') void openAndConnectAll(); });
void restoreBindings();
