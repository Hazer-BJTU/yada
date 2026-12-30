import type { Level, ReviewContribution, ReviewPlugin } from '../types.ts'
import { literal, processArgs, scriptOf, type Token } from '../shared/tokenize.ts'

const labels = new Map<string, string>([
  ['status', '查看状态'],
  ['diff', '比较差异'],
  ['log', '查看历史'],
  ['show', '查看对象'],
  ['add', '暂存修改'],
  ['commit', '创建提交'],
  ['reset', '重置'],
  ['clean', '清理未跟踪文件'],
  ['switch', '切换分支'],
  ['checkout', '检出'],
  ['restore', '还原文件'],
  ['merge', '合并分支'],
  ['rebase', '变基'],
  ['fetch', '获取远端更新'],
  ['pull', '拉取更新'],
  ['push', '推送'],
  ['rm', '移除文件'],
  ['revert', '撤销提交'],
  ['cherry-pick', '挑选提交'],
])
const takesValue = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env'])

export function isGit(executable: string) {
  return /(?:^|[\\/])git(?:\.exe)?$/i.test(executable)
}

function describe(words: string[]) {
  let index = 1
  while (words[index]?.startsWith('-')) {
    const option = words[index++]
    if (takesValue.has(option)) index++
    else if (
      !/^(?:-[Cc].+|--(?:git-dir|work-tree|namespace|config-env)=.+|--no-pager|--paginate|-p|--bare|--literal-pathspecs)$/.test(
        option,
      )
    )
      return
  }
  const sub = words[index]
  if (!sub) return
  const end = words.indexOf('--', index + 1)
  const args: string[] = []
  const positions: number[] = []
  for (let i = index + 1; i < (end < 0 ? words.length : end); i++) {
    const arg = words[i]
    if (sub === 'commit' && ['-m', '--message', '-F', '--file', '-C', '-c'].includes(arg)) i++
    else if (sub === 'push' && ['-o', '--push-option', '--receive-pack', '--exec'].includes(arg)) i++
    else {
      args.push(arg)
      positions.push(i)
    }
  }
  const has = (key: string) => args.includes(key)
  const short = (letter: string) => args.some((s) => /^-[a-zA-Z]+$/.test(s) && s.includes(letter))
  const tag = (label: string, level: Level = 'info', flag?: RegExp) => ({
    label,
    level,
    index,
    sub,
    anchor: flag ? (positions[args.findIndex((a) => flag.test(a))] ?? index) : index,
  })
  const label = labels.get(sub)
  if (has('--help') || has('-h')) return tag('查看帮助')
  const dryRun = ['push', 'clean', 'add', 'rm'].includes(sub) && short('n')
  if ((dryRun || (label && has('--dry-run'))) && !has('--no-dry-run'))
    return tag((label ?? sub) + '预演')
  if (sub === 'push') {
    // Only echo unambiguous literal names, never a URL, credentials or an option value.
    const names = args.filter((s) => !s.startsWith('-'))
    const target =
      names.length === 2 &&
      names.every((s) => /^[\w./-]{1,48}$/.test(s)) &&
      args.every(
        (s) =>
          !s.startsWith('-') ||
          ['-u', '--set-upstream', '-f', '--force', '--force-with-lease'].includes(s),
      )
        ? ' · ' + names.join('/')
        : ''
    if (has('--mirror')) return tag('镜像推送', 'warning', /^--mirror$/)
    if (has('--delete') || short('d') || names.some((s) => s.startsWith(':')))
      return tag('删除远端引用', 'warning', /^(?:--delete$|-[a-zA-Z]*d|:)/)
    if (has('--force') || short('f') || names.some((s) => s.startsWith('+')))
      return tag('强制推送' + target, 'warning', /^(?:--force$|-[a-zA-Z]*f|\+)/)
    if (args.some((s) => /^--force-with-lease(?:=|$)/.test(s)))
      return tag('带租约强制推送' + target, 'warning', /^--force-with-lease(?:=|$)/)
    return tag('远程推送' + target, 'notice')
  }
  if (sub === 'reset' && has('--hard')) return tag('硬重置工作区', 'warning', /^--hard$/)
  if (sub === 'clean') {
    if (short('X')) return tag('清理被忽略的文件', 'warning')
    return tag(short('x') ? '清理未跟踪及忽略文件' : '清理未跟踪文件', 'warning')
  }
  if (sub === 'branch' && (short('D') || short('d') || has('--delete')))
    return tag('删除分支', 'warning')
  if (sub === 'commit' && (has('--no-verify') || has('-n'))) return tag('跳过提交检查', 'notice')
  if (sub === 'commit' && has('--amend')) return tag('修改上次提交', 'notice')
  if (sub === 'rm') return tag(has('--cached') ? '从索引移除' : '移除文件', 'warning')
  if (label) return tag(label, ['status', 'diff', 'log', 'show'].includes(sub) ? undefined : 'notice')
  return tag('Git')
}

function isGitStep(words: readonly Token[]) {
  return words.length > 0 && isGit(literal(words[0].text))
}

export const git: ReviewPlugin = {
  id: 'git',
  name: 'Git',
  match(context) {
    const process = processArgs(context)
    return (
      !!(process && isGit(process.executable)) ||
      !!scriptOf(context)?.statements.some((s) => isGitStep(s.words))
    )
  },
  analyze(context) {
    const out: ReviewContribution[] = []
    const actions: string[] = []
    function mark(words: readonly Token[], shell: boolean) {
      // Quotes delimit shell words. In literal argv they are data.
      const note = describe(words.map((t) => (shell ? literal(t.text) : t.text)))
      if (!note) return
      const range = words[note.index].range
      out.push({ kind: 'highlight', range, style: 'command', priority: 10 })
      out.push({
        kind: 'annotation',
        range: words[note.anchor].range,
        label: note.label,
        level: note.level,
      })
      actions.push(note.level === 'info' ? '' : note.sub)
    }
    const process = processArgs(context)
    if (process && isGit(process.executable)) {
      const words = [process.executable, ...process.argv].map((text, i) => ({
        text,
        range: { field: i === 0 ? '/executable' : '/arguments/' + (i - 1), start: 0, end: text.length },
      }))
      for (const [i, word] of words.entries()) {
        out.push({ kind: 'section', range: word.range, format: 'argument' })
        if (!i || word.text.startsWith('-'))
          out.push({ kind: 'highlight', range: word.range, style: i ? 'option' : 'command' })
      }
      mark(words, false)
      out.push({ kind: 'summary', text: 'Git · 独立参数' })
    } else {
      for (const s of scriptOf(context)?.statements ?? []) if (isGitStep(s.words)) mark(s.words, true)
      if (actions.length) {
        const summary = ['Git · ' + actions.length + ' 条命令']
        for (const [verb, label] of [
          ['commit', '提交'],
          ['push', '推送'],
        ]) {
          const n = actions.filter((action) => action === verb).length
          if (n) summary.push(n + ' 次' + label)
        }
        out.push({ kind: 'summary', text: summary.join(' · ') })
      }
    }
    return out
  },
}
