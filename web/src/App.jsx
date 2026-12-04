import { useEffect, useState } from 'react'
import { api, refreshSession, SESSION_EXPIRED } from './api'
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
import Deliveries from './tabs/Deliveries'
import { PLATFORMS, PlatformProvider } from './platform'

// [clave, título]. Modelo y Cuenta son compartidas por todas las plataformas. Cada cuenta maneja su propio bot.
const TABS = [['panel', 'Panel'], ['contacts', 'Contactos'], ['unknown', 'Desconocidos'], ['training', 'Entrenamiento'], ['model', 'Modelo'], ['test', 'Probar'], ['settings', 'Ajustes'], ['account', 'Cuenta']]
const IG_TABS = [['panel', 'Panel'], ['contacts', 'Contactos'], ['unknown', 'Desconocidos'], ['deliveries', 'Entregas'], ['training', 'Entrenamiento'], ['model', 'Modelo'], ['test', 'Probar'], ['settings', 'Ajustes'], ['account', 'Cuenta']]
const PLATFORM_KEY = 'platform'
const CONN = {
  whatsapp: { open: ['ok', 'WhatsApp conectado'], qr: ['warn', 'Esperando QR'], connecting: ['warn', 'Conectando…'], closed: ['bad', 'Desconectado'] },
  instagram: { open: ['ok', 'Instagram conectado'], connecting: ['warn', 'Conectando…'], closed: ['bad', 'Instagram desconectado'] },
}
// Estado que ve cada tab: el de WhatsApp tal cual, o el de Instagram encima de lo compartido.
const viewOf = (s, platform) => (platform === 'instagram' && s.instagram ? { ...s, ...s.instagram, qr: null } : s)

export default function App() {
  // undefined: averiguando si hay sesión · null: hay que iniciar sesión · { id, username, email, role }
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
  // Por eso se reabre a mano hasta que vuelva. El servidor también lo corta cuando vence el access token (15 min):
  // se renueva la sesión y se reabre. Si la sesión se cerró del todo, `api` avisa y se vuelve al login.
  useEffect(() => {
    if (!me) return
    let es, retry, closed = false
    const open = () => {
      es = new EventSource('/api/events')
      es.onmessage = (e) => setS(JSON.parse(e.data))
      es.onerror = () => {
        if (es.readyState !== EventSource.CLOSED || closed) return
        clearTimeout(retry)
        retry = setTimeout(() => refreshSession().then(() => api('/auth/me')).then(open, () => {}), 1000)
      }
    }
    open()
    return () => { closed = true; clearTimeout(retry); es.close(); setS(null) }
  }, [me?.id])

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
  // Las pestañas compartidas (como Modelo) guardan siempre en la config general (/api/config), aunque estés en Instagram.
  const saveGlobal = async (patch, msg = 'Guardado') => {
    try {
      const config = await api('/config', 'PUT', patch)
      setS((prev) => ({ ...prev, config }))
      notify(msg)
    } catch (e) { notify('Error: ' + e.message) }
  }

  if (me === undefined) return <div className="wrap">Cargando…</div>
  if (!me) return <Login onLogin={setMe} />
  if (!s) return <div className="wrap">Conectando con el servidor… ¿está corriendo <code>npm run dev</code>?</div>
  const view = viewOf(s, platform)
  const props = { s: view, save, notify, applyConfig, me }
  const tabs = platform === 'instagram' ? IG_TABS : TABS
  const activeTab = tabs.some(([k]) => k === tab) ? tab : 'panel'
  const pendingOf = (x) => (x?.unknown || []).filter((e) => e.status === 'pending').length
  const pendingDeliveriesOf = (x) => (x?.deliveries || []).filter((e) => e.status === 'pending').length
  const pending = pendingOf(view)
  const pendingDeliveries = pendingDeliveriesOf(view)
  const conn = CONN[platform][view.connection] ?? CONN[platform].closed

  return (
    <div className="wrap">
      <header className="top">
        <h1>Contestador {PLATFORMS[platform].name}</h1>
        <div className="row" style={{ margin: 0 }}>
          <nav className="tabs" style={{ margin: 0 }} aria-label="Plataforma">
            {Object.values(PLATFORMS).map((p) => {
              const otherView = viewOf(s, p.key)
              const other = p.key === platform ? 0 : pendingOf(otherView) + pendingDeliveriesOf(otherView)
              return <button key={p.key} className={platform === p.key ? 'on' : ''} onClick={() => setPlatform(p.key)}>{p.name}{other > 0 && <span className="badge">{other}</span>}</button>
            })}
          </nav>
          <span className="pill"><span className={'dot ' + conn[0]} />{conn[1]}</span>
          <span className="pill" title={me.email}>{me.username}{me.role === 'admin' && ' · admin'}</span>
          <button onClick={logout}>Salir</button>
        </div>
      </header>
      <nav className="tabs">
        {tabs.map(([k, l]) => (
          <button key={k} className={activeTab === k ? 'on' : ''} onClick={() => setTab(k)}>
            {l}
            {k === 'unknown' && pending > 0 && <span className="badge">{pending}</span>}
            {k === 'deliveries' && pendingDeliveries > 0 && <span className="badge">{pendingDeliveries}</span>}
          </button>
        ))}
      </nav>
      {/* key: al cambiar de plataforma los tabs se arman de nuevo (formularios y chats de prueba no se mezclan) */}
      <PlatformProvider platform={platform} key={platform}>
        {activeTab === 'panel' && <Panel {...props} />}
        {activeTab === 'contacts' && (platform === 'instagram' ? <InstagramContacts {...props} /> : <Contacts {...props} />)}
        {activeTab === 'unknown' && <Unknown {...props} />}
        {activeTab === 'deliveries' && <Deliveries {...props} />}
        {activeTab === 'training' && <Training {...props} />}
        {activeTab === 'test' && <Test {...props} />}
        {activeTab === 'settings' && <Settings {...props} />}
      </PlatformProvider>
      {tab === 'model' && <Model {...props} s={s} save={saveGlobal} />}
      {tab === 'account' && <Account {...props} s={s} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
