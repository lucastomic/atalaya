import { useState } from 'react'
import { actions } from '../lib/store'
import { t } from '../lib/i18n'
import { Button, Mark } from '../ui/ds'

/** Team mode only: shown until the bridge has a login session for this browser. */
export function Login() {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || !password || busy) return
    setBusy(true)
    setError(null)
    const err = await actions.login(name.trim(), password)
    if (err) { setError(err); setBusy(false); setPassword('') }
  }

  return (
    <main className="login">
      <form className="login-card" onSubmit={submit} aria-labelledby="login-title">
        <div className="login-head">
          <Mark size={24} />
          <h1 id="login-title" className="login-title">{t('team.title')}</h1>
        </div>
        <p className="login-hint">{t('team.hint')}</p>
        <label className="login-field">
          <span className="at-label">{t('team.name')}</span>
          <input className="field" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus
            value={name} onChange={e => setName(e.target.value)} />
        </label>
        <label className="login-field">
          <span className="at-label">{t('team.password')}</span>
          <input className="field" type="password" name="password" autoComplete="current-password"
            value={password} onChange={e => setPassword(e.target.value)} />
        </label>
        {error && <p className="login-error" role="alert">{error}</p>}
        <Button variant="primary" type="submit" disabled={busy || !name.trim() || !password}>{busy ? t('team.submitting') : t('team.submit')}</Button>
      </form>
    </main>
  )
}
