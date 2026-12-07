import { useEffect, useState } from 'react'
import { usePlatform } from '../platform'
import { HelpField, HelpInline, SectionHeader } from '../components/Help'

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
          <div className="row fields">
            {packs.length > 0 && (
              <HelpField
                label="Pack"
                summary="Elige qué pack del catálogo enviar."
                help="Al elegir un pack se completa automáticamente su link externo abajo, aunque podés editarlo antes de enviar."
                style={{ maxWidth: 240 }}
              >
                <select value={packId} onChange={(ev) => pickPack(ev.target.value)} disabled={busy}>
                  <option value="">(Link manual)</option>
                  {packs.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}{p.price ? ` · ${p.price}` : ''}</option>
                  ))}
                </select>
              </HelpField>
            )}
            <HelpField
              label="Link externo del pack"
              summary="Enlace que se le enviará al comprador."
              help="Podés dejar el link del pack seleccionado o pegarle uno distinto antes de aprobar el envío."
            >
              <input value={url} onChange={(ev) => setUrl(ev.target.value)} placeholder="https://…" disabled={busy} />
            </HelpField>
          </div>
          <div className="row fields">
            <HelpField
              label="Mensaje opcional"
              summary="Texto personalizado para acompañar la entrega."
              help="Si lo dejás vacío, se usa la plantilla de entrega configurada en el catálogo de packs."
            >
              <input value={message} onChange={(ev) => setMessage(ev.target.value)} placeholder="Listo! Acá tenés tu pack: {url}" disabled={busy} />
            </HelpField>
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
        <SectionHeader
          title="Comprobantes de MercadoPago"
          summary="Bandeja de comprobantes recibidos para revisar antes de enviar un pack."
          help="Cuando alguien manda una captura por Instagram, el bot responde confirmando recepción, pausa ese chat y te deja la captura acá para que la verifiques en MercadoPago antes de aprobar y enviar el link."
        />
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
        <SectionHeader
          title="Catálogo de packs y MercadoPago"
          summary="Configura tus packs, precios, alias de cobro y mensajes de entrega."
          help="El bot solo ve los nombres, precios y tu alias de MercadoPago — nunca ve los links de los packs, así que no puede filtrarlos ni mandarlos sin tu aprobación."
        />

        <HelpInline
          label="Detección automática de comprobantes"
          summary="Pausa el chat y guarda la captura cuando alguien envía un comprobante."
          help="Cuando está activo, al recibir una captura el bot responde confirmando recepción, pausa ese chat y te deja la imagen arriba para que la apruebes antes de enviar el pack."
          control={
            <label className="switch">
              <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              <span />
            </label>
          }
        />

        <div className="row fields">
          <HelpField
            label="Alias o CVU de MercadoPago"
            summary="Dato de cobro que el bot comparte cuando alguien quiere comprar."
            help="El bot pasa este alias o CVU a los contactos cuando preguntan dónde transferir."
          >
            <input value={mercadopago} onChange={(e) => setMercadopago(e.target.value)} placeholder="ej. mi.alias.mp" />
          </HelpField>
        </div>

        <div className="row fields">
          <HelpField
            label="Mensaje automático al recibir una captura"
            summary="Respuesta inmediata cuando alguien envía un comprobante."
            help="Se envía automáticamente ni bien llega la imagen del comprobante, mientras vos verificás el pago en MercadoPago."
          >
            <input value={receiptReply} onChange={(e) => setReceiptReply(e.target.value)} />
          </HelpField>
        </div>

        <div className="row fields">
          <HelpField
            label="Plantilla de entrega"
            summary="Mensaje con el que se envía el pack cuando aprobás un comprobante."
            help={<>Usá <code>{'{pack}'}</code> para insertar el nombre del pack y <code>{'{url}'}</code> para el link externo.</>}
          >
            <input value={deliveryTemplate} onChange={(e) => setDeliveryTemplate(e.target.value)} />
          </HelpField>
        </div>

        <div className="row fields">
          <HelpField
            label="Mensaje aparte después del pack (opcional)"
            summary="Segundo mensaje automático que se envía luego del link."
            help="Si querés sumar un cierre o saludo después de entregar el link, escribilo acá. Dejalo vacío para no enviarlo."
          >
            <input value={deliveryFollowUp} onChange={(e) => setDeliveryFollowUp(e.target.value)} placeholder="que lo disfrutes mucho bb 🔥 después contame qué te pareció" />
          </HelpField>
        </div>

        <div className="settings-section">
          <SectionHeader
            as="h3"
            title="Packs configurados"
            summary="Lista de packs disponibles con su precio y link privado de entrega."
            help="El bot solo conoce el nombre y el precio para responder consultas. El link externo queda guardado aparte y solo se envía cuando vos aprobás la entrega."
          />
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
          <div className="row fields" style={{ marginTop: 10 }}>
            <HelpField
              label="Nombre del pack"
              summary="Nombre con el que el bot ofrece este pack."
              help="Este nombre es visible para el bot cuando informa tu catálogo."
            >
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Pack básico" />
            </HelpField>
            <HelpField
              label="Precio (ARS)"
              summary="Precio que informa el bot."
              help="Valor que el bot comunica cuando le preguntan cuánto sale este pack."
              style={{ maxWidth: 180 }}
            >
              <input value={newPrice} onChange={(e) => setNewPrice(e.target.value)} placeholder="$5000" />
            </HelpField>
            <HelpField
              label="Link externo"
              summary="URL privada del pack que se manda al aprobar."
              help="El bot nunca ve ni comparte este link por su cuenta; solo se envía cuando vos aprobás la entrega."
            >
              <input value={newUrl} onChange={(e) => setNewUrl(e.target.value)} placeholder="https://…" />
            </HelpField>
            <button onClick={addPack} style={{ alignSelf: 'flex-end' }}>Agregar pack</button>
          </div>
        </div>

        <div className="row" style={{ marginTop: 12, marginBottom: 0 }}>
          <button className="primary" onClick={saveSales}>Guardar configuración</button>
        </div>
      </div>

      <div className="card">
        <SectionHeader
          title="Envío manual"
          summary="Envía un pack directamente a un contacto sin esperar un comprobante."
          help="Sirve para mandar un pack directo por DM a un contacto de Instagram sin que haya enviado una captura previa."
        />
        <div className="row fields">
          <HelpField
            label="Contacto"
            summary="Persona de Instagram que recibirá el pack."
            help="Solo aparecen los contactos que ya están agregados en tu lista de Contactos de Instagram."
          >
            <select value={manualContact} onChange={(e) => setManualContact(e.target.value)}>
              <option value="">Elegí un contacto…</option>
              {(s.config.contacts || []).map((c) => (
                <option key={c.number} value={c.number}>{c.username ? `@${c.username}` : c.name || c.number}</option>
              ))}
            </select>
          </HelpField>
          {packs.length > 0 && (
            <HelpField
              label="Pack"
              summary="Completa el link automáticamente desde tu catálogo."
              help="Opcional: elegí un pack guardado para rellenar su link, o dejalo en Link manual."
              style={{ maxWidth: 240 }}
            >
              <select value={manualPackId} onChange={(e) => {
                setManualPackId(e.target.value)
                const p = packs.find((x) => x.id === e.target.value)
                if (p) setManualUrl(p.url || '')
              }}>
                <option value="">(Link manual)</option>
                {packs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </HelpField>
          )}
          <HelpField
            label="Link externo"
            summary="Enlace que se enviará por DM."
            help="URL del pack que le va a llegar al contacto elegido."
          >
            <input value={manualUrl} onChange={(e) => setManualUrl(e.target.value)} placeholder="https://…" />
          </HelpField>
        </div>
        <button className="primary" disabled={manualBusy || (!dryRun && !connected)} onClick={sendManual}>
          Enviar pack ahora
        </button>
      </div>
    </>
  )
}
