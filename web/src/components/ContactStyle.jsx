import { useState } from 'react'
import { usePlatform } from '../platform'

// Estilo del bot para un contacto: propio (entrenado con su chat) o el general, notas manuales y memoria automática.
export default function ContactStyle({ number, style, notify }) {
  const { api } = usePlatform()
  const [open, setOpen] = useState(false)
  const [notes, setNotes] = useState(null) // null = todavía no se cargaron
  const [facts, setFacts] = useState(null) // string[] | null
  const [newFact, setNewFact] = useState('')
  const base = `/contacts/${encodeURIComponent(number)}`

  const toggle = async () => {
    if (!open && notes === null) {
      try {
        const [n, m] = await Promise.all([api(`${base}/notes`), api(`${base}/memory`)])
        setNotes(n.text || '')
        setFacts(m.facts || [])
      } catch (e) { return notify(e.message) }
    }
    setOpen(!open)
  }

  const saveNotes = () => api(`${base}/notes`, 'PUT', { text: notes }).then(() => notify('Guardado'), (e) => notify(e.message))

  const saveFacts = async (next, msg = 'Memoria actualizada') => {
    try {
      const r = await api(`${base}/memory`, 'PUT', { facts: next })
      setFacts(r.facts || [])
      notify(msg)
    } catch (e) { notify(e.message) }
  }

  const addFact = () => {
    const clean = newFact.trim()
    if (!clean) return
    setNewFact('')
    saveFacts([...(facts || []), clean], 'Dato agregado a memoria')
  }

  const removeFact = (i) => saveFacts((facts || []).filter((_, idx) => idx !== i), 'Dato quitado')
  const clearMemory = () => confirm('¿Borrar toda la memoria guardada de este contacto?') &&
    api(`${base}/memory`, 'DELETE').then(() => { setFacts([]); notify('Memoria borrada') }, (e) => notify(e.message))

  const reset = () => confirm('¿Borrar su estilo propio? Va a usar el estilo general (las notas y la memoria se conservan).') &&
    api(`${base}/style`, 'DELETE').then(() => notify('Ahora usa el estilo general'), (e) => notify(e.message))

  return (
    <div style={{ marginTop: 4 }}>
      <p className="hint" style={{ margin: 0 }}>
        {style ? <>Estilo propio: {style.pairs ?? 0} conversaciones, {style.vocabulary ?? 0} palabras</> : 'Usa el estilo general (entrenalo con su chat en Entrenamiento)'}
        {' · '}<a href="#" onClick={(e) => { e.preventDefault(); toggle() }}>{open ? 'Cerrar' : 'Cómo le hablo y memoria'}</a>
      </p>
      {open && (
        <div style={{ marginTop: 8 }}>
          <label className="f" style={{ marginBottom: 6 }}>
            Cómo le hablo (notas manuales)
            <textarea
              style={{ minHeight: 75 }}
              value={notes ?? ''}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej.: es mi jefe, hablale formal y sin emojis. / Es mi hermana, le digo 'gorda' y somos de joder."
            />
          </label>
          <div className="row" style={{ marginTop: 6 }}>
            <button className="primary" onClick={saveNotes}>Guardar notas</button>
            {style && <button className="danger" onClick={reset}>Volver al estilo general</button>}
          </div>

          <div className="settings-section" style={{ marginTop: 10, paddingTop: 10 }}>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
              <h4 style={{ margin: 0 }}>Memoria de este contacto</h4>
              {facts?.length > 0 && <button className="danger" onClick={clearMemory}>Borrar memoria</button>}
            </div>
            <p className="hint" style={{ marginBottom: 8 }}>
              Se actualiza sola cada 8 mensajes con hechos duraderos (ciudad, gustos, club, compras). También podés sumar o quitar datos a mano.
            </p>
            {!facts?.length ? (
              <p className="hint" style={{ marginBottom: 8 }}>Todavía no hay datos guardados de esta persona.</p>
            ) : (
              <div className="chips" style={{ marginBottom: 8 }}>
                {facts.map((f, i) => (
                  <span className="chip" key={`${f}-${i}`}>
                    {f}
                    <button title="Quitar" onClick={() => removeFact(i)}>×</button>
                  </span>
                ))}
              </div>
            )}
            <div className="row" style={{ marginBottom: 0 }}>
              <input
                style={{ flex: 1 }}
                value={newFact}
                onChange={(e) => setNewFact(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addFact())}
                placeholder="Ej. Vive en Córdoba · Hincha de Boca · Ya compró Pack básico"
              />
              <button onClick={addFact}>Agregar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
