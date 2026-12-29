// Isolated compatibility probe. The model, listeners and storage are local to this run.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve, basename } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import WebSocket from 'ws'
import { PANEL_PROTOCOL, PANEL_SOCKET_PATH } from '@hazer-bjtu/simplex-hub/ui'
import { Conversation, memory } from '../src/conversation.ts'

// Resolve the user's npm installation and Worker without modifying either.
const search = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
function installedFile(relative, override) {
  const files = override ? [resolve(override)] : search.map((dir) => resolve(dir, relative))
  const found = files.find(existsSync)
  if (!found) throw Error('Install the Simplex Hub and Worker first. Missing ' + relative)
  return found
}
const node = process.execPath
const cli = installedFile('node_modules/@hazer-bjtu/simplex-hub/dist/bin/simplex-hub.js', process.argv[2])
const hub = dirname(dirname(cli))
const router = installedFile('simplex.exe', process.argv[3])
const exec = (cmd, ...args) =>
  execFileSync(cmd, args, { windowsHide: true, encoding: 'utf8', timeout: 10000 }).trim()
const version = exec(node, cli, '--version')
assert.equal(version, exec(router, '--version'))
assert.equal(
  exec(router, 'protocol', '--hash'),
  JSON.parse(readFileSync(join(hub, 'protocol/worker-protocol.json'), 'utf8')).fingerprint,
)
const parent = resolve(tmpdir())
const dir = mkdtempSync(join(parent, 'yada-check-'))
const config = join(dir, 'hub.json')
const token = randomUUID()
const session = 'compat'
const content = (raw) => [{ type: 'text', modality: 'text', raw }]
let proc, ws, api, closed
const until = async (pred, message, delay = 20000) => {
  const end = Date.now() + delay
  while (!pred()) {
    if (Date.now() > end || proc.exitCode !== null) throw Error('Timeout or early exit: ' + message)
    await sleep(30)
  }
}
try {
  writeFileSync(
    config,
    JSON.stringify({
      dataDir: join(dir, 'hub'),
      listen: { host: '127.0.0.1', port: 0 },
      panel: { token },
      toolRequests: { host: '127.0.0.1', port: 0 },
      worker: { bin: join(dirname(router), 'simplex_worker.exe') },
      mock: { enabled: true, listen: '127.0.0.1:0', toolCommand: 'Write-Output YADA' },
    }),
  )
  proc = spawn(node, [cli, '--config', config], {
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  closed = once(proc, 'exit')
  let port, provider
  createInterface({ input: proc.stderr }).on('line', (line) => {
    port ||= /panel: http:\/\/127\.0\.0\.1:(\d+)/.exec(line)?.[1]
    provider ||= /mock provider listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(line)?.[1]
  })
  await until(() => port && provider, 'Hub startup')
  const host = '127.0.0.1:' + port
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
  api = async (path, method = 'GET', body) => {
    const res = await fetch('http://' + host + '/api/' + path, {
      method,
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    })
    const data = await res.json()
    if (!res.ok || data.ok === false) throw Error(path + ' ' + (data.message || data.error || res.status))
    return data
  }
  const meta = await api('meta')
  assert.equal(meta.protocol.name, PANEL_PROTOCOL.name)
  assert.equal(meta.protocol.version, PANEL_PROTOCOL.version)
  const launch = {
    management: {
      target: { kind: 'local' },
      executable: router,
      cwd: dir,
      env: {},
      root: join(dir, 'work'),
    },
  }
  const worker = {
    providers: {
      primary: {
        plugin: 'deepseek',
        model: 'mock-auto',
        endpoint: { base_url: provider, auth: { scheme: 'none' } },
      },
    },
    driver_model: 'primary',
    modality_assist_model: 'primary',
    client: { endpoint: '{{hub.events_endpoint}}' },
    security: { confirmation: { endpoint: '{{hub.confirm_endpoint}}' } },
    persistence: { enabled: true, backend: 'sqlite', directory: '{{session.directory}}' },
    tools: {
      intrinsic: [
        'process',
        'reading',
        'editing',
        'archive_memory',
        'modality_assist',
        'hub_remote_call',
      ],
    },
    hub_remote_call: { endpoint: '{{hub.tools_endpoint}}', tools: [{ builtin: 'ask_user' }] },
  }
  for (const [kind, doc] of Object.entries({ launch, worker })) {
    const text = JSON.stringify(doc)
    await api('configurations/' + kind + '/validate', 'POST', { text })
    await api('configurations/' + kind + '/compat', 'PUT', { text, revision: null })
  }
  await api('sessions', 'POST', { session, spec: { launchConfig: 'compat', workerConfig: 'compat' } })
  await api('sessions/compat/start', 'POST', {})
  let s
  for (let i = 0; i < 100; i++) {
    s = (await api('sessions/compat')).session
    if (s.connected && s.identity?.state === 'live' && s.worker_capabilities) break
    await sleep(150)
  }
  assert.ok(
    s.connected && s.worker_capabilities?.includes('steer') && meta.capabilities.includes('steer'),
  )
  ws = new WebSocket('ws://' + host + PANEL_SOCKET_PATH, { headers })
  let view,
    options,
    welcomed = false,
    historyPages = 0,
    historyDone = false,
    compactHistory = false
  const wire = (message) => ws.send(JSON.stringify({ v: 1, session, ...message }))
  ws.on('message', (bytes) => {
    const frame = JSON.parse(bytes.toString('utf8'))
    if (frame.type === 'welcome') {
      assert.equal(frame.hub.transcript_epoch, meta.transcript_epoch)
      welcomed = true
    }
    if (frame.envelope?.event === 'options') options = frame.envelope.data
    if (frame.envelope?.event === 'history') {
      historyPages++
      const d = frame.envelope.data
      if (d.total === 2 && d.next === 2) historyDone = true
      if (view?.compactResult && d.total === 0) compactHistory = true
    }
    view?.receive(frame)
  })
  await until(() => welcomed, 'panel handshake')
  view = new Conversation(s, meta, memory(), async (op, f) => {
    const request_id = f.request
    if (op === 'watch')
      wire({ type: 'subscribe', request_id, paged: true, replace: true, since: f.since })
    else if (op === 'options') wire({ type: 'signal', operation: 'options' })
    else if (op === 'history')
      wire({
        type: 'history',
        request_id,
        start: f.start,
        step: f.step,
        limit: 10,
        user_cursor: f.cursor,
      })
    else if (op === 'compact')
      wire({ type: 'input', operation: 'compact', request_id, options: f.options })
    else if (op === 'input')
      wire({
        type: f.run ? 'signal' : 'input',
        operation: f.run ? 'steer' : undefined,
        run_id: f.run,
        request_id,
        content: content(f.text),
        options: f.options,
      })
    else if (op === 'confirm')
      wire({ type: 'confirmation', request_id, decision: 'denied', confirmation_id: f.prompt })
    else throw Error('Unexpected operation')
  })
  view.attach()
  await until(() => view.ready, 'subscription')
  await until(() => view.mem.options.state === 'ready', 'runtime options')
  const menu = view.mem.options.menu
  const model = menu.model.values.at(-1),
    effort = menu.effort.values.at(-1)
  assert.ok(model && effort)
  assert.ok(view.choose({ field: 'model', value: model }))
  assert.ok(view.choose({ field: 'reasoning_effort', value: effort }))
  assert.ok(view.choose({ field: 'approval', value: 'ask' }))
  assert.ok(view.submit('first', view.target))
  await until(() => view.prompts.some((p) => p.verified), 'mock tool request')
  assert.ok(view.choose({ field: 'approval', value: 'deny' }))
  assert.ok(view.choose({ field: 'reasoning_effort', value: menu.effort.values[0] }))
  const inputs = Array.from({ length: 64 }, (_, i) => '补充 ' + i + ' ' + '世界'.repeat(380))
  for (const [i, text] of inputs.entries()) {
    assert.ok(view.submit(text, view.target))
    await until(() => view.pending === i + 1, 'pending ' + i, 5000)
  }
  view.decide(view.prompts[0], false)
  await until(() => !view.run && historyDone, 'commit and paged history')
  assert.equal(view.error, '')
  assert.equal(view.pending, 0)
  const users = view.mem.lines.filter((l) => l.role === 'user')
  assert.equal(users.length, 2)
  assert.ok(users[1].text === inputs.join('\n\n'), 'UTF-8 continuation or delivery order mismatch')
  options = undefined
  view.requestOptions()
  await until(() => options, 'effective worker options')
  assert.equal(options.model.current.model, model)
  assert.equal(options.model.current.reasoning_effort, effort)
  assert.equal(options.confirmation.current.mode, 'ask')
  assert.equal(view.mem.options.menu.approval, 'deny')
  const previousRun = view.completedRun
  view.setDraft('保留这行草稿')
  assert.ok(view.compact(view.target))
  assert.equal(view.compact(view.target), false)
  await until(() => !view.compacting, 'context compaction')
  assert.equal(view.error, '')
  assert.equal(view.warning, '')
  assert.ok(view.compactResult?.summary)
  assert.equal(view.compactResult.turns, 2)
  await until(() => compactHistory, 'history after compaction')
  assert.equal(view.displayed.length, 0)
  assert.equal(view.mem.draft, '保留这行草稿')
  assert.equal(view.completedRun, previousRun)
  assert.equal(view.liveRun, '')
  console.log(
    'PASS Simplex ' +
      version +
      ' / Panel v1 / local process / turn settings / deny tool / 64 steering messages / compact / history pages ' +
      historyPages,
  )
} finally {
  ws?.close()
  if (api) await api('sessions/compat/stop', 'POST', {}).catch(() => {})
  if (proc && proc.exitCode === null) proc.kill()
  if (closed) await closed
  if (dirname(dir) === parent && basename(dir).startsWith('yada-check-'))
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
