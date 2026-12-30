import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeRequest } from '../src/decisions.ts'
import { enhance } from '../src/approval/index.ts'
import { plugins } from '../src/approval/registry.ts'
import { git } from '../src/approval/plugins/git.ts'
import { powershell } from '../src/approval/plugins/powershell.ts'
import { editReview } from '../src/approval/plugins/text-edit.ts'
import { scriptOf } from '../src/approval/shared/tokenize.ts'
import { source } from '../src/approval/shared/fields.ts'
import type {
  ReviewContext,
  ReviewPlugin,
  ReviewRow,
  ReviewContribution,
} from '../src/approval/types.ts'

const request = (name: string, args: Record<string, unknown>): ReviewContext => ({
  tool: { name, arguments: args },
  truncated: false,
})
const run = (command: string) => request('run_command', { command })
function script(command: string) {
  const result = enhance(run(command))
  assert.ok(result)
  return result.view.rows
}
const text = (row: ReviewRow) => row.fragments.map((t) => t.text).join('')
const note = (line: string) => script(line)[0].notes[0]

test('PowerShell keeps pipeline stages together, preserving chain operators and redirection', () => {
  const steps = script(
    'Get-ChildItem 2>&1 |\r\n Where-Object { $_.Name -match ";"; $_ } | Select-Object Name && git diff || git status',
  )
  assert.deepEqual(
    steps.map((s) => !!s.indent),
    [false, true, true, false, false],
  )
  assert.deepEqual(steps.map(text), [
    'Get-ChildItem 2>&1',
    '|\r\n Where-Object { $_.Name -match ";"; $_ }',
    '| Select-Object Name',
    '&& git diff',
    '|| git status',
  ])
  assert.equal(steps[3].notes[0]?.label, '比较差异')
  assert.deepEqual(
    script('Get-Item a\n| Select-Object Name').map((s) => !!s.indent),
    [false, true],
  )
  assert.equal(script('Get-Item a ' + '\x60' + '\n  -Force').length, 1)
})

test('text resembling a command in prose, comments, quotes and here-strings stays text', () => {
  const steps = script(
    [
      '# git push --force',
      'Write-Output "git clean -fdx; git reset --hard";',
      "git commit -m 'it''s about git push --force; do not split'",
      '<# git add .; git push #>',
      "$doc=@'\nHere is 'a quote'; git push --force\n'@",
      '$msg = @"\nx || git clean -fdx\n"@',
      'Write-Output a\x60;b; git status',
    ].join('\n'),
  )
  assert.deepEqual(steps.map((s) => s.notes[0]?.label).filter(Boolean), ['创建提交', '查看状态'])
  assert.ok(steps[0].fragments.some((t) => t.style === 'comment'))
  assert.ok(steps[0].fragments.some((t) => t.style === 'string'))
  assert.equal(note('Write-Output "git push --force"'), undefined)
  assert.equal(note('Write-Output "a\x60"; git clean -f"'), undefined)
  assert.equal(note('git commit -m "--amend"')?.label, '创建提交')
  assert.equal(note('git add -- --force')?.label, '暂存修改')
})

test('Git decorators run only at a command position and distinguish flags by subcommand', () => {
  const cases: [string, string][] = [
    ['git status --short', '查看状态'],
    ['git -C "D:\\my repo" --no-pager log', '查看历史'],
    ['$staged = git diff --cached', '比较差异'],
    ['git -c core.autocrlf=false add src', '暂存修改'],
    ['git commit -n -m "update"', '跳过提交检查'],
    ['git commit --amend', '修改上次提交'],
    ['git push -u origin main', '远程推送 · origin/main'],
    ['git push -n origin main', '推送预演'],
    ['git clean -ndx', '清理未跟踪文件预演'],
    ['git switch topic', '切换分支'],
    ['git rebase main', '变基'],
    ['Remove-Item -Recurse -WhatIf .\\build', '操作预演'],
  ]
  for (const [command, label] of cases) assert.equal(note(command)?.label, label, command)
  for (const command of [
    '& "D:\\Program Files\\Git\\bin\\git.exe" push --force-with-lease origin topic',
    'git push -f origin main',
    'git reset --hard HEAD',
    'git clean -fdx',
    'git branch -D temp',
    'Remove-Item -Recurse -Force .\\build',
    'Clear-Content .\\log',
  ])
    assert.equal(note(command)?.level, 'warning', command)
  assert.equal(note('mygit push --force'), undefined)
  assert.equal(note("Remove-Item -LiteralPath '-WhatIf'")?.level, 'warning')
  assert.equal(note('git push "--force" origin main')?.level, 'warning')
  assert.equal(note('git push https://name@example.invalid/project main')?.label, '远程推送')
})

