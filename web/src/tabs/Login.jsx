import { useState } from 'react'
import { api } from '../api'

export default function Login({ onLogin }) {
  const [f, setF] = useState({ username: '', password: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try { onLogin(await api('/auth/login', 'POST', f)) } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  return (
    <div className="wrap login">
      <form className="card" onSubmit={submit}>
        <h1>Contestador WhatsApp</h1>
        <label className="f">Usuario<input autoFocus autoComplete="username" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></label>
        <label className="f">Contraseña<input type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
        {error && <p className="hint error">{error}</p>}
        <button className="primary" disabled={busy || !f.username || !f.password}>{busy ? 'Entrando…' : 'Entrar'}</button>
        <p className="hint">¿Primera vez? Creá el usuario admin en la terminal del servidor con <code>npm run user -- &lt;usuario&gt; admin</code>.</p>
      </form>
    </div>
  )
}
