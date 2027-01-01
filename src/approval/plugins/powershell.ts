import type { Level, ReviewContribution, ReviewPlugin } from '../types.ts'
import { highlightArguments, literal, scriptOf } from '../shared/tokenize.ts'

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
  if (cmd === 'invoke-expression' || cmd === 'iex')
    return { label: '执行动态文本', tone: 'warning' }
  if (write) return { label: write, tone: cmd === 'set-location' ? undefined : 'notice' }
}

export const powershell: ReviewPlugin = {
  id: 'powershell',
  name: 'PowerShell 7',
  match: (context) => !!scriptOf(context),
  analyze(context) {
    const script = scriptOf(context)!
    const out: ReviewContribution[] = highlightArguments(script.launcher ?? [])
    out.push({ kind: 'section', range: script.range })
    for (const { tokens, words } of script.statements) {
      for (const token of tokens) {
        const style = token.kind ?? (token === words[0] ? 'command' : undefined)
        if (style) out.push({ kind: 'highlight', range: token.range, style })
      }
      if (!words.length) continue
      const note = describe(words.map((word, j) => (j === 0 ? literal(word.text) : word.text)))
      if (!note) continue
      out.push({
        kind: 'annotation',
        range: words[0].range,
        label: note.label,
        level: note.tone ?? 'info',
      })
      for (const word of words.slice(1)) {
        const option = word.text.toLowerCase()
        if (option === '-force')
          out.push({ kind: 'annotation', range: word.range, label: '强制选项', level: 'notice' })
        if (option === '-whatif')
          out.push({
            kind: 'annotation',
            range: word.range,
            label: '预演操作，显示将要发生的更改',
            level: 'info',
          })
      }
    }
    return out
  },
}
