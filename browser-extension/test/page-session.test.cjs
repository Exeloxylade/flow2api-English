const fs = require('fs'), path = require('path'), vm = require('vm')
const test = require('node:test'), assert = require('node:assert/strict')
const code = fs.readFileSync(path.join(__dirname, '../page-session.js'), 'utf8')

function fixture() {
  let calls = 0
  const full = { oPEP7c: 'one@example.test', cfb2h: 'build-1', FdrFJe: 'session-1', SNlM0e: 'xsrf-1', Im6cmf: '/u/1/_/AiSandboxAngularFrontend' }
  let fresh = { ...full, cfb2h: 'build-2', FdrFJe: 'session-2', SNlM0e: 'xsrf-2' }
  const pageWindow = { WIZ_global_data: { ...full } }
  const scripts = [{ src: '', textContent: 'var WIZ_global_data = ' + JSON.stringify(full) + ';' }]
  const context = {
    window: pageWindow,
    location: { origin: 'https://flow.google.com', pathname: '/u/1/projects', href: 'https://flow.google.com/u/1/projects' },
    document: { scripts, querySelectorAll: () => [] },
    URL, JSON, Date, AbortSignal, Object,
    fetch: async (url, options) => {
      calls++
      assert.equal(url, context.location.href)
      assert.equal(options.credentials, 'include')
      assert.equal(options.redirect, 'error')
      return { ok: true, url, text: async () => '<script>var WIZ_global_data = ' + JSON.stringify(fresh) + ';</script>' }
    }
  }
  vm.createContext(context); vm.runInContext(code, context)
  return {
    context,
    pageWindow,
    scripts,
    readPage: () => context.readFlowPageState(),
    recoverMeta: expected => context.recoverFlowPageMetadata(expected),
    setFresh: v => { fresh = v },
    calls: () => calls
  }
}

test('readFlowPageState never defines properties on window and never leaks secrets', () => {
  const f = fixture()
  const before = Object.getOwnPropertyNames(f.pageWindow)
  const meta = f.readPage()
  assert.equal(meta.studio, true)
  assert.equal(meta.hasSession, true)
  assert.equal(meta.email, 'one@example.test')
  assert.equal(f.calls(), 0, 'status reads are local and never navigate or fetch')
  assert.ok(!JSON.stringify(meta).includes('xsrf-'))
  assert.ok(!JSON.stringify(meta).includes('session-'))
  assert.ok(!Object.hasOwn(meta, 'sid'))
  assert.deepEqual(Object.getOwnPropertyNames(f.pageWindow), before, 'MAIN window must remain untouched')
})

test('inline script fallback preserves session metadata when SPA deletes WIZ_global_data without refetching', () => {
  const f = fixture()
  delete f.context.window.WIZ_global_data.SNlM0e
  const meta = f.readPage()
  assert.equal(meta.studio, true)
  assert.equal(meta.hasSession, true)
  assert.equal(f.calls(), 0)
  f.scripts.length = 0
  const empty = f.readPage()
  assert.equal(empty.hasSession, false)
  assert.equal(empty.studio, false)
})

test('account selector changes update metadata cleanly without carrying stale context', async () => {
  const f = fixture()
  assert.equal(f.readPage().selector, '1')
  f.context.window.WIZ_global_data = {}
  f.scripts.length = 0
  f.context.location = { origin: 'https://flow.google.com', pathname: '/u/2/projects', href: 'https://flow.google.com/u/2/projects' }
  assert.equal(f.readPage().studio, false)
  f.setFresh({ oPEP7c: 'two@example.test', cfb2h: 'b2', FdrFJe: 's2', SNlM0e: 'x2' })
  const rec = await f.recoverMeta('')
  assert.equal(rec.email, 'two@example.test')
  assert.equal(rec.studio, true)
  assert.ok(!Object.hasOwn(rec, 'sid'))
  assert.ok(!JSON.stringify(rec).includes('x2'))
})

test('missing or invalid bootstrap is never executed as JavaScript and non-Flow origins return null', async () => {
  const f = fixture()
  f.context.window.WIZ_global_data = {}
  f.scripts.length = 0
  f.context.fetch = async () => ({ ok: true, text: async () => '<script>WIZ_global_data = {attack: (globalThis.executed = true)};</script>' })
  assert.equal(await f.recoverMeta(), null)
  assert.equal(f.context.executed, undefined)
  f.context.location.origin = 'https://other.test'
  assert.equal(f.readPage(), null)
  assert.equal(await f.recoverMeta(), null)
})

test('an in-flight recovery cannot carry session data across account selectors', async () => {
  const f = fixture()
  f.context.window.WIZ_global_data = {}
  f.scripts.length = 0
  const originalFetch = f.context.fetch
  f.context.fetch = async (...args) => {
    const response = await originalFetch(...args)
    f.context.location = { origin: 'https://flow.google.com', pathname: '/u/2/projects', href: 'https://flow.google.com/u/2/projects' }
    return response
  }
  assert.equal(await f.recoverMeta('one@example.test'), null)
})

test('a working project address is not downgraded to a landing-page address', async () => {
  const bcode = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8')
  const event = { addListener() {} }
  const c = {
    URL, Map, Set, Date, setTimeout, clearTimeout, importScripts() {}, WebSocket: {},
    chrome: {
      runtime: { onMessage: event, onStartup: event },
      commands: { onCommand: event },
      alarms: { create() {}, onAlarm: event },
      tabs: { onRemoved: event, onUpdated: event },
      storage: { local: { get: async () => ({ flowBridgeAccounts: {} }), set: async () => {} } }
    }
  }
  vm.createContext(c)
  vm.runInContext(bcode.replace(/\bvoid restoreBindings\(\);\s*$/, '') + '\nglobalThis.remember = rememberStudio;', c)
  const binding = { studio_url: 'https://flow.google.com/u/1/project/11111111-2222-4333-8444-555555555555' }
  await c.remember(binding, 'https://flow.google.com/u/1/projects')
  assert.match(binding.studio_url, /\/project\//)
})
