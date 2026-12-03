import { useState } from 'react'
import { usePlatform } from '../platform'

// Estilo del bot para un contacto: propio (entrenado con su chat) o el general, más notas de cómo le hablás.
export default function ContactStyle({ number, style, notify }) {
  const { api } = usePlatform()
  const [open, setOpen] = useState(false)
  const [notes, setNotes] = useState(null) // null = todavía no se cargaron

  const toggle = async () => {
    if (!open && notes === null) {
      try { setNotes((await api(`/contacts/${encodeURIComponent(number)}/notes`)).text) } catch (e) { return notify(e.message) }
    }
    setOpen(!open)
  }
  const saveNotes = () => api(`/contacts/${encodeURIComponent(number)}/notes`, 'PUT', { text: notes }).then(() => notify('Guardado'), (e) => notify(e.message))
  const reset = () => confirm('¿Borrar su estilo propio? Va a usar el estilo general (las notas se conservan).') &&
    api(`/contacts/${encodeURIComponent(number)}/style`, 'DELETE').then(() => notify('Ahora usa el estilo general'), (e) => notify(e.message))

  return (
    <div style={{ marginTop: 4 }}>
      <p className="hint" style={{ margin: 0 }}>
        {style ? <>Estilo propio: {style.pairs ?? 0} conversaciones, {style.vocabulary ?? 0} palabras</> : 'Usa el estilo general (entrenalo con su chat en Entrenamiento)'}
        {' · '}<a href="#" onClick={(e) => { e.preventDefault(); toggle() }}>{open ? 'Cerrar' : 'Cómo le hablo'}</a>
      </p>
      {open && (
        <div style={{ marginTop: 8 }}>
          <textarea
            style={{ minHeight: 80 }}
            value={notes ?? ''}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Ej.: es mi jefe, hablale formal y sin emojis. / Es mi hermana, le digo 'gorda' y somos de joder."
          />
          <div className="row" style={{ marginTop: 6 }}>
            <button className="primary" onClick={saveNotes}>Guardar</button>
            {style && <button className="danger" onClick={reset}>Volver al estilo general</button>}
          </div>
        </div>
      )}
    </div>
  )
}
