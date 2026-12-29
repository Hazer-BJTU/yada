import type { Character } from './pack'
import type { Style } from '../src/character/types'

// Only these built-in strings are rendered as SVG. Imported packs stay PNG/WebP only.
const labels = {
  'idle.default': ['( •‿• )', '助手'],
  'idle.smile': ['( ^‿^ )', '助手'],
  'idle.hair': ['( •‿- )', '助手'],
  'task.thinking': ['( •.° )', '思考中'],
  'task.thinking.reflect': ['( -.- )', '思考中'],
  'task.working': ['( •_• )', '执行中'],
  'task.working.read': ['( •_• )', '阅读中'],
  'task.working.edit': ['( •_• )', '修改中'],
  'task.working.command': ['( •_• )', '执行命令'],
  'task.working.monitor': ['( •.• )', '查看状态'],
  'task.working.inspect': ['( •.• )', '查看图像'],
  'task.working.memory': ['( •_• )', '查阅记忆'],
  'task.working.compact': ['( •_• )', '整理上下文'],
  'task.working.plan.read': ['( •_• )', '查看计划'],
  'task.working.plan.write': ['( •_• )', '更新计划'],
  'task.working.agent': ['( •o• )', '协作中'],
  'task.working.agent.fork': ['( •‿• ) ✦', '创建子代理'],
  'task.working.computer.observe': ['( •.• )', '查看桌面'],
  'task.working.computer.act': ['( •_• )', '操作桌面'],
  'attention.approval': ['( •o• )', '等待确认'],
  'attention.question': ['( •o• )', '等待回答'],
  'result.completed': ['( ^▽^ )', '已完成'],
  'result.failed': ['( ._. )', '未完成'],
  'result.cancelled': ['( -_- )', '已取消'],
}

const text: Style = {
  id: 'text', name: '文字', bodyHeight: 86,
  assets: {}, frames: {}, bindings: {},
}
for (const [behavior, [face, label]] of Object.entries(labels)) {
  const id = behavior.replaceAll('.', '_')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="156" height="86" viewBox="0 0 156 86">
    <rect x="19" y="3" width="118" height="80" rx="24" fill="#f7f9fc" stroke="#a7b5c9"/>
    <g text-anchor="middle" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">
      <text x="78" y="40" font-size="25" font-weight="600" fill="#26354a">${face}</text>
      <text x="78" y="64" font-size="14" fill="#526580">${label}</text>
    </g>
  </svg>`
  text.assets[id] = 'data:image/svg+xml,' + encodeURIComponent(svg)
  text.frames[id] = { asset: id }
  text.bindings[behavior] = id
}

// Keep the saved default ID. Old style choices fall back to the only available style.
export const portraits: Character[] = [
  { version: 2, id: 'default', name: '文字占位', styles: [text], credits: {}, details: '' },
]
