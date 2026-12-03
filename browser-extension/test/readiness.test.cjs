const fs = require('fs')
const vm = require('vm')
const path = require('path')
const test = require('node:test')
const assert = require('node:assert/strict')
const code = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8')

function fixture() {
  const binding = { email: 'test@example.test', account_id: 1, port: 8775, tab_id: 1 }
  const entries = { '8775:1': structuredClone(binding) }
  let info = { email: binding.email, studio: true, href: 'https://flow.google.com/project/11111111-2222-4333-8444-555555555555' }
  let tab = { id: 1, status: 'complete', discarded: false }
  const badge = {}, updates = [], sockets = []
  let closed = 0
  class MockSocket {
    static OPEN = 1
    static CONNECTING = 0
    constructor(url) {
      this.url = url; this.readyState = 0; sockets.push(this)
      queueMicrotask(() => {
        this.readyState = 1
        this.onopen?.()
        this.onmessage?.({ data: JSON.stringify({ type: 'ready' }) })
      })
    }
    send() {}
    close() { this.readyState = 3; this.onclose?.() }
  }
  const event = { addListener() {} }
  const chrome = {
    runtime: { onMessage: event, onStartup: event }, commands: { onCommand: event },
    alarms: { create() {}, onAlarm: event },
    action: { setBadgeText: async v => { badge.text = v.text }, setBadgeBackgroundColor: async v => { badge.color = v.color }, setTitle: async v => { badge.title = v.title } },
    storage: { local: { get: async () => ({ flowBridgeAccounts: {} }), set: async () => {} } },
    tabs: { get: async () => tab, query: async () => [{ id: 1 }], update: async (id, patch) => { updates.push(patch) }, onRemoved: event, onUpdated: event },
    scripting: { executeScript: async () => [{ result: info }] }
  }
  const context = { chrome, importScripts() {}, WebSocket: MockSocket, URL, Map, Set, Date, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, console }
  vm.createContext(context)
  context.importScripts = (...files) => files.forEach(file => vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context))
  vm.runInContext(code.replace(/\bvoid restoreBindings\(\);\s*$/, '') + '\nglobalThis.api = { connections, bindingStatus, updateBadge, connectBinding, dispatchBoundRequest, rememberTab, tabInfo, clearTabSession };', context)
  // The startup restore sees an empty store; subsequent status reads use the saved pairing.
  chrome.storage.local.get = async () => ({ flowBridgeAccounts: structuredClone(entries) })
  chrome.storage.local.set = async ({flowBridgeAccounts}) => {
    for (const key of Object.keys(entries)) delete entries[key]
    Object.assign(entries, structuredClone(flowBridgeAccounts))
  }
  context.api.connections.set('8775:1', { binding, socket: { readyState: 1, close() { closed++ } }, authenticated: true, ready: Promise.resolve() })
  return { api: context.api, badge, updates, sockets, saved: entries, setInfo: v => { info = v }, setTab: v => { tab = v }, closed: () => closed, binding, context }
}

test('green badge requires a loaded studio with the paired identity, not just an open socket', async () => {
  const f = fixture()
  await f.api.updateBadge()
  assert.equal(f.badge.text, '1/1')
  assert.equal(f.badge.color, '#2e7d32')
  f.setInfo({ email: f.binding.email, studio: false, href: 'https://flow.google.com/' })
  const [status] = await f.api.bindingStatus()
  assert.equal(status.connected, true)
  assert.equal(status.ready, false)
  await f.api.updateBadge()
  assert.equal(f.badge.text, '0/1')
  assert.equal(f.badge.color, '#b9341b')
  assert.equal(f.updates.length, 0, 'reading status must never navigate tabs')
  f.setInfo({ email: 'someone-else@example.test', studio: true })
  assert.equal((await f.api.bindingStatus())[0].ready, false)
  f.setInfo(null)
  assert.equal((await f.api.bindingStatus())[0].ready, false)
})

test('an unauthenticated websocket is not reported connected', async () => {
  const f = fixture()
  f.api.connections.get('8775:1').authenticated = false
  const [status] = await f.api.bindingStatus()
  assert.equal(status.connected, false)
  assert.equal(status.ready, false)
})

test('sleeping and loading tabs stay unready even if stale page data look valid', async () => {
  const f = fixture()
  f.setTab({ id: 1, status: 'complete', discarded: true })
  assert.equal((await f.api.bindingStatus())[0].ready, false)
  f.setTab({ id: 1, status: 'loading', discarded: false })
  assert.equal((await f.api.bindingStatus())[0].ready, false)
  f.setTab({ id: 1, status: 'complete', discarded: false })
  assert.equal((await f.api.bindingStatus())[0].ready, true)
})

