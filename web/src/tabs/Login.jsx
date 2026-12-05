import { useState } from 'react'
import { api } from '../api'

const MIN = 10
const EMPTY = { username: '', email: '', password: '', again: '' }

// Entrar con usuario (o email) y contraseña, o crear una cuenta nueva: cada cuenta tiene su propio bot.
export default function Login({ onLogin }) {
  const [mode, setMode] = useState('login')
  const [f, setF] = useState(EMPTY)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const register = mode === 'register'
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const switchTo = (m) => { setMode(m); setError(''); setF({ ...EMPTY, username: f.username }) }

  const submit = async (e) => {
    e.preventDefault()
    if (register && f.password !== f.again) return setError('Las contraseñas no coinciden')
    setBusy(true); setError('')
    try {
      const user = register
        ? await api('/auth/register', 'POST', { username: f.username, email: f.email, password: f.password })
        : await api('/auth/login', 'POST', { username: f.username, password: f.password })
      onLogin(user)
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  const ready = register ? f.username && f.email && f.password.length >= MIN && f.again : f.username && f.password

  return (
    <div className="wrap login">
      <form className="card" onSubmit={submit}>
        <h1>Contestador automático</h1>
        <nav className="tabs" aria-label="Acceso">
          <button type="button" className={!register ? 'on' : ''} onClick={() => switchTo('login')}>Entrar</button>
          <button type="button" className={register ? 'on' : ''} onClick={() => switchTo('register')}>Crear cuenta</button>
        </nav>
        <label className="f">{register ? 'Usuario' : 'Usuario o email'}<input autoFocus autoComplete="username" value={f.username} onChange={set('username')} /></label>
        {register && <label className="f">Email<input type="email" autoComplete="email" value={f.email} onChange={set('email')} /></label>}
        <label className="f">Contraseña{register && ` (mínimo ${MIN} caracteres)`}<input type="password" autoComplete={register ? 'new-password' : 'current-password'} value={f.password} onChange={set('password')} /></label>
        {register && <label className="f">Repetila<input type="password" autoComplete="new-password" value={f.again} onChange={set('again')} /></label>}
        {error && <p className="hint error">{error}</p>}
        <button className="primary" disabled={busy || !ready}>{busy ? (register ? 'Creando…' : 'Entrando…') : (register ? 'Crear cuenta' : 'Entrar')}</button>
        {register && <p className="hint">Tu cuenta tiene su propio bot: tu WhatsApp, tu Instagram, tu modelo y tus datos. Nadie más los ve.</p>}
      </form>
    </div>
  )
}
