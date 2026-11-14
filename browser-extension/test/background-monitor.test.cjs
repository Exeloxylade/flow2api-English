const fs = require('fs'), path = require('path'), vm = require('vm')
const test = require('node:test'), assert = require('node:assert/strict')

async function fixture({ unavailable = false } = {}) {
  const updates = [], samples = [], intervals = [], text = {status: {}, tabs: {}}
  const context = {
    URLSearchParams, location: { search: '' }, Date,
    document: {getElementById: id => text[id]},
    setTimeout: () => 1, setInterval: (fn, ms) => { intervals.push({fn, ms}) },
    chrome: {
      tabs: {
        getCurrent: async () => ({id: 99}),
        query: async () => [{id: 1, autoDiscardable: true}, {id: 2, autoDiscardable: false, frozen: true}],
        update: async (id, patch) => { updates.push({id, patch}) }
      },
      runtime: { sendMessage: async ({type}) => type === 'flow_bridge_status'
        ? unavailable ? undefined : [{email: 'private@example.test', key: 'private-pairing', connected: true, ready: true}]
        : {disconnects: 0, lastCloseCode: null} },
      storage: { local: { get: async () => ({}), set: async value => samples.push(value) } }
    }
  }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../background-monitor.js'), 'utf8'), context)
  for (let i = 0; i < 30; i++) await Promise.resolve()
  return {updates, samples, intervals, text}
}

test('background monitor protects tabs and polls without activation, reload or navigation', async () => {
  const f = await fixture()
  assert.ok(f.updates.some(u => u.id === 1))
  assert.ok(!f.updates.some(u => u.id === 2), 'already protected studio is left alone')
  assert.ok(f.updates.every(u => Object.keys(u.patch).join() === 'autoDiscardable' && u.patch.autoDiscardable === false))
  assert.equal(f.intervals[0].ms, 20000)
  assert.match(f.text.status.textContent, /1 of 1 studios ready/)
  assert.match(f.text.tabs.textContent, /1 frozen/)
})

test('background samples contain counts rather than account identities or pairing keys', async () => {
  const f = await fixture()
  assert.equal(f.samples[0].flowBridgeBackgroundSamples[0].saved, 1)
  assert.ok(!JSON.stringify(f.samples).includes('private'))
})

test('an unavailable extension is reported honestly and is not recorded as ready', async () => {
  const f = await fixture({unavailable: true})
  assert.match(f.text.status.textContent, /unavailable/)
  assert.equal(f.samples.length, 0)
})
