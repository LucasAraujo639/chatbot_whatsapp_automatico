import { useEffect, useState } from 'react'
import { api } from '../api'

const ROLES = [['user', 'Usuario: maneja su propio bot'], ['admin', 'Admin: además administra las cuentas de la plataforma']]
const MIN = 10

function MyPassword({ me, notify }) {
  const [f, setF] = useState({ current: '', next: '', again: '' })
  const submit = async (e) => {
    e.preventDefault()
    if (f.next !== f.again) return notify('Las contraseñas nuevas no coinciden')
    try {
      await api('/auth/password', 'PUT', { current: f.current, next: f.next })
      setF({ current: '', next: '', again: '' })
      notify('Contraseña cambiada. Se cerraron tus otras sesiones.')
    } catch (err) { notify('Error: ' + err.message) }
  }
  const field = (k, label, ac) => <label className="f">{label}<input type="password" autoComplete={ac} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
  return (
    <form className="card" onSubmit={submit}>
      <h2>Mi cuenta</h2>
      <p className="hint"><b>{me.username}</b>{me.email && <> · {me.email}</>} · {me.role === 'admin' ? 'admin de la plataforma' : 'usuario'}</p>
      <div className="row">{field('current', 'Contraseña actual', 'current-password')}</div>
      <div className="row">{field('next', `Nueva (mínimo ${MIN} caracteres)`, 'new-password')}{field('again', 'Repetila', 'new-password')}</div>
      <button className="primary" disabled={!f.current || f.next.length < MIN}>Cambiar contraseña</button>
    </form>
  )
}

// Solo admin: todas las cuentas de la plataforma. Cada una tiene su propio bot y sus datos.
function Users({ me, notify }) {
  const [list, setList] = useState([])
  const load = () => api('/users').then((r) => setList(r.users)).catch((e) => notify('Error: ' + e.message))
  useEffect(() => { load() }, [])

  const run = async (fn, msg) => { try { await fn(); notify(msg); load() } catch (e) { notify('Error: ' + e.message) } }
  const setRole = (u, role) => run(() => api(`/users/${u.id}`, 'PATCH', { role }), 'Rol actualizado')
  const resetPassword = (u) => {
    const password = window.prompt(`Nueva contraseña para ${u.username} (mínimo ${MIN} caracteres). Se le cierran las sesiones abiertas.`)
    if (password) run(() => api(`/users/${u.id}`, 'PATCH', { password }), 'Contraseña cambiada')
  }
  const remove = (u) => window.confirm(`¿Borrar la cuenta ${u.username}? Se borran también su bot, su sesión de WhatsApp y todos sus datos.`) &&
    run(() => api(`/users/${u.id}`, 'DELETE'), 'Cuenta borrada')

  return (
    <div className="card">
      <h2>Cuentas de la plataforma</h2>
      <p className="hint">{ROLES.map(([, d]) => d).join(' · ')}. Las cuentas nuevas se crean desde la pantalla de inicio (Crear cuenta).</p>
      {list.map((u) => (
        <div className="row" key={u.id}>
          <b style={{ minWidth: 120 }}>{u.username}{u.id === me.id && ' (vos)'}</b>
          <span className="hint" style={{ minWidth: 180 }}>{u.email}</span>
          <select style={{ width: 'auto' }} value={u.role} disabled={u.id === me.id} onChange={(e) => setRole(u, e.target.value)}>
            {ROLES.map(([r]) => <option key={r} value={r}>{r}</option>)}
          </select>
          <button onClick={() => resetPassword(u)}>Cambiar contraseña</button>
          {u.id !== me.id && <button className="danger" onClick={() => remove(u)}>Borrar</button>}
        </div>
      ))}
    </div>
  )
}

export default function Account({ me, notify }) {
  return (
    <>
      <MyPassword me={me} notify={notify} />
      {me.role === 'admin' && <Users me={me} notify={notify} />}
    </>
  )
}
