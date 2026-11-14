const fs = require('fs'), path = require('path'), vm = require('vm')
const test = require('node:test'), assert = require('node:assert/strict')
const code = fs.readFileSync(path.join(__dirname, '../page-session.js'), 'utf8')
function fixture() {
  let now = 100000, calls = 0
  const full = { oPEP7c: 'one@example.test', cfb2h: 'build-1', FdrFJe: 'session-1', SNlM0e: 'xsrf-1' }
  let fresh = { ...full, cfb2h: 'build-2', FdrFJe: 'session-2', SNlM0e: 'xsrf-2' }
  const context = { window: { WIZ_global_data: { ...full } }, location: { origin: 'https://flow.google.com', pathname: '/u/1/projects', href: 'https://flow.google.com/u/1/projects' }, document: { documentElement: { innerHTML: '' }, querySelectorAll: () => [] }, URL, JSON, Date: { now: () => now }, AbortSignal, Object,
    fetch: async (url, options) => { calls++; assert.equal(url, context.location.href); assert.equal(options.credentials, 'include'); assert.equal(options.redirect, 'error'); return { ok: true, url, text: async () => '<script>var WIZ_global_data = ' + JSON.stringify(fresh) + ';</script>' } } }
  vm.createContext(context); vm.runInContext(code, context)
  return { context, read: recover => context.installFlowSession(recover), setFresh: v => { fresh = v }, advance: ms => { now += ms }, calls: () => calls }
}

test('bootstrap eviction does not disconnect an unchanged, paired account', async () => {
  const f = fixture(); assert.equal((await f.read(false)).studio, true)
  f.context.window.WIZ_global_data = {}
  assert.equal((await f.read(false)).studio, true)
  assert.equal(f.calls(), 0, 'status reads are local and never navigate or fetch')
  f.advance(61000)
  assert.equal((await f.read(true)).studio, true)
  assert.equal(f.calls(), 1)
  const secret = await f.context.window.__flowConnectorPageSession.read()
  assert.equal(secret.sid, 'session-2')
  const metadata = await f.read(false)
  assert.ok(!JSON.stringify(metadata).includes('xsrf-'))
  assert.ok(!Object.hasOwn(metadata, 'sid'))
})

test('an already-open tab can recover before any page-session cache exists', async () => {
  const f = fixture(); f.context.window.WIZ_global_data = {}
  assert.equal((await f.read(false)).studio, false)
  assert.equal((await f.read(true)).studio, true)
  assert.equal(f.calls(), 1)
})

test('account selector changes invalidate the previous account context', async () => {
  const f = fixture(); await f.read(false)
  f.context.window.WIZ_global_data = {}
  f.context.location = { origin: 'https://flow.google.com', pathname: '/u/2/projects', href: 'https://flow.google.com/u/2/projects' }
  assert.equal((await f.read(false)).studio, false)
  f.setFresh({ oPEP7c: 'two@example.test', cfb2h: 'b2', FdrFJe: 's2', SNlM0e: 'x2' })
  assert.equal((await f.read(true)).email, 'two@example.test')
})

test('renewed tokens are not overwritten by the SPA stale bootstrap object', async () => {
  const f = fixture(); await f.read(false)
  const api = f.context.window.__flowConnectorPageSession
  assert.equal((await api.read(true, true)).sid, 'session-2')
  assert.equal((await api.read()).sid, 'session-2')
  f.context.window.WIZ_global_data.FdrFJe = 'native-new-session'
  assert.equal((await api.read()).sid, 'native-new-session')
})

test('missing or invalid bootstrap is never executed as JavaScript', async () => {
  const f = fixture(); f.context.window.WIZ_global_data = {}
  f.context.fetch = async () => ({ ok: true, text: async () => '<script>WIZ_global_data = {attack: (globalThis.executed = true)};</script>' })
  assert.equal((await f.read(true)).studio, false)
  assert.equal(f.context.executed, undefined)
  f.context.location.origin = 'https://other.test'
  assert.equal(await f.read(true), null)
})

test('rejected authentication cannot become ready again from unchanged bootstrap data', async () => {
  const f = fixture(); await f.read(false)
  f.context.window.__flowConnectorPageSession.clear()
  assert.equal((await f.read(false)).studio, false)
  assert.equal((await f.read(true)).studio, true, 'a fresh authenticated studio response can restore readiness')
})

test('an in-flight refresh cannot carry session data across account selectors', async () => {
  const f = fixture(); f.context.window.WIZ_global_data = {}
  const originalFetch = f.context.fetch
  f.context.fetch = async (...args) => {
    const response = await originalFetch(...args)
    f.context.location = { origin: 'https://flow.google.com', pathname: '/u/2/projects', href: 'https://flow.google.com/u/2/projects' }
    return response
  }
  assert.equal((await f.read(true)).studio, false)
})

test('a working project address is not downgraded to a landing-page address', async () => {
  const bcode = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8')
  const event = { addListener() {} }, c = { URL, Map, Set, Date, setTimeout, clearTimeout, importScripts() {}, WebSocket: {}, chrome: { runtime: { onMessage: event, onStartup: event }, commands: { onCommand: event }, alarms: { create() {}, onAlarm: event }, tabs: { onRemoved: event, onUpdated: event }, storage: { local: { get: async () => ({ flowBridgeAccounts: {} }), set: async () => {} } } } }
  vm.createContext(c); vm.runInContext(bcode.replace(/\bvoid restoreBindings\(\);\s*$/, '') + '\nglobalThis.remember = rememberStudio;', c)
  const binding = { studio_url: 'https://flow.google.com/u/1/project/11111111-2222-4333-8444-555555555555' }
  await c.remember(binding, 'https://flow.google.com/u/1/projects')
  assert.match(binding.studio_url, /\/project\//)
})
