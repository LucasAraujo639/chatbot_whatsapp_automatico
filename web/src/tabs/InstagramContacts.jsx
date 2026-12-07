import ContactStyle from '../components/ContactStyle'
import { SectionHeader } from '../components/Help'

// Contactos de Instagram: a quiénes responde el bot. Instagram no deja buscar a alguien por @usuario,
// así que se agregan desde la bandeja de Desconocidos cuando te escriben ("Agregar a contactos").
export default function InstagramContacts({ s, save, notify }) {
  const contacts = s.config.contacts
  const set = (list) => save({ contacts: list })
  const label = (c) => c.name || (c.username ? '@' + c.username : c.number)

  return (
    <div className="card">
      <SectionHeader
        title="Contactos de Instagram a los que responde el bot"
        summary="Lista de personas de Instagram a las que el bot tiene permiso para contestar."
        help={
          <>
            Solo responde a los que estén activados. Para sumar a alguien, esperá a que te escriba: aparece en <b>Desconocidos</b> y desde ahí tocás <b>Agregar a contactos</b> (Instagram no permite buscar a una persona por su @usuario). Son independientes de los contactos de WhatsApp.
          </>
        }
      />
      {contacts.length === 0 && <p className="hint">No hay contactos todavía.</p>}
      {contacts.map((c) => (
        <div className={'big' + (c.ignored ? ' live' : '')} key={c.number}>
          <div>
            <h2>
              {label(c)}
              {c.ignored && <span className="tag" style={{ marginLeft: 8, color: 'var(--danger)', borderColor: 'var(--danger)' }}>Ignorado · [IGNORE_USER]</span>}
            </h2>
            <p className="hint" style={{ margin: 0 }}>
              {c.username && <a href={`https://instagram.com/${c.username}`} target="_blank" rel="noreferrer">@{c.username}</a>}
              {c.username ? ' · ' : ''}ID {c.number}{c.ignored ? ' · cortó la charla por boludeo/falta de respeto' : c.paused ? ' · en pausa' : ''}
            </p>
            <ContactStyle number={c.number} style={s.contactStyles?.[c.number]} notify={notify} />
          </div>
          <div className="row" style={{ margin: 0 }}>
            {c.paused && (
              <button className="primary" onClick={() => set(contacts.map((x) => (x.number === c.number ? { ...x, paused: false, ignored: false } : x)))}>
                {c.ignored ? 'Volver a habilitar' : 'Reactivar'}
              </button>
            )}
            <label className="switch" title="Activar / desactivar">
              <input type="checkbox" checked={c.enabled} onChange={(e) => set(contacts.map((x) => (x.number === c.number ? { ...x, enabled: e.target.checked } : x)))} /><span />
            </label>
            <button className="danger" onClick={() => confirm('¿Quitar contacto? El bot deja de contestarle.') && set(contacts.filter((x) => x.number !== c.number))}>Quitar</button>
          </div>
        </div>
      ))}
    </div>
  )
}
