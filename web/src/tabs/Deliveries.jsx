import { useEffect, useState } from 'react'
import { usePlatform } from '../platform'

const FILTERS = [['pending', 'Pendientes'], ['sent', 'Enviados'], ['rejected', 'Rechazados']]
const STATUS_LABEL = { pending: 'pendiente', sent: 'enviado', rejected: 'rechazado' }
const time = (t) => new Date(t).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

function DeliveryCard({ e, packs, dryRun, connected, notify }) {
  const { api } = usePlatform()
  const firstPack = packs[0] || null
  const [packId, setPackId] = useState(firstPack?.id || '')
  const [url, setUrl] = useState(firstPack?.url || '')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  // Si se agrega el primer pack después de montar, precargarlo.
  useEffect(() => {
    if (!packId && !url && packs.length) {
      setPackId(packs[0].id)
      setUrl(packs[0].url || '')
    }
  }, [packs, packId, url])

  const pickPack = (id) => {
    setPackId(id)
    const p = packs.find((x) => x.id === id)
    if (p) setUrl(p.url || '')
  }

  const run = async (fn, ok) => {
    setBusy(true)
    try { await fn(); notify(ok) }
    catch (err) { notify('Error: ' + err.message) }
    finally { setBusy(false) }
  }

  const label = e.username ? `@${e.username}` : e.name || `Instagram ${e.contactId}`
  const canSend = dryRun || connected

  return (
    <div className="card" style={{ marginBottom: 10 }}>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
        <div>
          <strong>{label}</strong>
          {e.name && e.username && <span className="hint" style={{ marginLeft: 8 }}>{e.name}</span>}
          <span className="tag" style={{ marginLeft: 8 }}>{STATUS_LABEL[e.status] || e.status}</span>
        </div>
        <small className="hint" style={{ margin: 0 }}>{time(e.updatedAt)}</small>
      </div>

      {e.text && <p className="hint" style={{ marginBottom: 8, color: 'var(--text)' }}>"{e.text}"</p>}

      {e.attachments?.length > 0 && (
        <div className="row" style={{ marginBottom: 10 }}>
          {e.attachments.map((a, i) => (
            <a key={i} href={a.url} target="_blank" rel="noreferrer" title="Abrir comprobante en grande">
              <img
                src={a.url}
                alt={`Comprobante ${i + 1}`}
                referrerPolicy="no-referrer"
                style={{ width: 120, height: 120, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--line)' }}
              />
            </a>
          ))}
        </div>
      )}

      {e.status === 'pending' ? (
        <>
          <div className="row">
            {packs.length > 0 && (
              <label className="f" style={{ maxWidth: 220 }}>
                Pack
                <select value={packId} onChange={(ev) => pickPack(ev.target.value)} disabled={busy}>
                  <option value="">(Link manual)</option>
                  {packs.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}{p.price ? ` · ${p.price}` : ''}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="f">
              Link externo del pack (editable antes de enviar)
              <input value={url} onChange={(ev) => setUrl(ev.target.value)} placeholder="https://…" disabled={busy} />
            </label>
          </div>
          <div className="row">
            <label className="f">
              Mensaje opcional (vacío = usa la plantilla)
              <input value={message} onChange={(ev) => setMessage(ev.target.value)} placeholder="Listo! Acá tenés tu pack: {url}" disabled={busy} />
            </label>
          </div>
          <div className="row" style={{ marginBottom: 0 }}>
            <button
              className="primary"
              disabled={busy || !canSend || (!url.trim() && !message.trim())}
              title={!canSend ? 'Conectá Instagram (o activá modo prueba) para enviar' : ''}
              onClick={() => run(() => api(`/deliveries/${encodeURIComponent(e.id)}/approve`, 'POST', { packId: packId || null, url, message }), dryRun ? 'Aprobado (modo prueba: no se envió DM real)' : 'Pack enviado por DM y chat reactivado')}
            >
              Aprobar y enviar pack
            </button>
            <button
              className="danger"
              disabled={busy}
              onClick={() => run(() => api(`/deliveries/${encodeURIComponent(e.id)}/reject`, 'POST', { unpause: true }), 'Comprobante rechazado')}
            >
              Rechazar
            </button>
          </div>
        </>
      ) : (
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 0 }}>
          <div className="hint" style={{ margin: 0 }}>
            {e.status === 'sent' && (
              <>
                {e.packName && <strong>{e.packName} · </strong>}
                {e.deliveredUrl && <a href={e.deliveredUrl} target="_blank" rel="noreferrer">{e.deliveredUrl}</a>}
              </>
            )}
          </div>
          <button disabled={busy} onClick={() => run(() => api(`/deliveries/${encodeURIComponent(e.id)}`, 'DELETE'), 'Eliminado')}>
            Borrar
          </button>
        </div>
      )}
    </div>
  )
}

export default function Deliveries({ s, save, notify }) {
  const { api } = usePlatform()
  const sales = s.config.sales || {}
  const packs = sales.packs || []
  const list = s.deliveries || []
  const connected = s.connection === 'open'
  const dryRun = !!s.config.dryRun

  const [filter, setFilter] = useState('pending')
  const [enabled, setEnabled] = useState(sales.enabled !== false)
  const [mercadopago, setMercadopago] = useState(sales.mercadopago || '')
  const [receiptReply, setReceiptReply] = useState(sales.receiptReply || 'Ahí enseguida te paso el link')
  const [deliveryTemplate, setDeliveryTemplate] = useState(sales.deliveryTemplate || 'Acá tenés tu {pack}: {url}')
  const [deliveryFollowUp, setDeliveryFollowUp] = useState(sales.deliveryFollowUp ?? 'que lo disfrutes mucho bb 🔥 después contame qué te pareció')
  const [draftPacks, setDraftPacks] = useState(packs)
  const [newName, setNewName] = useState('')
  const [newPrice, setNewPrice] = useState('')
  const [newUrl, setNewUrl] = useState('')

  // Envío manual
  const [manualContact, setManualContact] = useState('')
  const [manualPackId, setManualPackId] = useState('')
  const [manualUrl, setManualUrl] = useState('')
  const [manualBusy, setManualBusy] = useState(false)

  useEffect(() => {
    setEnabled(sales.enabled !== false)
    setMercadopago(sales.mercadopago || '')
    setReceiptReply(sales.receiptReply ?? 'Ahí enseguida te paso el link')
    setDeliveryTemplate(sales.deliveryTemplate ?? 'Acá tenés tu {pack}: {url}')
    setDeliveryFollowUp(sales.deliveryFollowUp ?? 'que lo disfrutes mucho bb 🔥 después contame qué te pareció')
    setDraftPacks(sales.packs || [])
  }, [sales.enabled, sales.mercadopago, sales.receiptReply, sales.deliveryTemplate, sales.deliveryFollowUp, JSON.stringify(sales.packs || [])])

  const addPack = () => {
    if (!newName.trim() || !newUrl.trim()) return notify('Completá nombre y link externo del pack')
    const id = 'pack_' + Date.now()
    setDraftPacks([...draftPacks, { id, name: newName.trim(), price: newPrice.trim(), url: newUrl.trim() }])
    setNewName('')
    setNewPrice('')
    setNewUrl('')
  }

  const removePack = (id) => setDraftPacks(draftPacks.filter((p) => p.id !== id))

  const saveSales = () => save({
    sales: {
      enabled,
      mercadopago: mercadopago.trim(),
      receiptReply: receiptReply.trim(),
      deliveryTemplate: deliveryTemplate.trim(),
      deliveryFollowUp: deliveryFollowUp.trim(),
      packs: draftPacks,
    },
  }, 'Configuración de entregas guardada')

  const sendManual = async () => {
    if (!manualContact.trim() || !manualUrl.trim()) return notify('Elegí contacto y link externo')
    setManualBusy(true)
    try {
      const c = (s.config.contacts || []).find((x) => x.number === manualContact)
      await api('/deliveries/send', 'POST', {
        contactId: manualContact.trim(),
        username: c?.username || '',
        name: c?.name || '',
        packId: manualPackId || null,
        url: manualUrl.trim(),
      })
      notify(dryRun ? 'Enviado (modo prueba)' : 'Pack enviado por DM')
      setManualUrl('')
    } catch (e) {
      notify('Error: ' + e.message)
    } finally {
      setManualBusy(false)
    }
  }

  const counts = Object.fromEntries(FILTERS.map(([k]) => [k, list.filter((e) => e.status === k).length]))
  const shown = list.filter((e) => e.status === filter)

  return (
    <>
      <div className="card">
        <h2>Comprobantes de MercadoPago</h2>
        <p className="hint">
          Cuando alguien manda una captura por Instagram, el bot responde confirmando recepción, pausa ese chat y te deja la captura acá para que la verifiques en MercadoPago antes de aprobar y enviar el link.
        </p>
        <nav className="tabs" style={{ marginBottom: 12 }}>
          {FILTERS.map(([k, l]) => (
            <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>
              {l}{counts[k] > 0 && <span className="badge" style={k === 'pending' ? undefined : { background: 'var(--muted)' }}>{counts[k]}</span>}
            </button>
          ))}
        </nav>
        {shown.length === 0 ? (
          <p className="hint" style={{ marginBottom: 0 }}>No hay entregas en esta vista.</p>
        ) : (
          shown.map((e) => <DeliveryCard key={e.id} e={e} packs={packs} dryRun={dryRun} connected={connected} notify={notify} />)
        )}
      </div>

      <div className="card">
        <h2>Catálogo de packs y MercadoPago</h2>
        <p className="hint">
          El bot solo ve los nombres, precios y tu alias de MercadoPago — nunca ve los links de los packs, así que no puede filtrarlos ni mandarlos sin tu aprobación.
        </p>

        <div className="row">
          <label className="switch">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <span />
          </label>
          <span>Detectar capturas de comprobantes automáticamente y pausar el chat hasta aprobar</span>
        </div>

        <div className="row">
          <label className="f">
            Alias o CVU de MercadoPago
            <input value={mercadopago} onChange={(e) => setMercadopago(e.target.value)} placeholder="ej. mi.alias.mp" />
          </label>
        </div>

        <div className="row">
          <label className="f">
            Mensaje automático al recibir una captura
            <input value={receiptReply} onChange={(e) => setReceiptReply(e.target.value)} />
          </label>
        </div>

        <div className="row">
          <label className="f">
            Plantilla de entrega (usá {'{pack}'} y {'{url}'})
            <input value={deliveryTemplate} onChange={(e) => setDeliveryTemplate(e.target.value)} />
          </label>
        </div>

        <div className="row">
          <label className="f">
            Mensaje aparte después del pack (opcional; dejalo vacío para no enviarlo)
            <input value={deliveryFollowUp} onChange={(e) => setDeliveryFollowUp(e.target.value)} placeholder="que lo disfrutes mucho bb 🔥 después contame qué te pareció" />
          </label>
        </div>

        <div className="settings-section">
          <h3>Packs configurados</h3>
          {draftPacks.length === 0 && <p className="hint">Todavía no cargaste packs.</p>}
          {draftPacks.map((p) => (
            <div key={p.id} className="row" style={{ justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
              <div>
                <strong>{p.name}</strong>{p.price && <span className="tag" style={{ marginLeft: 8 }}>{p.price}</span>}
                <div className="hint" style={{ margin: 0, wordBreak: 'break-all' }}>{p.url}</div>
              </div>
              <button className="danger" onClick={() => removePack(p.id)}>Quitar</button>
            </div>
          ))}
          <div className="row" style={{ marginTop: 10 }}>
            <label className="f">
              Nombre del pack
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Pack básico" />
            </label>
            <label className="f" style={{ maxWidth: 160 }}>
              Precio (ARS)
              <input value={newPrice} onChange={(e) => setNewPrice(e.target.value)} placeholder="$5000" />
            </label>
            <label className="f">
              Link externo
              <input value={newUrl} onChange={(e) => setNewUrl(e.target.value)} placeholder="https://…" />
            </label>
            <button onClick={addPack} style={{ alignSelf: 'flex-end' }}>Agregar pack</button>
          </div>
        </div>

        <div className="row" style={{ marginTop: 12, marginBottom: 0 }}>
          <button className="primary" onClick={saveSales}>Guardar configuración</button>
        </div>
      </div>

      <div className="card">
        <h2>Envío manual</h2>
        <p className="hint">Para mandar un pack directo a un contacto de Instagram sin esperar una captura.</p>
        <div className="row">
          <label className="f">
            Contacto
            <select value={manualContact} onChange={(e) => setManualContact(e.target.value)}>
              <option value="">Elegí un contacto…</option>
              {(s.config.contacts || []).map((c) => (
                <option key={c.number} value={c.number}>{c.username ? `@${c.username}` : c.name || c.number}</option>
              ))}
            </select>
          </label>
          {packs.length > 0 && (
            <label className="f" style={{ maxWidth: 220 }}>
              Pack
              <select value={manualPackId} onChange={(e) => {
                setManualPackId(e.target.value)
                const p = packs.find((x) => x.id === e.target.value)
                if (p) setManualUrl(p.url || '')
              }}>
                <option value="">(Link manual)</option>
                {packs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          )}
          <label className="f">
            Link externo
            <input value={manualUrl} onChange={(e) => setManualUrl(e.target.value)} placeholder="https://…" />
          </label>
        </div>
        <button className="primary" disabled={manualBusy || (!dryRun && !connected)} onClick={sendManual}>
          Enviar pack ahora
        </button>
      </div>
    </>
  )
}
