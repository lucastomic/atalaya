import { actions } from '../lib/store'
import { fileKind, fileName, fileUrl, KIND_LABEL, fileExt, type FileKind } from '../lib/files'
import { t } from '../lib/i18n'

export function FileIcon({ kind, size = 18 }: { kind: FileKind; size?: number }) {
  const label = kind === 'pdf' ? 'PDF' : kind === 'csv' ? 'CSV' : kind === 'html' ? 'HTML' : kind === 'markdown' ? 'MD' : kind === 'code' ? '</>' : kind === 'office' ? 'DOC' : kind === 'video' ? '▶' : kind === 'audio' ? '♪' : ''
  return (
    <span className={`file-icon k-${kind}`} style={{ width: size + 10, height: size + 14 }} aria-hidden="true">
      <span>{label}</span>
    </span>
  )
}

/** Message attachments: images shown inline, the rest as cards that open the viewer. */
export function Attachments({ files, profile }: { files: string[]; profile?: string }) {
  if (!files.length) return null
  const images = files.filter(f => fileKind(f) === 'image')
  const others = files.filter(f => fileKind(f) !== 'image')
  return (
    <div className="attachments">
      {images.length > 0 && (
        <div className="att-images">
          {images.map(f => (
            <button key={f} className="att-image" onClick={() => actions.openFile(f, profile)} title={f}>
              <img src={fileUrl(f, profile)} alt={fileName(f)} loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {others.map(f => {
        const kind = fileKind(f)
        return (
          <button key={f} className="att-card" onClick={() => actions.openFile(f, profile)} title={f}>
            <FileIcon kind={kind} />
            <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', textAlign: 'left' }}>
              <span className="trunc" style={{ fontWeight: 500 }}>{fileName(f)}</span>
              <span className="faint" style={{ fontSize: 11.5 }}>{KIND_LABEL[kind]} · {fileExt(f).toUpperCase()}</span>
            </span>
            <span className="att-open">{t('viewer.open')}</span>
          </button>
        )
      })}
    </div>
  )
}
