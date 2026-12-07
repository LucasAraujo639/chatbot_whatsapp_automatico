import { useEffect, useState } from 'react'
import { api } from '../api'
import { HelpField, SectionHeader } from '../components/Help'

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
  const field = (k, label, ac, summary, help) => (
    <HelpField label={label} summary={summary} help={help}>
      <input type="password" autoComplete={ac} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </HelpField>
  )
  return (
    <form className="card" onSubmit={submit}>
      <SectionHeader
        title="Mi cuenta"
        summary="Consulta tus datos de acceso y cambiá tu contraseña."
        help="Al cambiar tu contraseña se cierran automáticamente todas las demás sesiones abiertas con tu cuenta."
      />
      {me.role === 'admin' ? (
        <p className="hint"><b>{me.username}</b>{me.email && <> · {me.email}</>} · admin de la plataforma</p>
      ) : (
        <div className="account-info">
          <div><span>usuario:</span> <b>{me.username}</b></div>
          {me.email && <div><span>mail:</span> <b>{me.email}</b></div>}
        </div>
      )}
      <div className="row fields">
        {field('current', 'Contraseña actual', 'current-password', 'Tu clave vigente para confirmar tu identidad.', 'Se solicita por seguridad antes de permitirte cambiar la contraseña.')}
      </div>
      <div className="row fields">
        {field('next', 'Nueva contraseña', 'new-password', 'Nueva clave para ingresar a tu cuenta.', `Debe tener al menos ${MIN} caracteres.`)}
        {field('again', 'Repetila', 'new-password', 'Confirmación de la nueva contraseña.', 'Escribí exactamente la misma contraseña nueva para evitar errores de tipeo.')}
      </div>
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
      <SectionHeader
        title="Cuentas de la plataforma"
        summary="Administra los usuarios, roles y contraseñas registrados."
        help={`${ROLES.map(([, d]) => d).join(' · ')}. Las cuentas nuevas se crean desde la pantalla de inicio (Crear cuenta).`}
      />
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
