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
import InstagramContacts from './tabs/InstagramContacts'
import { PLATFORMS, PlatformProvider } from './platform'

// [clave, título, solo admin]. Modelo y Cuenta son compartidas por todas las plataformas.
const TABS = [['panel', 'Panel'], ['contacts', 'Contactos'], ['unknown', 'Desconocidos'], ['training', 'Entrenamiento'], ['model', 'Modelo', true], ['test', 'Probar'], ['settings', 'Ajustes'], ['account', 'Cuenta']]
const PLATFORM_KEY = 'platform'
const CONN = {
  whatsapp: { open: ['ok', 'WhatsApp conectado'], qr: ['warn', 'Esperando QR'], connecting: ['warn', 'Conectando…'], closed: ['bad', 'Desconectado'] },
  instagram: { open: ['ok', 'Instagram conectado'], connecting: ['warn', 'Conectando…'], closed: ['bad', 'Instagram desconectado'] },
}
// Estado que ve cada tab: el de WhatsApp tal cual, o el de Instagram encima de lo compartido.
const viewOf = (s, platform) => (platform === 'instagram' && s.instagram ? { ...s, ...s.instagram, qr: null } : s)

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
  const [platform, setPlatformState] = useState(() => (PLATFORMS[localStorage.getItem(PLATFORM_KEY)] ? localStorage.getItem(PLATFORM_KEY) : 'whatsapp'))
  const setPlatform = (p) => { localStorage.setItem(PLATFORM_KEY, p); setPlatformState(p) }
  const prefix = PLATFORMS[platform].prefix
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

  // La config que devuelve el servidor es la de la plataforma activa.
  const applyConfig = (config) => setS((prev) => (platform === 'instagram' ? { ...prev, instagram: { ...prev.instagram, config } } : { ...prev, config }))
  const notify = (m) => { setToast(m); setTimeout(() => setToast(''), 2500) }
  const save = async (patch, msg = 'Guardado') => {
    try {
      const config = await api(prefix + '/config', 'PUT', patch)
      // No depender solo del SSE: si el stream se cortó, el botón quedaría desactualizado.
      applyConfig(config)
      notify(msg)
    } catch (e) { notify('Error: ' + e.message) }
  }

  if (me === undefined) return <div className="wrap">Cargando…</div>
  if (!me) return <Login onLogin={setMe} />
  if (!s) return <div className="wrap">Conectando con el servidor… ¿está corriendo <code>npm run dev</code>?</div>
  const view = viewOf(s, platform)
  const props = { s: view, save, notify, applyConfig, me }
  const tabs = TABS.filter(([, , adminOnly]) => !adminOnly || me.role === 'admin')
  const pendingOf = (x) => (x?.unknown || []).filter((e) => e.status === 'pending').length
  const pending = pendingOf(view)
  const conn = CONN[platform][view.connection] ?? CONN[platform].closed

  return (
    <div className="wrap">
      <header className="top">
        <h1>Contestador {PLATFORMS[platform].name}</h1>
        <div className="row" style={{ margin: 0 }}>
          <nav className="tabs" style={{ margin: 0 }} aria-label="Plataforma">
            {Object.values(PLATFORMS).map((p) => {
              const other = p.key === platform ? 0 : pendingOf(viewOf(s, p.key))
              return <button key={p.key} className={platform === p.key ? 'on' : ''} onClick={() => setPlatform(p.key)}>{p.name}{other > 0 && <span className="badge">{other}</span>}</button>
            })}
          </nav>
          <span className="pill"><span className={'dot ' + conn[0]} />{conn[1]}</span>
          <span className="pill" title={'Rol: ' + me.role}>{me.username} · {me.role}</span>
          <button onClick={logout}>Salir</button>
        </div>
      </header>
      <nav className="tabs">
        {tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}{k === 'unknown' && pending > 0 && <span className="badge">{pending}</span>}</button>)}
      </nav>
      {/* key: al cambiar de plataforma los tabs se arman de nuevo (formularios y chats de prueba no se mezclan) */}
      <PlatformProvider platform={platform} key={platform}>
        {tab === 'panel' && <Panel {...props} />}
        {tab === 'contacts' && (platform === 'instagram' ? <InstagramContacts {...props} /> : <Contacts {...props} />)}
        {tab === 'unknown' && <Unknown {...props} />}
        {tab === 'training' && <Training {...props} />}
        {tab === 'test' && <Test {...props} />}
        {tab === 'settings' && <Settings {...props} />}
      </PlatformProvider>
      {tab === 'model' && me.role === 'admin' && <Model {...props} s={s} />}
      {tab === 'account' && <Account {...props} s={s} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
