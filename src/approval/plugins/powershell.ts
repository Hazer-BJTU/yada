import type { Level, ReviewContribution, ReviewPlugin } from '../types.ts'
import { literal, scriptOf } from '../shared/tokenize.ts'

const writes = new Map([
  ['set-content', '写入文件'],
  ['add-content', '追加内容'],
  ['out-file', '写入文件'],
  ['new-item', '新建项目'],
  ['copy-item', '复制'],
  ['move-item', '移动'],
  ['rename-item', '重命名'],
  ['set-location', '切换目录'],
])

function describe([name, ...args]: string[]): { label: string; tone?: Level } | undefined {
  const cmd = name.toLowerCase()
  const has = (key: string) => args.some((a) => a.toLowerCase() === key)
  const write = writes.get(cmd)
  if (
    has('-whatif') &&
    (write || /^(remove-item|rm|del|ri|erase|rmdir|rd|clear-content|stop-process)$/.test(cmd))
  )
    return { label: '操作预演' }
  if (/^(remove-item|rm|del|ri|erase|rmdir|rd)$/.test(cmd))
    return { label: has('-recurse') ? '递归删除' : '删除项目', tone: 'warning' }
  if (cmd === 'clear-content') return { label: '清空内容', tone: 'warning' }
  if (cmd === 'stop-process') return { label: '停止进程', tone: 'warning' }
  if (cmd === 'invoke-expression' || cmd === 'iex') return { label: '执行动态文本', tone: 'warning' }
  if (write) return { label: write, tone: cmd === 'set-location' ? undefined : 'notice' }
}

export const powershell: ReviewPlugin = {
  id: 'powershell',
  name: 'PowerShell 7',
  match: (context) => !!scriptOf(context),
  analyze(context) {
    const script = scriptOf(context)!
    const count = script.statements.filter((s) => !s.pipe).length
    const out: ReviewContribution[] = [
      { kind: 'summary', text: 'PowerShell 7 · ' + count + ' 段', priority: 10 },
    ]
    for (const [i, statement] of script.statements.entries()) {
      const { tokens, words, pipe, range } = statement
      out.push({
        kind: 'section',
        range,
        indent: pipe ? 1 : 0,
        label: i === 0 ? script.launcher : undefined,
      })
      for (const token of tokens) {
        const style = token.kind ?? (token === words[0] ? 'command' : undefined)
        if (style) out.push({ kind: 'highlight', range: token.range, style })
      }
      if (!words.length) continue
      const note = describe(words.map((word, j) => (j === 0 ? literal(word.text) : word.text)))
      if (note)
        out.push({
          kind: 'annotation',
          range: words[0].range,
          label: note.label,
          level: note.tone ?? 'info',
        })
      const force = words.find((word) => word.text.toLowerCase() === '-force')
      if (force)
        out.push({ kind: 'annotation', range: force.range, label: '强制选项', level: 'notice' })
    }
    return out
  },
}
