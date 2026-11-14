// No cookies, Google requests, account addresses or pairing keys in diagnostics.
let checking = false;
const options = new URLSearchParams(location.search);
const port = Number(options.get('reportPort'));
const key = options.get('reportKey') || '';
async function checkBackground() {
  if (checking) return;
  checking = true;
  try {
    const tabs = await chrome.tabs.query({url: 'https://flow.google.com/*'});
    const unprotected = tabs.filter(tab => tab.autoDiscardable !== false);
    const outcomes = await Promise.allSettled(unprotected.map(tab => chrome.tabs.update(tab.id, {autoDiscardable: false})));
    const accounts = await Promise.race([
      chrome.runtime.sendMessage({type: 'flow_bridge_status'}),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Status timeout')), 15000))
    ]);
    if (!Array.isArray(accounts)) throw new Error('Status unavailable');
    const health = await chrome.runtime.sendMessage({type: 'flow_bridge_background_health'}).catch(() => null);
    const sample = {at: Date.now(), saved: accounts.length, connected: accounts.filter(a => a.connected).length,
      ready: accounts.filter(a => a.ready).length, flowTabs: tabs.length,
      protectedNow: outcomes.filter(o => o.status === 'fulfilled').length,
      discarded: tabs.filter(t => t.discarded).length, frozen: tabs.filter(t => t.frozen).length,
      protectionFailures: outcomes.filter(o => o.status === 'rejected').length,
      ...(health ? {disconnects: health.disconnects, lastCloseCode: health.lastCloseCode} : {})};
    document.getElementById('status').textContent = `${sample.ready} of ${sample.saved} studios ready · ${sample.connected} connected to the app`;
    document.getElementById('tabs').textContent = `${sample.flowTabs} Flow tabs · ${sample.discarded} unloaded · ${sample.frozen} frozen`;
    const {flowBridgeBackgroundSamples = []} = await chrome.storage.local.get('flowBridgeBackgroundSamples');
    await chrome.storage.local.set({flowBridgeBackgroundSamples: [...flowBridgeBackgroundSamples.slice(-59), sample]});
    // Optional one-shot local diagnostic receiver. Aggregate counts only.
    if (Number.isInteger(port) && port >= 1024 && port <= 65535 && /^[a-f0-9]{64}$/.test(key))
      await fetch(`http://127.0.0.1:${port}/sample`, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Report-Key': key}, body: JSON.stringify(sample)}).catch(() => {});
  } catch {
    document.getElementById('status').textContent = 'Connector status unavailable. The next background check will retry.';
  } finally { checking = false; }
}
async function startBackgroundMonitor() {
  try {
    const tab = await chrome.tabs.getCurrent();
    if (chrome.runtime.getURL && tab?.id) {
      const url = chrome.runtime.getURL('background-monitor.html');
      const others = await chrome.tabs.query({url: url + '*'});
      // Keep the oldest monitor, including its live diagnostic receiver if any.
      if (others.some(other => other.id < tab.id && other.url?.split('?')[0] === url)) {
        await chrome.tabs.remove(tab.id);
        return;
      }
    }
    if (tab?.id) await chrome.tabs.update(tab.id, {autoDiscardable: false});
  } catch { /* monitor checks can still protect Flow tabs */ }
  void checkBackground();
  setInterval(checkBackground, 20000);
}
void startBackgroundMonitor();
