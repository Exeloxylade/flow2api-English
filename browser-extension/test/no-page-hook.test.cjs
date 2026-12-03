'use strict'
const fs = require('fs'), path = require('path'), vm = require('vm')
const test = require('node:test'), assert = require('node:assert/strict')
const root = path.join(__dirname, '..')

test('connector removes dead hook scripts and leaves zero globals on MAIN window', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json')))
  assert.equal(manifest.content_scripts, undefined)
  assert.equal(fs.existsSync(path.join(root, 'page-captcha.js')), false, 'dead hook file must be removed')
  const bridgeCode = fs.readFileSync(path.join(root, 'page-bridge.js'), 'utf8')
  const sessionCode = fs.readFileSync(path.join(root, 'page-session.js'), 'utf8')
  for (const code of [bridgeCode, sessionCode]) {
    assert.doesNotMatch(code, /__flowConnectorNativeCaptcha|__flowConnectorPageSession|__flowConnectorCaptcha|appendChild|createElement|createPolicy|innerHTML/)
  }
})

test('CAPTCHA uses Flow-owned loaded API without injecting scripts, changing prototypes, or mutating window', async () => {
  const code = fs.readFileSync(path.join(root, 'page-bridge.js'), 'utf8')
  let calls = 0
  const pageWindow = {
    WIZ_global_data: { oPEP7c: 'test@example.test', cfb2h: 'b1', FdrFJe: 's1', SNlM0e: 'x1' },
    grecaptcha: { enterprise: { ready: fn => fn(), execute: async () => { calls++; return 'token' } } }
  }
  const initialKeys = Object.getOwnPropertyNames(pageWindow)
  const context = {
    location: { origin: 'https://flow.google.com', pathname: '/projects', href: 'https://flow.google.com/projects' },
    window: pageWindow,
    document: { documentElement: { lang: 'en' }, querySelectorAll: () => [{src:'https://www.google.com/recaptcha/enterprise.js?render=123456789012345678901234'}] },
    URL, URLSearchParams, AbortSignal, setTimeout, clearTimeout
  }
  vm.createContext(context); vm.runInContext(code, context)
  const result = await context.runFlowOperation({operation:'captcha',action:'IMAGE_GENERATION',email:'test@example.test'})
  assert.equal(result.success, true); assert.equal(calls, 1)
  assert.deepEqual(Object.getOwnPropertyNames(pageWindow), initialKeys)
  delete pageWindow.grecaptcha
  const missing = await context.runFlowOperation({operation:'captcha',action:'IMAGE_GENERATION',email:'test@example.test'})
  assert.equal(missing.success, false)
  assert.equal(calls, 1, 'missing library must fail without injection or another execute')
})

test('RPC matches native /u/N endpoint, studio source-path, and page locale without mutating window', async () => {
  const code = fs.readFileSync(path.join(root, 'page-bridge.js'), 'utf8')
  const calls = []
  const pageWindow = {
    WIZ_global_data: {
      oPEP7c: 'owner@example.test',
      cfb2h: 'boq_labs-ai-sandbox-frontend_20261202.00_p0',
      FdrFJe: '5926376002325031894',
      SNlM0e: 'xsrf-val',
      Im6cmf: '/u/2/_/AiSandboxAngularFrontend'
    }
  }
  const initialKeys = Object.getOwnPropertyNames(pageWindow)
  const projectPath = '/u/2/project/920bd487-a4ba-4f63-aeac-0232cfe026e9'
  const context = {
    location: { origin: 'https://flow.google.com', pathname: projectPath, href: 'https://flow.google.com' + projectPath },
    window: pageWindow,
    document: { documentElement: { lang: 'id' }, querySelectorAll: () => [] },
    performance: {
      getEntriesByType: () => [{
        name: 'https://flow.google.com/u/2/_/AiSandboxAngularFrontend/data/batchexecute?rpcids=WuwhI&hl=id&_reqid=2223547&rt=c'
      }]
    },
    fetch: async (url, options) => { calls.push({url, options}); return { ok: true, status: 200, text: async () => 'response' } },
    URL, URLSearchParams, AbortSignal, setTimeout, clearTimeout
  }
  vm.createContext(context); vm.runInContext(code, context)
  const res = await context.runFlowOperation({ operation: 'rpc', rpc_id: 'nzlxg', argument: [], source_path: '/projects', email: 'owner@example.test' })
  assert.equal(res.success, true)
  assert.equal(calls.length, 1)
  const sent = new URL(calls[0].url, 'https://flow.google.com')
  assert.equal(sent.pathname, '/u/2/_/AiSandboxAngularFrontend/data/batchexecute')
  assert.equal(sent.searchParams.get('source-path'), projectPath)
  assert.equal(sent.searchParams.get('hl'), 'id')
  assert.equal(sent.searchParams.get('_reqid'), '2323547')
  assert.equal(sent.searchParams.get('authuser'), null)
  assert.deepEqual(Object.getOwnPropertyNames(pageWindow), initialKeys)
})

test('RPC retries HTTP 400 and ["xsrf",...] replacement cleanly without leaving window globals', async () => {
  const code = fs.readFileSync(path.join(__dirname, '../page-bridge.js'), 'utf8')
  const pageWindow = {
    WIZ_global_data: { oPEP7c: 'owner@example.test', cfb2h: 'bl-old', FdrFJe: 'sid-old', SNlM0e: 'xsrf-old', Im6cmf: '/u/1/_/AiSandboxAngularFrontend' }
  }
  const initialKeys = Object.getOwnPropertyNames(pageWindow)
  const calls = []
  const context = {
    location: { origin: 'https://flow.google.com', pathname: '/u/1/projects', href: 'https://flow.google.com/u/1/projects' },
    window: pageWindow,
    document: { documentElement: { lang: 'en' }, querySelectorAll: () => [] },
    fetch: async (url, options = {}) => {
      calls.push({ url, method: options.method || 'GET', body: options.body || '' })
      if ((options.method || 'GET') === 'GET') {
        return { ok: true, url, text: async () => '<script>var WIZ_global_data = {"oPEP7c":"owner@example.test","cfb2h":"bl-new","FdrFJe":"sid-new","SNlM0e":"xsrf-new","Im6cmf":"/u/1/_/AiSandboxAngularFrontend"};</script>' }
      }
      if (calls.length === 1) return { ok: false, status: 400, text: async () => 'bad request' }
      return { ok: true, status: 200, text: async () => 'ok-frames' }
    },
    URL, URLSearchParams, AbortSignal, setTimeout, clearTimeout
  }
  vm.createContext(context); vm.runInContext(code, context)
  const res = await context.runFlowOperation({ operation: 'rpc', rpc_id: 'nzlxg', argument: [], source_path: '/projects', email: 'owner@example.test' })
  assert.equal(res.success, true)
  assert.equal(calls.filter(c => c.method === 'POST').length, 2)
  assert.equal(new URLSearchParams(calls[2].body).get('at'), 'xsrf-new')
  assert.deepEqual(Object.getOwnPropertyNames(pageWindow), initialKeys)
})
