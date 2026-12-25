import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parse } from 'yaml'
import { readWorker, readLaunch, writeWorker, writeLaunch, newProvider } from '../src/config.ts'

const file = `# 保留说明
providers:
  main:
    plugin: chat-completions
    model: original # my chosen model
    endpoint:
      base_url: https://example.com
      auth: {scheme: bearer, api_key: "\${MY_SECRET}"}
    config: {seed: 9007199254740993}
  second: {plugin: deepseek, model: aux}
driver_model: main
client: {endpoint: "{{hub.events_endpoint}}"}
tools:
  intrinsic: [reading, custom]
persistence: {enabled: true, backend: sqlite, directory: "{{session.directory}}"}
extension: {future_field: "untouched"}
`
test('model changes preserve comments, references, other providers and large integers', () => {
  const next = readWorker(file)
  next.providers[0].model = 'updated'
  const out = writeWorker(file, next)
  for (const fragment of [
    '# 保留说明',
    '# my chosen model',
    '${MY_SECRET}',
    '9007199254740993',
    '{{session.directory}}',
  ])
    assert.ok(out.includes(fragment), fragment)
  const actual = parse(out)
  assert.equal(actual.providers.main.model, 'updated')
  assert.equal(actual.providers.second.model, 'aux')
  assert.deepEqual(actual.tools.intrinsic, ['reading', 'custom'])
  assert.equal(actual.extension.future_field, 'untouched')
})
test('stored API keys stay out of the form and cannot be reused silently at another origin', () => {
  const original = file.replace('${MY_SECRET}', 'private-value')
  const next = readWorker(original)
  assert.ok(!JSON.stringify(next).includes('private-value'))
  assert.ok(writeWorker(original, next).includes('private-value'))
  next.providers[0].url = 'https://another.example'
  assert.throws(() => writeWorker(original, next), /重新指定密钥/)
  next.providers[0].auth = 'none'
  assert.ok(!writeWorker(original, next).includes('private-value'))
})
test('editing a template creates usable roles and a compatible request path', () => {
  const source = `providers:
  YOUR_PROVIDER:
    plugin: YOUR_PROVIDER_PLUGIN
    model: YOUR_MODEL
    endpoint:
      base_url: YOUR_PROVIDER_BASE_URL
      request_path: YOUR_REQUEST_PATH
      auth: {scheme: bearer, api_key: "\${MODEL_API_KEY}"}
driver_model: YOUR_PROVIDER
tools: {intrinsic: [reading, hub_remote_call]}`
  const next = readWorker(source)
  next.providers[0].model = 'some-model'
  next.providers[0].url = 'https://example.org/v1'
  next.providers.push({ ...newProvider('extra'), model: 'vision', url: 'https://extra.example' })
  next.vision = 'extra'
  const parsed = parse(writeWorker(source, next))
  assert.equal(parsed.driver_model, 'primary')
  assert.equal(parsed.providers.primary.endpoint.request_path, '/chat/completions')
  assert.equal(parsed.providers.extra.endpoint.auth.api_key, '${MODEL_API_KEY}')
  assert.equal(parsed.hub_remote_call.endpoint, '{{hub.tools_endpoint}}')
})
test('explicit desktop profiles retain ordinary remote tools and do not grant access', () => {
  const next = readWorker(file)
  next.tools.push('hub_remote_call', 'modality_assist')
  next.desktop = 'reference'
  assert.throws(() => writeWorker(file, next), /视觉模型/)
  next.vision = 'second'
  const ref = writeWorker(file, next)
  assert.equal(parse(ref).hub_remote_call.tools.at(-1).schema_file, 'computer-use.yaml')
  next.desktop = 'direct'
  const direct = parse(writeWorker(ref, next))
  assert.equal(direct.hub_remote_call.tools.length, 6)
  assert.equal(direct.hub_remote_call.tools.at(-1).schema_file, 'computer-use-direct.yaml')
  assert.equal(direct.providers.main.endpoint.extras.multimodal_tool_results, true)
  assert.ok(!direct.computerUse)
})
test('local profile editing preserves unrelated JSONC properties', () => {
  const local = `{
    // keep this
    "management":{"target":{"kind":"local"},"cwd":"D:/data","root":"D:/alloc","executable":"simplex","env":{"TEST":"kept"}},
    "worker":{"threads":2,"stopTimeoutMs":8000}
  }`
  const next = readLaunch(local)
  next.threads = 8
  const result = writeLaunch(local, next)
  assert.ok(result.includes('// keep this') && result.includes('kept') && result.includes('8000'))
  assert.equal(readLaunch(result).threads, 8)
  for (const type of ['ssh', 'docker', 'remote'])
    assert.throws(() => readLaunch(local.replace('local', type)))
  assert.throws(() => writeLaunch(local, { ...next, cwd: 'D:relative' }))
})