test('spawned Git keeps literal argv distinct, and only simple pwsh -Command payloads are split', () => {
  const spawn = (executable: string, argv: string[]) =>
    enhance(request('spawn_process', { executable, arguments: argv }))
  const git = spawn('git.exe', ['commit', '-m', 'hello; git clean -fd', ''])
  assert.ok(git)
  const rows = git.view.rows
  assert.equal(rows.length, 1)
  assert.equal(rows[0].notes[0].label, '创建提交')
  assert.equal(text(rows[0]), 'git.exe commit -m "hello; git clean -fd" ""')
  assert.equal(git.annotations[0].range?.field, '/arguments/0')
  const ps = spawn('pwsh.exe', ['-NoProfile', '-Command', 'git status; git add .'])
  assert.ok(ps && ps.sections.length === 2)
  assert.equal(ps.sections[0].range.field, '/arguments/2')
  assert.equal(spawn('pwsh', ['-File', 'build.ps1']), undefined)
  assert.equal(spawn('other.exe', ['git', 'push']), undefined)
})

test('unhandled signatures, broken scripts and excessive work fall back to the original', () => {
  for (const command of [
    'git status; "open',
    'Get-Item (',
    'echo --% x; git push',
    'echo x;'.repeat(502),
  ])
    assert.equal(enhance(run(command)), undefined)
  assert.equal(enhance(request('extension', { command: 'git push' })), undefined)
  assert.equal(enhance(request('ptc_execute', {})), undefined)
  const input = run('git status')
  const broken = () => {
    throw Error('not available')
  }
  const result = enhance(input, [
    { id: 'broken-match', name: 'test', match: broken, analyze: broken },
    { id: 'broken-analysis', name: 'test', match: () => true, analyze: broken },
    git,
  ])
  assert.ok(result)
  assert.equal(result.annotations[0].label, '查看状态')
  assert.equal(text(result.view.rows[0]), 'git status')
})

test('plain text diff preserves empty replacements, line endings, spaces and Unicode', () => {
  const before = 'unchanged\n  value = 30\n原文 😃\r\n'
  const after = 'unchanged\n  value = 120\n原文 😃\n'
  const diff = editReview(before, after)!
  assert.equal(diff.added, 2)
  assert.equal(diff.removed, 2)
  assert.deepEqual(
    diff.blocks.map((b) => b.kind),
    ['same', 'remove', 'add'],
  )
  const [old, next] = diff.blocks.slice(1).map((block) => block.lines)
  assert.equal(old[0].parts?.find((p) => p.changed)?.text, '30')
  assert.equal(next[0].parts?.find((p) => p.changed)?.text, '120')
  assert.equal(old[1].showEnding, true)
  assert.equal(next[1].ending, 'LF')
  const deletion = editReview('abc\n', '')!
  assert.equal(deletion.added, 0)
  assert.equal(deletion.removed, 1)
  assert.equal(editReview('abc', 'abc')!.removed, 0)
  assert.equal(editReview('a\n'.repeat(500), 'b\n'.repeat(500)), undefined)
  const request = describeRequest({
    call: { name: 'str_replace_edit', arguments: { path: 'demo.txt', old_text: before, new_text: '' } },
  } as Parameters<typeof describeRequest>[0])
  assert.equal(enhance(request.context)?.diffs[0].before, '/old_text')
  assert.equal(request.diff?.next, '')
  assert.equal(JSON.parse(request.args).old_text, before)
})

const plugin = (id: string, ...items: ReviewContribution[]): ReviewPlugin => ({
  id,
  name: id,
  match: () => true,
  analyze: () => items,
})
const span = (start: number, end: number, field = '/command') => ({ field, start, end })

test('flat plugins share a single source scan and compose independently of registration order', () => {
  const input = run("Write-Output '本地🪼'; git push --force origin main")
  const review = enhance(input, [powershell, git])!
  assert.deepEqual(review, enhance(input, [git, powershell]))
  assert.deepEqual(
    review.summaries.map((s) => s.plugin),
    ['powershell', 'git'],
  )
  assert.equal(review.summary?.text, 'PowerShell 7 · 2 段')
  assert.equal(review.sections.length, 2)
  const warning = review.annotations.find((a) => a.level === 'warning')!
  const range = warning.range!
  assert.equal(warning.plugin, 'git')
  assert.equal(source(review.original, range.field)?.slice(range.start, range.end), '--force')
  assert.ok(
    review.view.rows[1].fragments.some(
      (f) => f.text === '--force' && f.style === 'option' && f.level === 'warning',
    ),
  )
  assert.equal(enhance(input, [git])?.annotations[0].label, '强制推送 · origin/main')
  assert.equal(enhance(input, [powershell])?.annotations.length, 0)
  assert.equal(scriptOf(review.original), scriptOf(review.original))
  assert.ok(Object.isFrozen(scriptOf(review.original)?.statements[0].tokens))
  assert.deepEqual(
    script('Remove-Item -Recurse -Force ./output')[0].notes.map((a) => a.label),
    ['递归删除', '强制选项'],
  )
})

