import { SectionHeader } from './Help'

// Selector visual de estilo de escritura: 3 capturas de ejemplo de chat (informal, equilibrado, formal).
// Al tocar cualquier ejemplo se guarda ese estilo para la plataforma activa.

const STYLES = [
  {
    id: 'informal',
    title: 'Chat informal',
    desc: 'Corto, relajado y espontáneo, como un chat diario.',
    messages: [
      { from: 'them', text: 'che todo bien? qué andás haciendo?', time: '18:41' },
      { from: 'me', text: 'todo bien vos?', time: '18:42' },
      { from: 'me', text: 'recién llego a casa re cansado', time: '18:42' },
      { from: 'them', text: 'uh qué garrón, ya cenaste?', time: '18:43' },
      { from: 'me', text: 'todavía no, ahora veo qué hago jaja', time: '18:43' },
    ],
  },
  {
    id: 'balanced',
    title: 'Equilibrado',
    desc: 'Mezcla entre formal e informal: cercano, claro y prolijo.',
    messages: [
      { from: 'them', text: 'Hola! Todo bien? Qué andás haciendo?', time: '18:41' },
      { from: 'me', text: 'Hola, todo bien por acá! Vos cómo andás?', time: '18:42' },
      { from: 'me', text: 'Recién llego a casa, bastante cansado.', time: '18:42' },
      { from: 'them', text: 'Uhh, ya cenaste?', time: '18:43' },
      { from: 'me', text: 'Todavía no, en un rato preparo algo.', time: '18:43' },
    ],
  },
  {
    id: 'formal',
    title: 'Formal',
    desc: 'Educado, claro y bien redactado, cuidando ortografía y puntuación.',
    messages: [
      { from: 'them', text: 'Hola, ¿cómo estás? ¿Tenés un minuto?', time: '18:41' },
      { from: 'me', text: 'Hola, todo muy bien, gracias. ¿Cómo estás vos?', time: '18:42' },
      { from: 'me', text: 'Sí, decime en qué te puedo ayudar.', time: '18:42' },
      { from: 'them', text: 'Quería consultarte por lo de mañana.', time: '18:43' },
      { from: 'me', text: 'Perfecto, comentame y lo vemos sin problema.', time: '18:43' },
    ],
  },
]

export default function ReplyStylePicker({ value = 'informal', onChange }) {
  const active = STYLES.some((x) => x.id === value) ? value : 'informal'
  return (
    <div className="card">
      <SectionHeader
        title="Cambiar estilo de escritura"
        summary="Define el tono general con el que escribe el bot (informal, equilibrado o formal)."
        help="Tocá el ejemplo de chat que más se parezca a cómo querés que escriba el bot. Este ajuste aplica a la plataforma activa y se combina con tu estilo entrenado."
      />
      <div className="style-grid" role="radiogroup" aria-label="Estilo de escritura">
        {STYLES.map((st) => {
          const selected = active === st.id
          return (
            <button
              key={st.id}
              type="button"
              role="radio"
              aria-checked={selected}
              className={'style-card' + (selected ? ' on' : '')}
              onClick={() => onChange(st.id)}
            >
              <div className="style-card-head">
                <strong>{st.title}</strong>
                {selected && <span className="style-badge">Elegido ✓</span>}
              </div>
              <div className="chat-shot" aria-hidden="true">
                <div className="chat-shot-bar">
                  <span className="chat-shot-dot" />
                  <span>Ejemplo · {st.title}</span>
                </div>
                <div className="chat-shot-body">
                  {st.messages.map((m, i) => (
                    <div key={i} className={'shot-msg ' + m.from}>
                      <span>{m.text}</span>
                      <small>{m.time}{m.from === 'me' ? ' ✓✓' : ''}</small>
                    </div>
                  ))}
                </div>
              </div>
              <p className="style-card-desc">{st.desc}</p>
            </button>
          )
        })}
      </div>
    </div>
  )
}
