import type { Level, ReviewContribution, ReviewPlugin } from '../types.ts'
import {
  highlightArguments,
  literal,
  processWords,
  scriptOf,
  type Token,
} from '../shared/tokenize.ts'

const labels = new Map<string, string>([
  ['status', '查看状态'],
  ['diff', '比较差异'],
  ['log', '查看历史'],
  ['show', '查看对象'],
  ['add', '暂存修改'],
  ['commit', '创建提交'],
  ['reset', '重置'],
  ['clean', '清理未跟踪文件'],
  ['branch', '管理分支'],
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
    else if (sub === 'push' && ['-o', '--push-option', '--receive-pack', '--exec'].includes(arg))
      i++
    else {
      args.push(arg)
      positions.push(i)
    }
  }
  const has = (key: string) => args.includes(key)
  const short = (letter: string) => args.some((s) => /^-[a-zA-Z]+$/.test(s) && s.includes(letter))
  const tag = (label: string, level: Level = 'info', flag?: RegExp, detail?: string) => ({
    label,
    detail,
    level,
    index,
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
    if (has('--mirror'))
      return tag('镜像推送', 'warning', /^--mirror$/, '按本地引用同步远端，包括强制更新和删除。')
    if (has('--delete') || short('d') || names.some((s) => s.startsWith(':')))
      return tag('删除远端引用', 'warning', /^(?:--delete$|-[a-zA-Z]*d|:)/)
    if (has('--force') || short('f') || names.some((s) => s.startsWith('+')))
      return tag(
        '强制推送' + target,
        'warning',
        /^(?:--force$|-[a-zA-Z]*f|\+)/,
        '可能覆盖远端分支上未合并的提交。',
      )
    if (args.some((s) => /^--force-with-lease(?:=|$)/.test(s)))
      return tag(
        '带租约强制推送' + target,
        'warning',
        /^--force-with-lease(?:=|$)/,
        '远端引用符合预期时，仍可改写其历史。',
      )
    return tag('远程推送' + target, 'notice')
  }
  if (sub === 'reset' && has('--hard'))
    return tag(
      '硬重置工作区',
      'warning',
      /^--hard$/,
      '暂存区和工作区内已跟踪文件的本地修改可能丢失。',
    )
  if (sub === 'clean') {
    if (short('X')) return tag('清理被忽略的文件', 'warning', /^-[a-zA-Z]*X/)
    return tag(
      short('x') ? '清理未跟踪及忽略文件' : '清理未跟踪文件',
      'warning',
      /^-[a-zA-Z]*[xf]|^--force$/,
    )
  }
  if (sub === 'branch' && (short('D') || short('d') || has('--delete')))
    return tag('删除分支', 'warning', /^(?:--delete$|-[a-zA-Z]*[dD])/)
  if (sub === 'commit' && (has('--no-verify') || has('-n')))
    return tag('跳过提交检查', 'notice', /^(?:--no-verify|-n)$/)
  if (sub === 'commit' && has('--amend'))
    return tag('修改上次提交', 'notice', /^--amend$/, '用新提交替换当前分支的最新提交。')
  if (sub === 'rm') return tag(has('--cached') ? '从索引移除' : '移除文件', 'warning')
  if (label)
    return tag(label, ['status', 'diff', 'log', 'show'].includes(sub) ? undefined : 'notice')
}

function isGitStep(words: readonly Token[]) {
  return words.length > 0 && isGit(literal(words[0].text))
}

export const git: ReviewPlugin = {
  id: 'git',
  name: 'Git',
  match(context) {
    const process = processWords(context)
    return (
      !!(process && isGit(process[0].text)) ||
      !!scriptOf(context)?.statements.some((s) => isGitStep(s.words))
    )
  },
  analyze(context) {
    const out: ReviewContribution[] = []
    function mark(words: readonly Token[], shell: boolean) {
      // Quotes delimit shell words. In literal argv they are data.
      const note = describe(words.map((t) => (shell ? literal(t.text) : t.text)))
      if (!note) return
      const commands = [words[0].range, words[note.index].range]
      for (const range of commands)
        out.push({ kind: 'highlight', range, style: 'command', priority: 10 })
      const range = words[note.anchor].range
      out.push({
        kind: 'annotation',
        range,
        related: commands.filter((r) => r !== range),
        label: note.label,
        detail: note.detail,
        level: note.level,
      })
    }
    const process = processWords(context)
    if (process && isGit(process[0].text)) {
      out.push(...highlightArguments(process))
      mark(process, false)
    } else {
      for (const s of scriptOf(context)?.statements ?? [])
        if (isGitStep(s.words)) mark(s.words, true)
    }
    return out
  },
}