test('summary priority, complete per-field layouts and deduplication are independent', () => {
  const input = run('one; two')
  const first = plugin(
    'one',
    { kind: 'summary', text: 'primary', priority: 10 },
    { kind: 'section', range: span(0, 8) },
    { kind: 'annotation', range: span(5, 8), label: 'same', level: 'info', priority: 100 },
    { kind: 'annotation', range: span(5, 8), label: 'another', level: 'warning' },
  )
  const second = plugin(
    'two',
    { kind: 'summary', text: 'secondary' },
    { kind: 'summary', text: 'primary' },
    { kind: 'section', range: span(0, 4), priority: 2 },
    { kind: 'section', range: span(5, 8), priority: 2 },
    { kind: 'annotation', range: span(5, 8), label: 'same', level: 'warning' },
    { kind: 'annotation', label: 'global', level: 'notice' },
  )
  const invalid = plugin('partial', { kind: 'section', range: span(5, 8), priority: 999 })
  const m = enhance(input, [invalid, second, first])!
  assert.equal(m.summary?.plugin, 'one')
  assert.deepEqual(
    m.summaries.map((s) => s.text),
    ['primary', 'secondary'],
  )
  assert.deepEqual(
    m.sections.map((s) => s.plugin),
    ['two', 'two'],
  )
  const view = m.view
  assert.deepEqual(view.rows.map(text), ['one;', 'two'])
  assert.equal(view.global[0].label, 'global')
  assert.deepEqual(view.targets.map((n) => n.label).sort(), ['another', 'same'])
  assert.ok(view.rows[1].notes.every((n) => n.level === 'warning'))
  assert.equal(view.rows[1].notes.length, 2)
  assert.equal(text(enhance(input, [invalid])!.view.rows[0]), 'one; two')
})

test('overlapping syntax styles split at UTF-16 boundaries and warnings keep a separate layer', () => {
  const sourceText = 'ab😀cd'
  const m = enhance(run(sourceText), [
    plugin('broad', { kind: 'highlight', style: 'string', range: span(0, 6), priority: 100 }),
    plugin(
      'nested',
      { kind: 'highlight', style: 'command', range: span(2, 4) },
      { kind: 'highlight', style: 'emphasis', range: span(2, 4), priority: 2 },
      { kind: 'annotation', label: 'focus', level: 'warning', range: span(2, 5) },
      { kind: 'highlight', style: 'option', range: span(3, 4) },
      { kind: 'annotation', label: 'out-of-bounds', level: 'warning', range: span(4, 7) },
    ),
  ])!
  const row = m.view.rows[0]
  assert.equal(text(row), sourceText)
  assert.deepEqual(
    row.fragments.map((f) => [f.text, f.style, f.level]),
    [
      ['ab', 'string', undefined],
      ['😀', 'emphasis', 'warning'],
      ['c', 'string', 'warning'],
      ['d', 'string', undefined],
    ],
  )
  assert.equal(m.annotations.length, 1)
  assert.equal(source(request('x', { 'a/b': [{ '~k': 'test' }] }), '/a~1b/0/~0k'), 'test')
  assert.equal(source(run('x'), '/__proto__/constructor'), undefined)
})

test('file diffs preserve overlays, reject invented text and outrank plain sections on those fields', () => {
  const input = request('str_replace_edit', {
    old_text: 'line\nport = 30',
    new_text: 'line\nport = 80',
  })
  const m = enhance(input)!
  const rogue = plugin('bad-diff', { ...m.diffs[0], priority: 100, blocks: [] })
  const extra = plugin(
    'review',
    { kind: 'section', range: span(0, 14, '/new_text') },
    { kind: 'highlight', style: 'number', range: span(12, 14, '/new_text') },
    { kind: 'annotation', range: span(12, 14, '/new_text'), label: 'check', level: 'warning' },
    { kind: 'annotation', range: span(0, 4, '/old_text'), label: 'context', level: 'notice' },
  )
  const combined = enhance(input, [extra, rogue, ...plugins])!
  assert.equal(combined.diffs[0].plugin, 'text-edit')
  assert.equal(combined.sections.length, 0)
  const view = combined.view
  const blocks = view.edits[0].blocks
  assert.equal(blocks[0].lines[0].notes[0].label, 'context')
  const row = blocks.at(-1)!.lines[0]
  assert.equal(text(row), 'port = 80')
  assert.ok(
    row.fragments.some(
      (f) => f.text === '80' && f.style === 'number' && f.changed && f.level === 'warning',
    ),
  )
  assert.equal(view.targets[0].label, 'check')
})

test('plugins cannot change the caller or another plugin’s input, and truncated calls bypass all plugins', () => {
  const args = { executable: 'git', arguments: ['status'] }
  const input = request('spawn_process', args)
  let called = 0
  const mutator: ReviewPlugin = {
    id: 'throws',
    name: 'throws',
    match() {
      called++
      return true
    },
    analyze({ tool }) {
      ;(tool.arguments.arguments as string[])[0] = 'push'
      return []
    },
  }
  const result = enhance(input, [mutator, git])!
  assert.equal(result.annotations[0].label, '查看状态')
  assert.deepEqual(args.arguments, ['status'])
  assert.ok(!Object.isFrozen(args.arguments))
  assert.equal(enhance({ ...input, truncated: true }, [mutator, git]), undefined)
  assert.equal(called, 1)
})
