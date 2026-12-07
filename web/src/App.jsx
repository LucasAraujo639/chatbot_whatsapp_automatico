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
import { useTheme } from './theme'
import {
  IconClose,
  IconContacts,
  IconCpu,
  IconInbox,
  IconLogout,
  IconMenu,
  IconMessage,
  IconMoon,
  IconPackage,
  IconPanel,
  IconSliders,
  IconSparkles,
  IconSun,
  IconUser,
} from './components/Icons'

const PLATFORM_KEY = 'platform'
const CONN = {
  whatsapp: { open: ['ok', 'Conectado'], qr: ['warn', 'Esperando QR'], connecting: ['warn', 'Conectando…'], closed: ['bad', 'Desconectado'] },
  instagram: { open: ['ok', 'Conectado'], connecting: ['warn', 'Conectando…'], closed: ['bad', 'Desconectado'] },
}

// Secciones agrupadas por función. "General" aplica a todas las plataformas; el resto es del canal activo.
function getNavGroups(platform) {
  const ops = [
    { key: 'panel', label: 'Panel', desc: 'Estado, conexión y actividad en vivo', Icon: IconPanel },
    { key: 'contacts', label: 'Contactos', desc: platform === 'instagram' ? 'Contactos activados en Instagram' : 'Contactos y grupos activados', Icon: IconContacts },
    { key: 'unknown', label: 'Desconocidos', desc: 'Bandeja de personas nuevas', Icon: IconInbox },
  ]
  if (platform === 'instagram') {
    ops.push({ key: 'deliveries', label: 'Entregas', desc: 'Comprobantes y envío de packs', Icon: IconPackage })
  }
  return [
    { id: 'ops', label: 'Operación', shared: false, items: ops },
    {
      id: 'bot',
      label: 'Bot y estilo',
      shared: false,
      items: [
        { key: 'training', label: 'Entrenamiento', desc: 'Estilo de escritura, chats y ficha', Icon: IconSparkles },
        { key: 'test', label: 'Probar chat', desc: 'Simulador de conversaciones', Icon: IconMessage },
        { key: 'settings', label: 'Ajustes', desc: 'Tiempos, ritmo, seguimientos y conexión', Icon: IconSliders },
      ],
    },
    {
      id: 'general',
      label: 'General',
      shared: true,
      items: [
        { key: 'model', label: 'Modelo de IA', desc: 'Proveedor, API key y parámetros (compartido)', Icon: IconCpu },
        { key: 'account', label: 'Cuenta', desc: 'Tu perfil, contraseña y usuarios', Icon: IconUser },
      ],
    },
  ]
}

// Estado que ve cada tab: el de WhatsApp tal cual, o el de Instagram encima de lo compartido.
const viewOf = (s, platform) => (platform === 'instagram' && s.instagram ? { ...s, ...s.instagram, qr: null } : s)

