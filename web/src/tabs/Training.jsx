import { useEffect, useState } from 'react'
import { usePlatform } from '../platform'
import ReplyStylePicker from '../components/ReplyStylePicker'
import { HelpField, SectionHeader } from '../components/Help'

const PERSONA_INPUTS = [
  ['location', 'Ciudad / barrio', 'Ej. Buenos Aires, Palermo', 'Dónde vivís para responder cuando te preguntan tu ubicación.', 'El bot usa este dato si alguien pregunta de dónde sos o por qué zona andás. Ej: Buenos Aires, Palermo.'],
  ['age', 'Edad', 'Ej. 24 años', 'Tu edad real para que el bot no la invente ni se contradiga.', 'Se usa cuando en la charla surge cuántos años tenés. Ej: 24 años.'],
  ['occupation', 'Trabajo / estudio', 'Ej. Trabajo remoto / estudio diseño en la UBA', 'A qué te dedicás o qué estudiás.', 'Sirve para contestar preguntas sobre tu trabajo, carrera o actividad diaria. Ej: Trabajo remoto / estudio diseño en la UBA.'],
  ['family', 'Familia', 'Ej. Vivo con mis viejos y tengo un hermano menor', 'Datos básicos de tu familia o con quién vivís.', 'Ayuda al bot a hablar con coherencia si mencionan a tu familia o convivencia.'],
  ['health', 'Salud', 'Ej. Todo bien / alérgico al polen / voy al kinesio', 'Temas de salud, alergias o tratamientos relevantes.', 'Permite que el bot tenga en cuenta cosas que ya contás seguido sin inventar síntomas ni situaciones.'],
  ['moves', 'Mudanzas', 'Ej. Me mudé hace 6 meses a Palermo', 'Cambios de casa recientes o próximos.', 'Sirve para que el bot esté al tanto si te mudaste hace poco o pensás mudarte.'],
  ['dates', 'Fechas importantes', 'Ej. Cumplo el 15 de agosto / rindo final el 20', 'Cumpleaños, exámenes u otras fechas clave.', 'El bot recuerda estas fechas para mencionarlas o responder correctamente cuando surgen en la charla.'],
  ['plans', 'Planes', 'Ej. En verano viajo a la costa con amigos', 'Viajes, salidas o planes próximos.', 'Sirve para responder cuando te preguntan qué vas a hacer el finde o en vacaciones.'],
  ['likes', 'Gustos y hobbies', 'Ej. Fútbol, hincha de Boca, mate, series', 'Cosas que te gustan, deportes o pasatiempos.', 'Ayuda a que el bot mantenga tus preferencias reales cuando charlan de intereses.'],
  ['dislikes', 'Qué no me gusta', 'Ej. No me gusta salir a boliches ni el calor', 'Cosas que evitás o no te gustan.', 'Evita que el bot acepte planes o opine a favor de cosas que no te gustan.'],
  ['routine', 'Rutina diaria', 'Ej. Me levanto tarde, entreno a la tarde, ceno temprano', 'Tus horarios habituales del día a día.', 'Sirve para que el bot responda acorde a tu ritmo (a qué hora te levantás, entrenás o cenás).'],
  ['personality', 'Personalidad', 'Ej. Relajada, irónica, directa, cariñosa', 'Rasgos de cómo sos al hablar con la gente.', 'Guía la actitud general del bot al responder en tus conversaciones.'],
  ['boundaries', 'Límites', 'Ej. Nunca paso dirección ni coordino encuentros', 'Cosas que el bot nunca debe decir ni prometer.', 'Reglas estrictas para proteger tu privacidad o evitar compromisos que no querés asumir.'],
]
const EMPTY_FIELDS = Object.fromEntries([...PERSONA_INPUTS.map(([k]) => [k, '']), ['extra', '']])

