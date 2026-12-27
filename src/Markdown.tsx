import { memo, useRef, useState, type ReactNode } from 'react'
import { invoke } from '@tauri-apps/api/core'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Check, Copy } from 'lucide-react'

function Block({ children, language }: { children: ReactNode; language?: string }) {
  const ref = useRef<HTMLPreElement>(null)
  const [state, set] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText((ref.current?.textContent ?? '').replace(/\n$/, ''))
      set('已复制')
    } catch {
      set('请手动复制')
    }
    window.setTimeout(() => set(''), 1800)
  }
  return (
    <div className="code-block">
      <div className="row">
        <span>{language || '代码'}</span>
        <div className="grow" />
        <button className="link" title="复制代码" onClick={() => void copy()}>
          {state === '已复制' ? <Check /> : <Copy />}
          {state || '复制'}
        </button>
      </div>
      <pre ref={ref}>{children}</pre>
    </div>
  )
}
function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const [failed, setFailed] = useState(false)
  if (!href || !/^https?:\/\//i.test(href)) return <>{children}</>
  return (
    <>
      <a
        href={href}
        title={href}
        onClick={(e) => {
          e.preventDefault()
          setFailed(false)
          void invoke('open_chat_link', { url: href }).catch(() => setFailed(true))
        }}
        onAuxClick={(e) => e.preventDefault()}
      >
        {children}
      </a>
      {failed && <small role="alert"> 无法打开链接，可手动复制 {href}</small>}
    </>
  )
}

const components: Components = {
  pre({ children, node }) {
    const code = node?.children[0]
    const language =
      code?.type === 'element'
        ? String(code.properties.className ?? '').match(/language-([\w+.#-]+)/)?.[1]
        : undefined
    return <Block language={language}>{children}</Block>
  },
  table({ children }) {
    return (
      <div className="md-table">
        <table>{children}</table>
      </div>
    )
  },
  img: () => null,
  input: ({ checked }) => <span>{checked ? '☑ ' : '☐ '}</span>,
  a: Link,
}
const plugins = [remarkGfm]
export const Answer = memo(function Answer({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown skipHtml remarkPlugins={plugins} components={components}>
        {text}
      </Markdown>
    </div>
  )
})
