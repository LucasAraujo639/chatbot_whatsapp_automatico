import { useState } from 'react'
import { api } from '../api'
import { useTheme } from '../theme'
import { IconMoon, IconSun } from '../components/Icons'
import { HelpField, SectionHeader } from '../components/Help'

const MIN = 10
const EMPTY = { username: '', email: '', password: '', again: '' }

// Entrar con usuario (o email) y contraseña, o crear una cuenta nueva: cada cuenta tiene su propio bot.
export default function Login({ onLogin }) {
  const { resolved: theme, toggle: toggleTheme } = useTheme()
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
    <div className="login-shell">
      <div className="login">
        <div className="login-head">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span className="brand-name">Contestador automático</span>
          </div>
          <button
            type="button"
            className="theme-pill"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            title={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
          >
            {theme === 'dark' ? <IconSun /> : <IconMoon />}
            <span>{theme === 'dark' ? 'Claro' : 'Oscuro'}</span>
          </button>
        </div>
        <form className="card" onSubmit={submit}>
          <nav className="tabs" aria-label="Acceso">
            <button type="button" className={!register ? 'on' : ''} onClick={() => switchTo('login')}>Entrar</button>
            <button type="button" className={register ? 'on' : ''} onClick={() => switchTo('register')}>Crear cuenta</button>
          </nav>
          {register && (
            <SectionHeader
              as="h3"
              title="Nueva cuenta"
              summary="Crea tu espacio propio para configurar tu bot."
              help="Tu cuenta tiene su propio bot: tu WhatsApp, tu Instagram, tu modelo y tus datos. Nadie más los ve."
              compact
            />
          )}
          <HelpField
            label={register ? 'Usuario' : 'Usuario o email'}
            summary={register ? 'Nombre con el que te identificás al ingresar.' : 'Ingresá tu nombre de usuario o tu correo.'}
            help={register ? 'Elegí un nombre de usuario único para iniciar sesión en el panel.' : 'Podés entrar tanto con tu nombre de usuario como con el email con el que te registraste.'}
          >
            <input autoFocus autoComplete="username" value={f.username} onChange={set('username')} />
          </HelpField>
          {register && (
            <HelpField
              label="Email"
              summary="Tu correo asociado a esta cuenta."
              help="Se usa para identificar tu cuenta y también podés usarlo para iniciar sesión."
            >
              <input type="email" autoComplete="email" value={f.email} onChange={set('email')} />
            </HelpField>
          )}
          <HelpField
            label="Contraseña"
            summary={register ? 'Clave de acceso para proteger tu cuenta.' : 'Tu contraseña de acceso.'}
            help={register ? `Debe tener al menos ${MIN} caracteres.` : 'Ingresá la contraseña con la que creaste tu cuenta.'}
          >
            <input type="password" autoComplete={register ? 'new-password' : 'current-password'} value={f.password} onChange={set('password')} />
          </HelpField>
          {register && (
            <HelpField
              label="Repetila"
              summary="Confirmación de tu contraseña."
              help="Escribí exactamente la misma contraseña para confirmar que no hubo errores."
            >
              <input type="password" autoComplete="new-password" value={f.again} onChange={set('again')} />
            </HelpField>
          )}
          {error && <p className="hint error">{error}</p>}
          <button className="primary" disabled={busy || !ready}>{busy ? (register ? 'Creando…' : 'Entrando…') : (register ? 'Crear cuenta' : 'Entrar')}</button>
        </form>
      </div>
    </div>
  )
}
