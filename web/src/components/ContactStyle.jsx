import { useState } from 'react'
import { usePlatform } from '../platform'

const EMOTIONS = [
  ['openness', 'Apertura / Confianza'],
  ['anger', 'Enojo / Fastidio'],
  ['humor', 'Humor / Complicidad'],
  ['affection', 'Afecto / Romántico'],
  ['interest', 'Interés / Curiosidad'],
  ['energy', 'Energía / Batería social'],
]

// Estilo del bot para un contacto: propio (entrenado con su chat) o el general, notas manuales, memoria y estado emocional.
export default function ContactStyle({ number, style, notify }) {
  const { api } = usePlatform()
  const [open, setOpen] = useState(false)
  const [notes, setNotes] = useState(null) // null = todavía no se cargaron
  const [facts, setFacts] = useState(null) // string[] | null
  const [emotions, setEmotions] = useState(null)
  const [newFact, setNewFact] = useState('')
  const base = `/contacts/${encodeURIComponent(number)}`

  const toggle = async () => {
    if (!open && notes === null) {
      try {
        const [n, m, em] = await Promise.all([
          api(`${base}/notes`),
          api(`${base}/memory`),
          api(`${base}/emotions`).catch(() => ({ state: null })),
        ])
        setNotes(n.text || '')
        setFacts(m.facts || [])
        setEmotions(em.state || null)
      } catch (e) { return notify(e.message) }
    }
    setOpen(!open)
  }

  const saveEmotions = async () => {
    try {
      const r = await api(`${base}/emotions`, 'PUT', { state: emotions })
      setEmotions(r.state || emotions)
      notify('Estado emocional guardado')
    } catch (e) { notify(e.message) }
  }

  const resetEmotions = async () => {
    try {
      const r = await api(`${base}/emotions`, 'DELETE')
      setEmotions(r.state || null)
      notify('Estado emocional reiniciado')
    } catch (e) { notify(e.message) }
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
        {' · '}<a href="#" onClick={(e) => { e.preventDefault(); toggle() }}>{open ? 'Cerrar' : 'Cómo le hablo, memoria y estado emocional'}</a>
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

          {emotions && (
            <div className="settings-section" style={{ marginTop: 10, paddingTop: 10 }}>
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
                <h4 style={{ margin: 0 }}>Estado emocional (0–100)</h4>
                <div className="row" style={{ margin: 0 }}>
                  <button className="primary" onClick={saveEmotions}>Guardar</button>
                  <button onClick={resetEmotions}>Reiniciar</button>
                </div>
              </div>
              <p className="hint" style={{ marginBottom: 8 }}>
                Se actualiza automáticamente en cada mensaje y moldea el tono del bot. Podés ajustarlo a mano si querés.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
                {EMOTIONS.map(([key, label]) => (
                  <label key={key} className="f" style={{ minWidth: 0 }}>
                    <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>{label}</span>
                      <strong>{emotions[key] ?? 0}</strong>
                    </span>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={emotions[key] ?? 0}
                      onChange={(e) => setEmotions({ ...emotions, [key]: Number(e.target.value) })}
                      style={{ padding: 0 }}
                    />
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