export default function Training({ s, save, notify }) {
  const { api, key: platform } = usePlatform()
  const [text, setText] = useState('')
  const [people, setPeople] = useState([])
  const [me, setMe] = useState('')
  const [about, setAbout] = useState('')
  const [fields, setFields] = useState(EMPTY_FIELDS)
  const [rawMode, setRawMode] = useState(false)
  const [lastN, setLastN] = useState(10000)
  const [contact, setContact] = useState('') // '' = estilo general

  useEffect(() => {
    api('/about').then((r) => {
      setAbout(r.text || '')
      if (r.fields) setFields({ ...EMPTY_FIELDS, ...r.fields })
    })
  }, [])

  const saveAbout = async () => {
    try {
      const r = await api('/about', 'PUT', rawMode ? { text: about } : { fields })
      setAbout(r.text || '')
      if (r.fields) setFields({ ...EMPTY_FIELDS, ...r.fields })
      notify('Ficha guardada')
    } catch (e) { notify('Error: ' + e.message) }
  }

  const onFile = async (e) => {
    const f = e.target.files[0]
    if (!f) return
    const t = await f.text()
    setText(t)
    const p = await api('/style/participants', 'POST', { text: t })
    setPeople(p); setMe(p[0]?.name || '')
    if (!p.length) notify('No pude leer mensajes en ese archivo')
  }
  const train = async () => {
    try {
      await api('/style/import', 'POST', { text, me, lastN, contact: contact || undefined })
      notify(contact ? 'Estilo entrenado para ' + nameOf(contact) : 'Estilo general entrenado')
      setText(''); setPeople([])
    } catch (e) { notify(e.message) }
  }

  const contacts = s.config.contacts
  const groups = s.config.groups?.list ?? []
  const nameOf = (n) => contacts.find((c) => c.number === n)?.name || groups.find((g) => g.id === n)?.name || n
  const p = s.profile
  const isInstagram = platform === 'instagram'

  const importHelp = isInstagram ? (
    <>
      <p>En Instagram: Configuración → Centro de cuentas → Tu información y permisos → Descargar tu información → elegí <b>Mensajes</b> en formato <b>JSON</b>. En el .zip, cada chat está en <code>your_instagram_activity/messages/inbox/&lt;chat&gt;/message_1.json</code>: subí ese archivo y elegí cuál de los participantes sos vos. Este estilo es solo para Instagram (no cambia el de WhatsApp).</p>
      <p>Podés entrenar un estilo <b>general</b> (para todos) o uno <b>propio para un contacto</b>: subí el chat con esa persona y elegila abajo. Así el bot le habla a cada uno como le hablás vos. Los contactos sin estilo propio usan el general.</p>
    </>
  ) : (
    <>
      <p>En WhatsApp: abrí un chat → ⋮ → Más → Exportar chat → Sin multimedia, y subí el .txt. Elegí cuál de los participantes sos vos.</p>
      <p>Podés entrenar un estilo <b>general</b> (para todos) o uno <b>propio para un contacto</b>: subí el chat con esa persona y elegila abajo. Así el bot le habla a cada uno como le hablás vos. Los contactos sin estilo propio usan el general.</p>
    </>
  )

  return (
    <>
      <ReplyStylePicker
        value={s.config.replyStyle}
        onChange={(replyStyle) => save({ replyStyle }, 'Estilo de escritura guardado')}
      />
      <div className="card">
        <SectionHeader
          title={isInstagram ? 'Importar chats exportados de Instagram' : 'Importar chat exportado de WhatsApp'}
          summary={isInstagram
            ? 'Sirve para simular ser vos en Instagram en base a tus chats viejos.'
            : 'Sirve para simular ser vos en WhatsApp en base a tus chats viejos.'}
          help={importHelp}
        />
        <HelpField
          label={isInstagram ? 'Archivo del chat (.json o .txt)' : 'Archivo del chat (.txt)'}
          summary="Subí el archivo exportado de un chat viejo para entrenar tu forma de escribir."
          help={isInstagram
            ? 'Seleccioná el archivo message_1.json (o un .txt) descargado de Instagram. Al cargarlo vas a poder elegir cuál de los participantes sos vos.'
            : 'Seleccioná el archivo .txt exportado sin multimedia desde WhatsApp. Al cargarlo vas a poder elegir cuál de los participantes sos vos.'}
        >
          <input type="file" accept={isInstagram ? '.json,application/json,.txt' : '.txt,text/plain'} onChange={onFile} />
        </HelpField>
        {people.length > 0 && (
          <div className="row fields" style={{ marginTop: 12 }}>
            <HelpField
              label="¿Quién sos vos?"
              summary="Indica qué participante del chat corresponde a tus mensajes."
              help="El bot analiza solo los mensajes de la persona que elijas acá para aprender tu vocabulario, largo de mensajes, uso de minúsculas y emojis."
            >
              <select value={me} onChange={(e) => setMe(e.target.value)}>{people.map((x) => <option key={x.name} value={x.name}>{x.name} ({x.count} mensajes)</option>)}</select>
            </HelpField>
            <HelpField
              label="Entrenar para"
              summary="Elegí si este estilo es para todos o solo para un contacto."
              help="Si elegís “Todos”, se guarda como estilo general. Si elegís un contacto o grupo, el bot usa ese estilo solo con esa persona; si ya tenía uno, lo reemplaza."
            >
              <select value={contact} onChange={(e) => setContact(e.target.value)}>
                <option value="">Todos (estilo general)</option>
                {contacts.map((c) => <option key={c.number} value={c.number}>{c.name || (c.username ? '@' + c.username : c.number)}{s.contactStyles?.[c.number] ? ' (reemplaza su estilo propio)' : ''}</option>)}
                {groups.length > 0 && <optgroup label="Grupos">{groups.map((g) => <option key={g.id} value={g.id}>{g.name || g.id}{s.contactStyles?.[g.id] ? ' (reemplaza su estilo propio)' : ''}</option>)}</optgroup>}
              </select>
            </HelpField>
            <HelpField
              label="Usar solo los últimos N mensajes"
              summary="Limita cuántos mensajes recientes del archivo se analizan."
              help="Útil si el chat tiene varios años: al tomar solo los últimos mensajes, el bot aprende cómo escribís hoy y no cómo escribías hace tiempo."
              style={{ maxWidth: 240 }}
            >
              <input type="number" min="100" step="500" value={lastN} onChange={(e) => setLastN(Number(e.target.value))} />
            </HelpField>
            <button className="primary" style={{ alignSelf: 'flex-end' }} onClick={train}>Entrenar</button>
          </div>
        )}
        {p?.stats && <p className="hint" style={{ marginTop: 12 }}>Estilo general: entrenado como <b>{p.me}</b>: {p.stats.count} mensajes, largo medio {p.stats.avgLen} caracteres, {p.stats.lowercasePct}% en minúscula, emojis: {p.stats.topEmoji || 'ninguno'}.{p.pairs ? ` Aprendió ${p.pairs} conversaciones y ${p.vocabulary} palabras tuyas.` : ' Volvé a importar el chat para que aprenda tu vocabulario y tus saludos reales.'}</p>}
      </div>
      <div className="card">
        <SectionHeader
          title="Palabras permitidas"
          summary="Lista de palabras extra que autorizaste para que el bot pueda usar."
          help="Palabras que aprobaste a mano desde los avisos (“+ Permitir”). El bot puede usarlas aunque no estén en tu chat. Se conservan si volvés a importar el chat."
        />
        {s.allowedWords.length === 0 && <p className="hint">Todavía no agregaste ninguna.</p>}
        <div className="chips">
          {s.allowedWords.map((w) => (
            <span className="chip" key={w}>{w}<button title="Quitar" onClick={() => api(`/vocabulary/allowed/${encodeURIComponent(w)}`, 'DELETE').then(() => notify('Quitada'))}>×</button></span>
          ))}
        </div>
      </div>
      <div className="card">
        <SectionHeader
          title="Datos sobre vos (ficha de personalidad)"
          summary="Información real sobre tu vida para que el bot responda con precisión sin inventar."
          help="El bot solo afirma datos importantes de tu vida que estén acá (trabajo, estudio, familia, salud, mudanzas, fechas, planes…). Si no está acá, no inventa. Podés completarla campo por campo o cambiar a texto libre."
          action={<button type="button" onClick={() => setRawMode((v) => !v)}>{rawMode ? 'Ver ficha guiada' : 'Editar texto libre'}</button>}
        />
        {rawMode ? (
          <HelpField
            label="Ficha en texto libre"
            summary="Escribí libremente los datos reales sobre vos que el bot debe conocer."
            help="Todo lo que escribas acá se usa como referencia real sobre tu vida. Sirve si preferís redactar tu perfil en un solo bloque en lugar de separar por campos."
          >
            <textarea style={{ minHeight: 160 }} value={about} onChange={(e) => setAbout(e.target.value)} />
          </HelpField>
        ) : (
          <>
            <div className="row fields">
              {PERSONA_INPUTS.slice(0, 3).map(([k, label, ph, summary, help]) => (
                <HelpField key={k} label={label} summary={summary} help={help}>
                  <input value={fields[k]} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} placeholder={ph} />
                </HelpField>
              ))}
            </div>
            {PERSONA_INPUTS.slice(3).map(([k, label, ph, summary, help]) => (
              <div className="row fields" key={k}>
                <HelpField label={label} summary={summary} help={help}>
                  <input value={fields[k]} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} placeholder={ph} />
                </HelpField>
              </div>
            ))}
            <HelpField
              label="Otros datos libres"
              summary="Cualquier otro detalle que quieras que el bot recuerde sobre vos."
              help="Podés sumar anécdotas, mascotas, apodos o información importante que no encaje en los campos anteriores."
            >
              <textarea style={{ minHeight: 90 }} value={fields.extra} onChange={(e) => setFields({ ...fields, extra: e.target.value })} placeholder="Anécdotas, mascotas, detalles extra que quieras que recuerde…" />
            </HelpField>
          </>
        )}
        <div className="row" style={{ marginTop: 10 }}><button className="primary" onClick={saveAbout}>Guardar ficha</button></div>
      </div>
    </>
  )
}
