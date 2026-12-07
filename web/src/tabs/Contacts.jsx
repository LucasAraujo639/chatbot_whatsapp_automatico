import { useState } from 'react'
import ContactStyle from '../components/ContactStyle'
import { HelpField, SectionHeader } from '../components/Help'
import { api } from '../api'
import { cleanNumber, isValidNumber } from '../lib/phone'

// Resultado de /contacts/verify → texto + color para mostrar al usuario
function describe(r) {
  if (!r.valid) return { cls: 'bad', text: 'Formato inválido: usá solo dígitos con código de país, sin + ni 0 inicial.' }
  if (r.exists && r.suggestion) return { cls: 'warn', text: `Existe en WhatsApp, pero con el número ${r.suggestion}. Corregilo para que coincida.` }
  if (r.exists) return { cls: 'ok', text: 'Existe en WhatsApp ✓' }
  return { cls: 'bad', text: 'No se encontró en WhatsApp. Revisá el código de país y el número.' }
}

export default function Contacts({ s, save, notify }) {
  const [number, setNumber] = useState('')
  const [name, setName] = useState('')
  const [checks, setChecks] = useState({}) // number -> resultado de verificación
  const [checking, setChecking] = useState(null)
  const contacts = s.config.contacts
  const set = (list) => save({ contacts: list })

  const verify = async (raw) => {
    const n = cleanNumber(raw)
    setChecking(n)
    try {
      const result = await api('/contacts/verify', 'POST', { number: n })
      setChecks((c) => ({ ...c, [n]: describe(result) }))
    } catch (e) {
      notify('No se pudo verificar: ' + e.message)
    } finally {
      setChecking(null)
    }
  }

  const add = () => {
    const n = cleanNumber(number)
    if (!isValidNumber(n)) return notify('Número inválido: solo dígitos con código de país (ej. 5491122334455), sin + ni 0 inicial')
    if (contacts.some((c) => c.number === n)) return notify('Ese número ya está en la lista')
    set([...contacts, { number: n, name, enabled: false, paused: false }])
    setNumber(''); setName('')
  }

  const connected = s.connection === 'open'
  const typed = cleanNumber(number)
  const groups = s.config.groups ?? { list: [] }
  const setGroup = (id, patch) => save({ groups: { ...groups, list: groups.list.map((g) => (g.id === id ? { ...g, ...patch } : g)) } })
  return (
    <>
    <div className="card">
      <SectionHeader
        title="Contactos a los que responde el bot"
        summary="Lista de personas de WhatsApp a las que el bot tiene permiso para contestar."
        help="Solo responde a los que estén activados. Número con código de país, sin + (ej. 5491122334455). Los nuevos arrancan desactivados. Si algo no responde, usá “Verificar” (necesita WhatsApp conectado) y mirá el log de Actividad: ahí aparece el número real de quien te escribe."
      />
      <div className="row fields">
        <HelpField
          label="Número"
          summary="Número de WhatsApp del contacto con código de país."
          help="Ingresá solo dígitos con código de país, sin + ni 0 inicial (ej. 5491122334455). Podés usar “Verificar” para comprobar si existe en WhatsApp."
        >
          <input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="5491122334455" inputMode="numeric" />
        </HelpField>
        <HelpField
          label="Nombre (opcional)"
          summary="Nombre para identificar más fácil al contacto en el panel."
          help="Solo se muestra en tu lista de contactos y en el selector de entrenamiento por contacto."
        >
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </HelpField>
        <button style={{ alignSelf: 'flex-end' }} onClick={() => verify(number)} disabled={!connected || !typed || checking === typed} title={connected ? '' : 'Conectá WhatsApp primero'}>Verificar</button>
        <button className="primary" style={{ alignSelf: 'flex-end' }} onClick={add}>Agregar</button>
      </div>
      {checks[typed] && typed && <p className={'hint check ' + checks[typed].cls}>{checks[typed].text}</p>}
      {contacts.length === 0 && <p className="hint">No hay contactos todavía.</p>}
      {contacts.map((c) => (
        <div className={'big' + (c.ignored ? ' live' : '')} key={c.number}>
          <div>
            <h2>
              {c.name || c.number}
              {c.ignored && <span className="tag" style={{ marginLeft: 8, color: 'var(--danger)', borderColor: 'var(--danger)' }}>Ignorado · [IGNORE_USER]</span>}
            </h2>
            <p className="hint" style={{ margin: 0 }}>{c.number}{c.ignored ? ' · cortó la charla por boludeo/falta de respeto' : c.paused ? ' · en pausa' : ''}</p>
            {checks[c.number] && <p className={'hint check ' + checks[c.number].cls} style={{ margin: '4px 0 0' }}>{checks[c.number].text}</p>}
            <ContactStyle number={c.number} style={s.contactStyles?.[c.number]} notify={notify} />
          </div>
          <div className="row" style={{ margin: 0 }}>
            {c.paused && (
              <button className="primary" onClick={() => set(contacts.map((x) => (x.number === c.number ? { ...x, paused: false, ignored: false } : x)))}>
                {c.ignored ? 'Volver a habilitar' : 'Reactivar'}
              </button>
            )}
            <button onClick={() => verify(c.number)} disabled={!connected || checking === c.number} title={connected ? '' : 'Conectá WhatsApp primero'}>Verificar</button>
            <label className="switch" title="Activar / desactivar">
              <input type="checkbox" checked={c.enabled} onChange={(e) => set(contacts.map((x) => (x.number === c.number ? { ...x, enabled: e.target.checked } : x)))} /><span />
            </label>
            <button className="danger" onClick={() => confirm('¿Quitar contacto?') && set(contacts.filter((x) => x.number !== c.number))}>Quitar</button>
          </div>
        </div>
      ))}
    </div>

    <div className="card">
      <SectionHeader
        title="Grupos"
        summary="Activa o desactiva el bot en los grupos de WhatsApp que agregaste."
        help="Los grupos que agregaste en Ajustes → Configuración de Grupos. Activalos o desactivalos acá igual que a un contacto; ahí se configura cada cuántos minutos habla el bot y se agregan o quitan grupos."
      />
      {groups.list.length === 0 && <p className="hint">No agregaste grupos todavía.</p>}
      {groups.list.map((g) => (
        <div className="big" key={g.id}>
          <div>
            <h2>{g.name || g.id}</h2>
            <p className="hint" style={{ margin: 0 }}>Grupo{g.paused ? ' · en pausa (tema sensible)' : ''}</p>
            <ContactStyle number={g.id} style={s.contactStyles?.[g.id]} notify={notify} />
          </div>
          <div className="row" style={{ margin: 0 }}>
            {g.paused && <button onClick={() => setGroup(g.id, { paused: false })}>Reanudar</button>}
            <label className="switch" title="Activar / desactivar">
              <input type="checkbox" checked={g.enabled} onChange={(e) => setGroup(g.id, { enabled: e.target.checked })} /><span />
            </label>
          </div>
        </div>
      ))}
    </div>
    </>
  )
}
