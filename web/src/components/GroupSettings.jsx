import { useState } from 'react'
import { api } from '../api'
import ContactStyle from './ContactStyle'
import { HelpField, SectionHeader } from './Help'

// Ajustes de grupos: reglas propias, aparte de las de contactos.
// El bot habla como máximo una vez cada X minutos y contesta lo que se dijo en ese tiempo.
export default function GroupSettings({ s, save, notify }) {
  const groups = s.config.groups ?? { intervalMin: 10, list: [] }
  const [intervalMin, setIntervalMin] = useState(groups.intervalMin)
  const [available, setAvailable] = useState(null) // grupos de WhatsApp (se cargan a pedido)
  const [loading, setLoading] = useState(false)
  const setList = (list) => save({ groups: { ...groups, list } })

  const load = async () => {
    setLoading(true)
    try { setAvailable(await api('/groups')) } catch (e) { notify(e.message) } finally { setLoading(false) }
  }
  const saveInterval = () => {
    if (!(intervalMin >= 1)) return notify('Poné al menos 1 minuto')
    save({ groups: { ...groups, intervalMin } })
  }
  const add = (g) => setList([...groups.list, { id: g.id, name: g.name, enabled: false, paused: false }])
  const update = (id, patch) => setList(groups.list.map((g) => (g.id === id ? { ...g, ...patch } : g)))
  const configured = new Set(groups.list.map((g) => g.id))
  const connected = s.connection === 'open'

  return (
    <div className="card">
      <SectionHeader
        title="Configuración de Grupos"
        summary="Controla cada cuánto puede participar el bot en grupos de WhatsApp."
        help={
          <>
            En los grupos el bot funciona distinto que con los contactos: habla como máximo <b>un mensaje cada X minutos</b> y en ese mensaje contesta lo que se dijo mientras tanto. Si escribís vos en el grupo, cuenta como su turno y vuelve a esperar X minutos. No manda seguimientos. Los temas sensibles y el modo prueba se respetan igual.
          </>
        }
      />
      <div className="row fields">
        <HelpField
          label="Un mensaje cada (minutos)"
          summary="Intervalo mínimo entre cada intervención del bot en un grupo."
          help="El bot lee lo que se habló en el grupo y contesta como máximo una vez cada esta cantidad de minutos. Si escribís vos, el contador vuelve a empezar."
          style={{ maxWidth: 320 }}
        >
          <input type="number" min="1" value={intervalMin} onChange={(e) => setIntervalMin(Number(e.target.value))} />
        </HelpField>
        <button className="primary" style={{ alignSelf: 'flex-end' }} onClick={saveInterval}>Guardar</button>
      </div>

      <SectionHeader
        as="h3"
        title="Grupos donde responde"
        summary="Lista de grupos agregados donde podés habilitar o pausar al bot."
        help="Los grupos que agregues arrancan desactivados. Podés activarlos acá o desde la pestaña Contactos, y también entrenarles un estilo propio."
        style={{ marginTop: 16 }}
      />
      {groups.list.length === 0 && <p className="hint">Todavía no agregaste ningún grupo.</p>}
      {groups.list.map((g) => (
        <div className="big" key={g.id}>
          <div>
            <h2>{g.name || g.id}</h2>
            <p className="hint" style={{ margin: 0 }}>{g.paused ? 'En pausa (tema sensible)' : g.enabled ? 'Activo' : 'Desactivado'}</p>
            <ContactStyle number={g.id} style={s.contactStyles?.[g.id]} notify={notify} />
          </div>
          <div className="row" style={{ margin: 0 }}>
            {g.paused && <button onClick={() => update(g.id, { paused: false })}>Reanudar</button>}
            <label className="switch" title="Activar / desactivar">
              <input type="checkbox" checked={g.enabled} onChange={(e) => update(g.id, { enabled: e.target.checked })} /><span />
            </label>
            <button className="danger" onClick={() => confirm('¿Quitar grupo?') && setList(groups.list.filter((x) => x.id !== g.id))}>Quitar</button>
          </div>
        </div>
      ))}

      <div className="row" style={{ marginTop: 12 }}>
        <button onClick={load} disabled={!connected || loading} title={connected ? '' : 'Conectá WhatsApp primero'}>{loading ? 'Cargando…' : 'Buscar mis grupos'}</button>
      </div>
      {available && available.filter((g) => !configured.has(g.id)).map((g) => (
        <div className="row" key={g.id} style={{ justifyContent: 'space-between' }}>
          <span>{g.name} <span className="hint">({g.size} personas)</span></span>
          <button onClick={() => add(g)}>Agregar</button>
        </div>
      ))}
      {available?.length === 0 && <p className="hint">No estás en ningún grupo.</p>}
    </div>
  )
}