test('transport remains available while an open tab is unready, without showing green', async () => {
  const f = fixture()
  f.setInfo({ email: f.binding.email, studio: false })
  await f.api.connectBinding(f.binding)
  assert.equal(f.closed(), 0)
  assert.equal(f.api.connections.has('8775:1'), true)
  assert.equal((await f.api.bindingStatus())[0].ready, false)
  assert.equal(f.updates.length, 0, 'reconnecting transport does not navigate tabs')
})

test('a saved account reconnects to the app before its studio is ready', async () => {
  const f = fixture()
  f.api.connections.clear()
  f.setTab({ id: 1, status: 'loading', discarded: false })
  await f.api.connectBinding(f.binding)
  assert.equal(f.sockets.length, 1)
  assert.match(f.sockets[0].url, /^ws:\/\/127\.0\.0\.1:8775\//)
  const [status] = await f.api.bindingStatus()
  assert.equal(status.connected, true, 'Check accounts can now reach the connector')
  assert.equal(status.ready, false, 'loading a tab never counts as a ready studio')
})

test('connected transport still refuses requests to a tab with the wrong identity', async () => {
  const f = fixture()
  f.setInfo({ email: 'someone-else@example.test', studio: true })
  await f.api.connectBinding(f.binding)
  const result = await f.api.dispatchBoundRequest(f.binding, { email: f.binding.email, timeout_ms: 1000 })
  assert.equal(result.success, false)
  assert.equal(result.error_code, 'page_not_ready')
  assert.equal(f.updates.length, 0)
})

test('restoration never replaces a working live tab id with a stale saved id', async () => {
  const f = fixture()
  f.binding.tab_id = 42
  assert.equal(f.saved['8775:1'].tab_id, 1)
  await f.api.connectBinding(structuredClone(f.saved['8775:1']))
  assert.equal(f.api.connections.get('8775:1').binding.tab_id, 42)
  assert.equal(f.closed(), 0)
})

test('status finds and remembers an already open replacement tab without navigation', async () => {
  const f = fixture()
  f.context.chrome.tabs.query = async () => [{ id: 2 }]
  f.context.chrome.scripting.executeScript = async options => [{ result: options.target.tabId === 2 ? { email: f.binding.email, studio: true } : null }]
  const [status] = await f.api.bindingStatus()
  assert.equal(status.ready, true)
  assert.equal(f.binding.tab_id, 2)
  assert.equal(f.saved['8775:1'].tab_id, 2)
  assert.equal(f.updates.length, 0, 'status checks never navigate or wake tabs')
})

test('parallel account checks persist both new tab ids without losing either update', async () => {
  const f = fixture()
  const second = { ...f.binding, account_id: 2, email: 'second@example.test' }
  f.saved['8775:2'] = structuredClone(second)
  await Promise.all([f.api.rememberTab(f.binding, 10), f.api.rememberTab(second, 20)])
  assert.equal(f.saved['8775:1'].tab_id, 10)
  assert.equal(f.saved['8775:2'].tab_id, 20)
})

test('a project list with full RPC session data counts as a loaded studio without mutating window', async () => {
  const f = fixture()
  f.context.window = { WIZ_global_data: { oPEP7c: f.binding.email, cfb2h: 'build', FdrFJe: 'session', SNlM0e: 'xsrf' } }
  f.context.location = { origin: 'https://flow.google.com', pathname: '/u/6/projects', href: 'https://flow.google.com/u/6/projects' }
  f.context.document = { scripts: [], querySelectorAll: () => [] }
  f.context.chrome.scripting.executeScript = async options => [{ result: await options.func(...(options.args || [])) }]
  assert.equal((await f.api.tabInfo(1)).studio, true)
  assert.equal('__flowConnectorPageSession' in f.context.window, false)
  delete f.context.window.WIZ_global_data.SNlM0e
  assert.equal((await f.api.tabInfo(1)).studio, true, 'the same account retains its in-page context when bootstrap globals are discarded')
  f.api.clearTabSession(1)
  assert.equal((await f.api.tabInfo(1)).studio, false)
})

test('multi-account bindingStatus deduplicates per-tab probes cleanly', async () => {
  const f = fixture()
  const second = { ...f.binding, account_id: 2, email: 'second@example.test', tab_id: 2 }
  f.saved['8775:2'] = structuredClone(second)
  f.api.connections.set('8775:2', { binding: second, socket: { readyState: 1, close() {} }, authenticated: true, ready: Promise.resolve() })
  let probes = 0
  f.context.chrome.tabs.query = async () => [{ id: 1 }, { id: 2 }]
  f.context.chrome.scripting.executeScript = async () => { probes++; return [{ result: { email: 'other@example.test', studio: false } }] }
  await f.api.bindingStatus()
  assert.equal(probes, 2, 'each live Flow tab is probed at most once per status cycle')
})
