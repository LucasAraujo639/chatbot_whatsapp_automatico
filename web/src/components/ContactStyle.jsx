import { useState } from 'react'
import { usePlatform } from '../platform'
import { HelpField, SectionHeader } from './Help'

const EMOTIONS = [
  ['openness', 'Apertura / Confianza', 'Qué tan abierto y cercano se muestra el bot.', 'Valores altos hacen que el bot comparta más y hable con más confianza; valores bajos lo mantienen más reservado.'],
  ['anger', 'Enojo / Fastidio', 'Nivel de molestia o distancia en el tono.', 'Valores altos vuelven las respuestas más cortantes o secas; en 0 responde sin fastidio.'],
  ['humor', 'Humor / Complicidad', 'Qué tanto bromea o sigue chistes en la charla.', 'Valores altos suman más ironía, chistes y complicidad; valores bajos lo mantienen más serio.'],
  ['affection', 'Afecto / Romántico', 'Nivel de cariño o cercanía afectiva.', 'Controla qué tan cariñoso o romántico responde el bot con esta persona.'],
  ['interest', 'Interés / Curiosidad', 'Qué tanto repregunta y sigue el tema.', 'Valores altos hacen que el bot muestre más entusiasmo y haga preguntas; valores bajos dan respuestas más breves.'],
  ['energy', 'Energía / Batería social', 'Nivel de entusiasmo y extensión al responder.', 'Valores altos dan respuestas más activas; valores bajos hacen que conteste más tranquilo o con menos ganas.'],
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
          <HelpField
            label="Cómo le hablo (notas manuales)"
            summary="Indicaciones puntuales sobre cómo tratar a esta persona."
            help="Escribí reglas o contexto sobre tu relación con este contacto (ej. si es tu jefe y hay que hablarle formal, o un apodo que usás con esa persona)."
            style={{ marginBottom: 6 }}
          >
            <textarea
              style={{ minHeight: 75 }}
              value={notes ?? ''}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej.: es mi jefe, hablale formal y sin emojis. / Es mi hermana, le digo 'gorda' y somos de joder."
            />
          </HelpField>
          <div className="row" style={{ marginTop: 6 }}>
            <button className="primary" onClick={saveNotes}>Guardar notas</button>
            {style && <button className="danger" onClick={reset}>Volver al estilo general</button>}
          </div>

          <div className="settings-section" style={{ marginTop: 10, paddingTop: 10 }}>
            <SectionHeader
              as="h4"
              title="Memoria de este contacto"
              summary="Datos importantes que el bot recuerda sobre esta persona."
              help="Se actualiza sola cada 8 mensajes con hechos duraderos (ciudad, gustos, club, compras). También podés sumar o quitar datos a mano."
              action={facts?.length > 0 && <button className="danger" onClick={clearMemory}>Borrar memoria</button>}
              style={{ marginBottom: 8 }}
            />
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
              <SectionHeader
                as="h4"
                title="Estado emocional (0–100)"
                summary="Define cómo se siente el bot con esta persona y ajusta su tono."
                help="Se actualiza automáticamente en cada mensaje y moldea el tono del bot. Podés ajustarlo a mano si querés."
                action={
                  <>
                    <button className="primary" onClick={saveEmotions}>Guardar</button>
                    <button onClick={resetEmotions}>Reiniciar</button>
                  </>
                }
                style={{ marginBottom: 8 }}
              />
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                {EMOTIONS.map(([key, label, summary, help]) => (
                  <HelpField
                    key={key}
                    label={<>{label} <strong>({emotions[key] ?? 0})</strong></>}
                    summary={summary}
                    help={help}
                    style={{ minWidth: 0 }}
                  >
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={emotions[key] ?? 0}
                      onChange={(e) => setEmotions({ ...emotions, [key]: Number(e.target.value) })}
                      style={{ padding: 0 }}
                    />
                  </HelpField>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
