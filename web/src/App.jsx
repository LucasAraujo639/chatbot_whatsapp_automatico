import { useEffect, useState } from 'react'
import { api, SESSION_EXPIRED } from './api'
import Panel from './tabs/Panel'
import Contacts from './tabs/Contacts'
import Training from './tabs/Training'
import Unknown from './tabs/Unknown'
import Model from './tabs/Model'
import Test from './tabs/Test'
import Settings from './tabs/Settings'
import Login from './tabs/Login'
import Account from './tabs/Account'

// [clave, título, solo admin]
const TABS = [['panel', 'Panel'], ['contacts', 'Contactos'], ['unknown', 'Desconocidos'], ['training', 'Entrenamiento'], ['model', 'Modelo', true], ['test', 'Probar'], ['settings', 'Ajustes'], ['account', 'Cuenta']]

export default function App() {
  // undefined: averiguando si hay sesión · null: hay que iniciar sesión · { username, role }
  const [me, setMe] = useState(undefined)
  useEffect(() => {
    api('/auth/me').then(setMe, () => setMe(null))
    const expired = () => setMe(null)
    window.addEventListener(SESSION_EXPIRED, expired)
    return () => window.removeEventListener(SESSION_EXPIRED, expired)
  }, [])
  const logout = async () => { await api('/auth/logout', 'POST').catch(() => {}); setMe(null) }

  const [s, setS] = useState(null)
  const [tab, setTab] = useState('panel')
  const [toast, setToast] = useState('')

  // Canal en vivo con el servidor. Si el servidor se reinicia (ej. `npm run dev` al guardar un archivo), el proxy
  // de Vite contesta con error y el EventSource se cierra para siempre: el panel quedaba mostrando datos viejos.
  // Por eso se reabre a mano hasta que vuelva. Si el corte fue porque la sesión se cerró, se vuelve al login.
  useEffect(() => {
    if (!me) return
    let es, retry, closed = false
    const open = () => {
      es = new EventSource('/api/events')
      es.onmessage = (e) => setS(JSON.parse(e.data))
      es.onerror = () => {
        if (es.readyState !== EventSource.CLOSED || closed) return
        clearTimeout(retry)
        retry = setTimeout(() => api('/auth/me').then(open, () => {}), 2000)
      }
    }
    open()
    return () => { closed = true; clearTimeout(retry); es.close(); setS(null) }
  }, [me?.username])

  const applyConfig = (config) => setS((prev) => ({ ...prev, config }))
  const notify = (m) => { setToast(m); setTimeout(() => setToast(''), 2500) }
  const save = async (patch, msg = 'Guardado') => {
    try {
      const config = await api('/config', 'PUT', patch)
      // No depender solo del SSE: si el stream se cortó, el botón quedaría desactualizado.
      applyConfig(config)
      notify(msg)
    } catch (e) { notify('Error: ' + e.message) }
  }

  if (me === undefined) return <div className="wrap">Cargando…</div>
  if (!me) return <Login onLogin={setMe} />
  if (!s) return <div className="wrap">Conectando con el servidor… ¿está corriendo <code>npm run dev</code>?</div>
  const props = { s, save, notify, applyConfig, me }
  const tabs = TABS.filter(([, , adminOnly]) => !adminOnly || me.role === 'admin')
  const pending = (s.unknown || []).filter((e) => e.status === 'pending').length
  const conn = { open: ['ok', 'WhatsApp conectado'], qr: ['warn', 'Esperando QR'], connecting: ['warn', 'Conectando…'], closed: ['bad', 'Desconectado'] }[s.connection]

  return (
    <div className="wrap">
      <header className="top">
        <h1>Contestador WhatsApp</h1>
        <div className="row" style={{ margin: 0 }}>
          <span className="pill"><span className={'dot ' + conn[0]} />{conn[1]}</span>
          <span className="pill" title={'Rol: ' + me.role}>{me.username} · {me.role}</span>
          <button onClick={logout}>Salir</button>
        </div>
      </header>
      <nav className="tabs">
        {tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}{k === 'unknown' && pending > 0 && <span className="badge">{pending}</span>}</button>)}
      </nav>
      {tab === 'panel' && <Panel {...props} />}
      {tab === 'contacts' && <Contacts {...props} />}
      {tab === 'unknown' && <Unknown {...props} />}
      {tab === 'training' && <Training {...props} />}
      {tab === 'model' && me.role === 'admin' && <Model {...props} />}
      {tab === 'test' && <Test {...props} />}
      {tab === 'settings' && <Settings {...props} />}
      {tab === 'account' && <Account {...props} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
