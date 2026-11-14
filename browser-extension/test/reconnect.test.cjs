const fs = require('fs'), path = require('path'), vm = require('vm')
const test = require('node:test'), assert = require('node:assert/strict')
const code = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8')
async function fixture({ heartbeat = true, pong = true, saved } = {}) {
  let now = 100000, serial = 0
  const timers = new Map(), intervals = new Map(), sockets = [], tabUpdates = []
  const entries = saved || { '8775:1': { email: 'test@example.test', account_id: 1, port: 8775, tab_id: 1, secret: 'a'.repeat(64) } }
  const event = { addListener() {} }
  class Socket {
    static OPEN = 1; static CONNECTING = 0
    constructor() { this.readyState = 0; this.sent = []; sockets.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); this.onmessage?.({ data: JSON.stringify({ type: 'ready', heartbeat }) }) }) }
    send(value) { const data = JSON.parse(value); this.sent.push(data); if (pong && data.type === 'ping') queueMicrotask(() => this.onmessage?.({ data: '{"type":"pong"}' })) }
    close() { this.readyState = 3; this.onclose?.() }
  }
  const context = { URL, Map, Set, console, WebSocket: Socket, Date: { now: () => now }, importScripts() {},
    setTimeout: (fn, ms) => { const id = ++serial; timers.set(id, { fn, at: now + ms }); return id }, clearTimeout: id => timers.delete(id),
    setInterval: fn => { const id = ++serial; intervals.set(id, fn); return id }, clearInterval: id => intervals.delete(id),
    chrome: { runtime: { onMessage: event, onStartup: event, onInstalled: event }, commands: { onCommand: event }, alarms: { create() {}, onAlarm: event },
      storage: { local: { get: async () => ({ flowBridgeAccounts: structuredClone(entries) }), set: async ({flowBridgeAccounts}) => { Object.assign(entries, structuredClone(flowBridgeAccounts)) } } },
      tabs: { get: async () => ({ id: 1, status: 'complete' }), query: async () => [{ id: 1 }], update: async (id, patch) => { tabUpdates.push({id, patch}) }, onRemoved: event, onUpdated: event },
      scripting: { executeScript: async () => [{ result: { email: entries['8775:1'].email, studio: true, href: 'https://flow.google.com/u/1/projects' } }] },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} } }
  }
  vm.createContext(context)
  context.importScripts = (...files) => files.forEach(file => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context))
  vm.runInContext(code.replace(/\bvoid restoreBindings\(\);\s*$/, '') + '\nglobalThis.api={connectBinding,restoreBindings,connections};', context)
  const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
  await context.api.restoreBindings(); await flush()
  return { sockets, tabUpdates, saved: entries, context, tick: async ms => { now += ms; for (const fn of [...intervals.values()]) fn(); for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.fn() } await flush() }, advanceTimers: async ms => { now += ms; for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.fn() } await flush() } }
}

test('idle Flow tabs are protected before any account request, without focus or navigation', async () => {
  const f = await fixture()
  assert.ok(f.tabUpdates.length > 0)
  assert.ok(f.tabUpdates.every(({patch}) => patch.autoDiscardable === false && Object.keys(patch).length === 1))
})

test('alarm restoration replaces a stale connection even when its interval never ran', async () => {
  const f = await fixture()
  await f.advanceTimers(70000)
  await f.context.api.restoreBindings()
  assert.equal(f.sockets[0].readyState, 3)
  assert.equal(f.sockets.length, 2)
  assert.equal(f.sockets[1].readyState, 1)
})

test('acknowledged keepalive stays connected across ten simulated idle minutes', async () => {
  const f = await fixture()
  for (let i = 0; i < 30; i++) await f.tick(20000)
  assert.equal(f.sockets.length, 1)
  assert.equal(f.sockets[0].readyState, 1)
  assert.equal(f.sockets[0].sent.filter(x => x.type === 'ping').length, 30)
})

test('missing heartbeat acknowledgements replace a half-open connection using the saved pairing', async () => {
  const f = await fixture({ pong: false })
  for (let i = 0; i < 4; i++) await f.tick(20000)
  assert.equal(f.sockets[0].readyState, 3)
  await f.advanceTimers(2500)
  assert.equal(f.sockets.length, 2)
  assert.equal(f.sockets[1].sent[0].account_id, 1)
  assert.equal(f.sockets[1].sent[0].secret, 'a'.repeat(64))
})

test('legacy servers without heartbeat negotiation are not disconnected for missing pong', async () => {
  const f = await fixture({ heartbeat: false, pong: false })
  for (let i = 0; i < 30; i++) await f.tick(20000)
  assert.equal(f.sockets.length, 1)
  assert.equal(f.sockets[0].readyState, 1)
})

test('socket errors close stale state and reconnect automatically', async () => {
  const f = await fixture()
  f.sockets[0].onerror()
  assert.equal(f.sockets[0].readyState, 3)
  await f.advanceTimers(2500)
  assert.equal(f.sockets.length, 2)
})

test('a fresh worker reconstructs its connections from persistent account bindings', async () => {
  const first = await fixture()
  const restarted = await fixture({ saved: first.saved })
  assert.equal(restarted.sockets.length, 1)
  assert.equal(restarted.sockets[0].sent[0].secret, first.sockets[0].sent[0].secret)
  assert.equal(restarted.context.api.connections.size, 1)
})
