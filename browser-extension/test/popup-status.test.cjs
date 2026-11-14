const fs = require('fs')
const vm = require('vm')
const path = require('path')
const test = require('node:test')
const assert = require('node:assert/strict')

function fixture() {
  const node = () => ({ children: [], textContent: '', disabled: false,
    append(...children) { this.children.push(...children) },
    appendChild(child) { this.children.push(child) },
    replaceChildren() { this.children = []; this.textContent = '' },
    addEventListener() {}, setAttribute() {}, removeAttribute() {} })
  const elements = Object.fromEntries(['connect','all','status','code','accounts','shortcut'].map(id => [id, node()]))
  const timers = [], cleared = [], listeners = {}
  let list = [{ key: '8775:1', email: 'test@example.test', port: 8775, connected: false, ready: false }]
  let failed = false
  const context = {
    document: { getElementById: id => elements[id], createElement: node },
    window: { addEventListener: (event, callback) => { listeners[event] = callback } },
    chrome: { runtime: { sendMessage: async () => { if (failed) throw Error('offline'); return list } } },
    setInterval: callback => { timers.push(callback); return timers.length },
    clearInterval: id => { cleared.push(id) }
  }
  vm.createContext(context)
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../popup.js'), 'utf8'), context)
  return { elements, timers, cleared, listeners, setList: value => { list = value }, fail: value => { failed = value }, state: () => elements.accounts.children[0].children[1].children[0].textContent }
}

test('an open popup updates automatically when accounts reconnect', async () => {
  const f = fixture()
  await new Promise(setImmediate)
  assert.equal(f.state(), 'Disconnected from app')
  assert.equal(f.timers.length, 1, 'popup must refresh without being closed and reopened')
  f.setList([{ key: '8775:1', email: 'test@example.test', port: 8775, connected: true, ready: true }])
  await f.timers[0]()
  assert.equal(f.state(), 'Connected · Flow studio ready')
  assert.equal(f.elements.accounts.children[0].children[0].className, 'dot on')
  f.listeners.unload()
  assert.equal(f.cleared.length, 1)
})

test('the popup distinguishes an unloaded studio from a disconnected app and recovers after status errors', async () => {
  const f = fixture()
  await new Promise(setImmediate)
  f.setList([{ key: '8775:1', email: 'test@example.test', port: 8775, connected: true, ready: false }])
  await f.timers[0]()
  assert.equal(f.state(), 'Connected · studio not ready')
  assert.equal(f.elements.accounts.children[0].children[0].className, 'dot waiting')
  f.fail(true)
  await f.timers[0]()
  assert.match(f.elements.accounts.textContent, /status unavailable/)
  f.fail(false)
  await f.timers[0]()
  assert.equal(f.state(), 'Connected · studio not ready')
})
