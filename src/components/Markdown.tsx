import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { fileName, fileUrl, looksLikeFile } from '../lib/files'
import { actions } from '../lib/store'

/** Memoizado: durante el streaming solo se re-renderiza el último mensaje. */
export const Markdown = memo(function Markdown({ text, profile }: { text: string; profile?: string }) {
  const components = {
    a: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => {
      const href = props.href ?? ''
      if (looksLikeFile(href)) return <button className="file-link" onClick={() => actions.openFile(href, profile)}>{props.children}</button>
      return <a {...props} target="_blank" rel="noreferrer" />
    },
    img: (props: React.ImgHTMLAttributes<HTMLImageElement>) => {
      const src = typeof props.src === 'string' ? props.src : ''
      if (looksLikeFile(src)) return <img className="inline-img" src={fileUrl(src, profile)} alt={props.alt ?? fileName(src)} onClick={() => actions.openFile(src, profile)} />
      return <img {...props} className="inline-img" />
    },
    code: ({ className, children }: { className?: string; children?: React.ReactNode }) => {
      const t = typeof children === 'string' ? children : Array.isArray(children) && children.every(c => typeof c === 'string') ? children.join('') : null
      if (!className && t && !t.includes('\n') && looksLikeFile(t)) {
        return <button className="file-link" title="Abrir en el visor" onClick={() => actions.openFile(t.trim(), profile)}><code>{fileName(t)}</code></button>
      }
      return <code className={className}>{children}</code>
    }
  }
  return <div className="md"><ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{text}</ReactMarkdown></div>
})