export default function App() {
  const { resolved: theme, toggle: toggleTheme } = useTheme()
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
  const [menuOpen, setMenuOpen] = useState(false)
  const [platform, setPlatformState] = useState(() => (PLATFORMS[localStorage.getItem(PLATFORM_KEY)] ? localStorage.getItem(PLATFORM_KEY) : 'whatsapp'))
  const setPlatform = (p) => { localStorage.setItem(PLATFORM_KEY, p); setPlatformState(p) }
  const prefix = PLATFORMS[platform].prefix
  const [toast, setToast] = useState('')

  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen])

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

  if (me === undefined) return <div className="state-screen">Cargando…</div>
  if (!me) return <Login onLogin={setMe} />
  if (!s) return <div className="state-screen">Conectando con el servidor… ¿está corriendo <code>npm run dev</code>?</div>

  const view = viewOf(s, platform)
  const props = { s: view, save, notify, applyConfig, me }
  const navGroups = getNavGroups(platform)
  const allItems = navGroups.flatMap((g) => g.items.map((item) => ({ ...item, group: g })))
  const current = allItems.find((x) => x.key === tab) || allItems[0]
  const activeTab = current.key

  const pendingOf = (x) => (x?.unknown || []).filter((e) => e.status === 'pending').length
  const pendingDeliveriesOf = (x) => (x?.deliveries || []).filter((e) => e.status === 'pending').length
  const pending = pendingOf(view)
  const pendingDeliveries = pendingDeliveriesOf(view)
  const conn = CONN[platform][view.connection] ?? CONN[platform].closed

  const selectTab = (key) => {
    setTab(key)
    setMenuOpen(false)
  }

  const badgeOf = (key) => {
    if (key === 'unknown' && pending > 0) return pending
    if (key === 'deliveries' && pendingDeliveries > 0) return pendingDeliveries
    return 0
  }

  return (
    <div className="app-shell">
      {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)} aria-hidden="true" />}

      <aside className={'sidebar' + (menuOpen ? ' open' : '')} aria-label="Navegación principal">
        <div className="sidebar-head">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span className="brand-name">Contestador</span>
          </div>
          <button
            type="button"
            className="icon-btn mobile-only"
            aria-label="Cerrar menú"
            onClick={() => setMenuOpen(false)}
          >
            <IconClose />
          </button>
        </div>

        <div className="platform-switcher" role="tablist" aria-label="Plataforma activa">
          {Object.values(PLATFORMS).map((p) => {
            const otherView = viewOf(s, p.key)
            const other = p.key === platform ? 0 : pendingOf(otherView) + pendingDeliveriesOf(otherView)
            const selected = platform === p.key
            return (
              <button
                key={p.key}
                type="button"
                role="tab"
                aria-selected={selected}
                className={'platform-btn' + (selected ? ' on' : '')}
                onClick={() => setPlatform(p.key)}
              >
                <span>{p.name}</span>
                {other > 0 && <span className="badge">{other}</span>}
              </button>
            )
          })}
        </div>

        <nav className="sidebar-nav">
          {navGroups.map((group) => (
            <div className="nav-group" key={group.id}>
              <div className="nav-group-label">
                <span>{group.label}</span>
                {group.shared && <span className="nav-group-tag">Global</span>}
              </div>
              {group.items.map(({ key, label, Icon }) => {
                const count = badgeOf(key)
                const isActive = activeTab === key
                return (
                  <button
                    key={key}
                    type="button"
                    className={'nav-item' + (isActive ? ' on' : '')}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => selectTab(key)}
                  >
                    <Icon />
                    <span className="nav-item-label">{label}</span>
                    {count > 0 && <span className="badge">{count}</span>}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="user-box" title={me.email}>
            <span className="user-avatar" aria-hidden="true">{(me.username || '?')[0].toUpperCase()}</span>
            <div className="user-meta">
              <strong className="user-name">{me.username}</strong>
              <span className="user-role">{me.role === 'admin' ? 'Admin' : 'Usuario'}</span>
            </div>
          </div>
          <div className="sidebar-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
              aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            >
              {theme === 'dark' ? <IconSun /> : <IconMoon />}
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={logout}
              title="Cerrar sesión"
              aria-label="Cerrar sesión"
            >
              <IconLogout />
            </button>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn mobile-only"
              aria-label="Abrir menú"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(true)}
            >
              <IconMenu />
            </button>
            <div className="topbar-title">
              <div className="topbar-crumb">
                <span>{current.group.shared ? 'General' : PLATFORMS[platform].name}</span>
                <span aria-hidden="true">/</span>
                <span>{current.group.label}</span>
              </div>
              <h1>{current.label}</h1>
            </div>
          </div>

          <div className="topbar-right">
            <span className="pill" title={`${PLATFORMS[platform].name}: ${conn[1]}`}>
              <span className={'dot ' + conn[0]} />
              <span>{PLATFORMS[platform].name}: {conn[1]}</span>
            </span>
            <button
              type="button"
              className="theme-pill"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
              title={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            >
              {theme === 'dark' ? <IconSun /> : <IconMoon />}
              <span className="desktop-only">{theme === 'dark' ? 'Claro' : 'Oscuro'}</span>
            </button>
          </div>
        </header>

        <main className="content">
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
          {activeTab === 'model' && <Model {...props} s={s} save={saveGlobal} />}
          {activeTab === 'account' && <Account {...props} s={s} />}
        </main>
      </div>

      {toast && <div className="toast" role="status" aria-live="polite">{toast}</div>}
    </div>
  )
}
