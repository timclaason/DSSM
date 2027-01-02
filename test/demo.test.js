// `npm run demo` is the first thing new contributors run, so make sure it keeps working.
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dssm-demo-test-'))
after(() => fs.rmSync(folder, { recursive: true, force: true }))

function runDemo () {
  const child = spawn(process.execPath, ['scripts/demo.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, NODE_ENV: 'development', DSSM_DB: path.join(folder, 'demo.db3'), PORT: '0', HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Demo did not start:\n${output}`)), 20000)
    child.stdout.on('data', () => {
      const match = output.match(/running at (http:\/\/\S+)/)
      if (match) { clearTimeout(timer); resolve(match[1]) }
    })
  })
  const stop = () => new Promise(resolve => { child.on('exit', resolve); child.kill('SIGTERM') })
  return { ready, stop, output: () => output }
}

async function signIn (url, email) {
  const res = await fetch(`${url}/authentication`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ strategy: 'local', Email: email, Password: 'demo-password' })
  })
  assert.equal(res.status, 201)
  return (await res.json()).accessToken
}

test('the demo fills a fresh site once, and starts it as-is afterwards', async () => {
  const first = runDemo()
  const url = await first.ready
  assert.match(first.output(), /Filled the demo site/)
  assert.match(first.output(), /rosa@example\.com {3}\(administrator\)/)

  const token = await signIn(url, 'rosa@example.com')
  const auth = { Authorization: `Bearer ${token}` }
  const feed = await (await fetch(`${url}/feed`, { headers: auth })).json()
  assert.ok(feed.data.length >= 5)
  // Newest first, and the timeline kept its order.
  const times = feed.data.map(p => Date.parse(p.created_at))
  assert.deepEqual(times, [...times].sort((a, b) => b - a))

  const alerts = await (await fetch(`${url}/alerts`, { headers: auth })).json()
  assert.ok(alerts.unreadCount > 0)
  const alertTimes = alerts.data.map(a => Date.parse(a.created_at))
  assert.deepEqual(alertTimes, [...alertTimes].sort((a, b) => b - a))
  await first.stop()

  const second = runDemo()
  const url2 = await second.ready
  assert.doesNotMatch(second.output(), /Filled the demo site/)
  await signIn(url2, 'theo@example.com')
  await second.stop()
})
