import { useEffect, useState } from 'react'
import { api } from '../api'

const ROLES = [['admin', 'Admin: todo, incluido el modelo, la sesión de WhatsApp y los usuarios'], ['operador', 'Operador: maneja el bot, sin tocar el modelo ni los usuarios'], ['lector', 'Lector: solo mira']]
const MIN = 10

function MyPassword({ notify }) {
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
      <h2>Mi contraseña</h2>
      <div className="row">{field('current', 'Actual', 'current-password')}</div>
      <div className="row">{field('next', `Nueva (mínimo ${MIN} caracteres)`, 'new-password')}{field('again', 'Repetila', 'new-password')}</div>
      <button className="primary" disabled={!f.current || f.next.length < MIN}>Cambiar contraseña</button>
    </form>
  )
}

function Users({ me, notify }) {
  const [list, setList] = useState([])
  const [n, setN] = useState({ username: '', password: '', role: 'operador' })
  const load = () => api('/users').then((r) => setList(r.users)).catch((e) => notify('Error: ' + e.message))
  useEffect(() => { load() }, [])

  const run = async (fn, msg) => { try { await fn(); notify(msg); load() } catch (e) { notify('Error: ' + e.message) } }
  const create = (e) => { e.preventDefault(); run(async () => { await api('/users', 'POST', n); setN({ username: '', password: '', role: 'operador' }) }, 'Usuario creado') }
  const setRole = (u, role) => run(() => api(`/users/${encodeURIComponent(u)}`, 'PATCH', { role }), 'Rol actualizado')
  const resetPassword = (u) => {
    const password = window.prompt(`Nueva contraseña para ${u} (mínimo ${MIN} caracteres). Se le cierran las sesiones abiertas.`)
    if (password) run(() => api(`/users/${encodeURIComponent(u)}`, 'PATCH', { password }), 'Contraseña cambiada')
  }
  const remove = (u) => window.confirm(`¿Borrar el usuario ${u}?`) && run(() => api(`/users/${encodeURIComponent(u)}`, 'DELETE'), 'Usuario borrado')

  return (
    <div className="card">
      <h2>Usuarios del panel</h2>
      <p className="hint">{ROLES.map(([, d]) => d).join(' · ')}</p>
      {list.map((u) => (
        <div className="row" key={u.username}>
          <b style={{ minWidth: 120 }}>{u.username}{u.username === me.username && ' (vos)'}</b>
          <select style={{ width: 'auto' }} value={u.role} onChange={(e) => setRole(u.username, e.target.value)}>
            {ROLES.map(([r]) => <option key={r} value={r}>{r}</option>)}
          </select>
          <button onClick={() => resetPassword(u.username)}>Cambiar contraseña</button>
          {u.username !== me.username && <button className="danger" onClick={() => remove(u.username)}>Borrar</button>}
        </div>
      ))}
      <form onSubmit={create}>
        <h2>Nuevo usuario</h2>
        <div className="row">
          <label className="f">Usuario<input autoComplete="off" value={n.username} onChange={(e) => setN({ ...n, username: e.target.value })} /></label>
          <label className="f">Contraseña (mínimo {MIN})<input type="password" autoComplete="new-password" value={n.password} onChange={(e) => setN({ ...n, password: e.target.value })} /></label>
          <label className="f">Rol<select value={n.role} onChange={(e) => setN({ ...n, role: e.target.value })}>{ROLES.map(([r]) => <option key={r} value={r}>{r}</option>)}</select></label>
        </div>
        <button className="primary" disabled={!n.username || n.password.length < MIN}>Crear usuario</button>
      </form>
    </div>
  )
}

export default function Account({ me, notify }) {
  return (
    <>
      <MyPassword notify={notify} />
      {me.role === 'admin' && <Users me={me} notify={notify} />}
    </>
  )
}
