'use strict'
const fs = require('fs'), path = require('path'), vm = require('vm')
const test = require('node:test'), assert = require('node:assert/strict')
const root = path.join(__dirname, '..')

test('connector no longer installs the global bind/CAPTCHA capture hook', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json')))
  assert.ok(!(manifest.content_scripts || []).some(c => c.js.includes('page-captcha.js')))
  const code = fs.readFileSync(path.join(root, 'page-bridge.js'), 'utf8')
  assert.doesNotMatch(code, /__flowConnectorNativeCaptcha|appendChild|createElement|createPolicy/)
})

test('CAPTCHA uses Flow-owned loaded API without injecting scripts or changing prototypes', async () => {
  const code = fs.readFileSync(path.join(root, 'page-bridge.js'), 'utf8')
  let calls = 0
  const context = {
    location: { origin: 'https://flow.google.com', href: 'https://flow.google.com/projects' },
    window: { __flowConnectorPageSession: { read: async () => ({email:'test@example.test'}) }, grecaptcha: { enterprise: { ready: fn => fn(), execute: async () => { calls++; return 'token' } } } },
    document: { querySelectorAll: () => [{src:'https://www.google.com/recaptcha/enterprise.js?render=123456789012345678901234'}] },
    URL, setTimeout, clearTimeout
  }
  vm.createContext(context); vm.runInContext(code, context)
  const result = await context.runFlowOperation({operation:'captcha',action:'IMAGE_GENERATION',email:'test@example.test'})
  assert.equal(result.success, true); assert.equal(calls, 1)
  delete context.window.grecaptcha
  const missing = await context.runFlowOperation({operation:'captcha',action:'IMAGE_GENERATION',email:'test@example.test'})
  assert.equal(missing.success, false)
  assert.equal(calls, 1, 'missing library must fail without injection or another execute')
})
