import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { fileName, fileUrl, looksLikeFile } from '../lib/files'
import { actions } from '../lib/store'
import { t } from '../lib/i18n'

/** Memoized: while streaming only the last message re-renders. */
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
      const s = typeof children === 'string' ? children : Array.isArray(children) && children.every(c => typeof c === 'string') ? children.join('') : null
      if (!className && s && !s.includes('\n') && looksLikeFile(s)) {
        return <button className="file-link" title={t('viewer.openInViewer')} onClick={() => actions.openFile(s.trim(), profile)}><code>{fileName(s)}</code></button>
      }
      return <code className={className}>{children}</code>
    }
  }
  return <div className="md"><ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{text}</ReactMarkdown></div>
})
