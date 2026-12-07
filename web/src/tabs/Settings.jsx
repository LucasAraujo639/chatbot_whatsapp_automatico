import { useState } from 'react'
import { api } from '../api'
import GroupSettings from '../components/GroupSettings'
import InstagramConnection from '../components/InstagramConnection'
import { HelpField, HelpInline, SectionHeader } from '../components/Help'
import { usePlatform } from '../platform'

export default function Settings({ s, save, notify, me }) {
  const { key: platform } = usePlatform()
  const isWhatsApp = platform === 'whatsapp'
  const c = s.config

  const sections = [
    ['behavior', 'Tiempos y ritmo'],
    ['followup', 'Seguimientos'],
    ['safety', 'Temas sensibles'],
    ...(isWhatsApp ? [['groups', 'Grupos']] : []),
    ['connection', 'Conexión'],
  ]
  const [section, setSection] = useState(isWhatsApp ? 'behavior' : 'connection')

  const [t, setT] = useState({ debounceMinSec: c.debounceMinSec, debounceMaxSec: c.debounceMaxSec, manualPauseMin: c.manualPauseMin, ownerNumber: c.ownerNumber, ownerName: c.ownerName ?? '', timezone: c.timezone })
  const [f, setF] = useState({ ...c.followUp, delaysText: c.followUp.delaysMin.join(', ') })
  const saveFollowUp = () => {
    const delaysMin = f.delaysText.split(',').map((x) => Number(x.trim())).filter((x) => x > 0)
    if (!delaysMin.length) return notify('Poné al menos una espera en minutos (ej: 20, 120)')
    save({ followUp: { enabled: f.enabled, maxAttempts: f.maxAttempts, delaysMin, quietHours: f.quietHours } })
  }
  const [pace, setPace] = useState({ burst: { ...c.burst }, typing: { ...c.typing } })
  const setBurst = (k, v) => setPace({ ...pace, burst: { ...pace.burst, [k]: Number(v) } })
  const setTyping = (k, v) => setPace({ ...pace, typing: { ...pace.typing, [k]: Number(v) } })
  const savePace = () => {
    const { burst, typing } = pace
    if (!(burst.min >= 1 && burst.max >= burst.min && burst.max <= 8)) return notify('Mensajes seguidos: el mínimo debe ser ≥ 1 y no mayor que el máximo (hasta 8)')
    if (!(typing.minSec >= 0 && typing.maxSec >= typing.minSec && typing.maxSec <= 120)) return notify('Tiempo escribiendo: el mínimo no puede ser mayor que el máximo (hasta 120 seg)')
    save(pace)
  }
  const topics = c.sensitiveTopics
  const setTopics = (list) => save({ sensitiveTopics: list })
  const [newTopic, setNewTopic] = useState('')

  const addKeyword = (id, kw) => kw.trim() && setTopics(topics.map((x) => (x.id === id ? { ...x, keywords: [...x.keywords, kw.trim()] } : x)))
  const delKeyword = (id, kw) => setTopics(topics.map((x) => (x.id === id ? { ...x, keywords: x.keywords.filter((k) => k !== kw) } : x)))

  return (
    <>
      <nav className="subtabs" aria-label="Secciones de ajustes">
        {sections.map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={section === key ? 'on' : ''}
            onClick={() => setSection(key)}
          >
            {label}
          </button>
        ))}
      </nav>

      {section === 'behavior' && (
        <>
          <div className="card">
            <SectionHeader
              title="Tiempos e identidad"
              summary="Configura cuánto espera el bot para responder y con qué identidad habla."
              help="Cuando el contacto manda varios mensajes seguidos, el bot espera un tiempo al azar entre el mínimo y el máximo antes de contestar todo junto."
            />
            <div className="row fields">
              <HelpField
                label="Espera mínima (seg)"
                summary="Tiempo mínimo antes de responder."
                help="Sirve para agrupar varios mensajes seguidos del contacto y no contestar al instante de forma robótica."
              >
                <input type="number" min="1" value={t.debounceMinSec} onChange={(e) => setT({ ...t, debounceMinSec: Number(e.target.value) })} />
              </HelpField>
              <HelpField
                label="Espera máxima (seg)"
                summary="Tiempo máximo antes de responder."
                help="En cada respuesta el bot sortea una espera al azar entre el mínimo y este máximo antes de contestar todo junto."
              >
                <input type="number" min="1" value={t.debounceMaxSec} onChange={(e) => setT({ ...t, debounceMaxSec: Number(e.target.value) })} />
              </HelpField>
              <HelpField
                label="Silencio si escribís vos (min)"
                summary="Minutos que se pausa el bot si intervenís vos."
                help="Si respondés manualmente en un chat, el bot deja de contestar en esa conversación durante estos minutos para no pisarte."
              >
                <input type="number" min="0" value={t.manualPauseMin} onChange={(e) => setT({ ...t, manualPauseMin: Number(e.target.value) })} />
              </HelpField>
            </div>
            <div className="row fields">
              <HelpField
                label="Tu nombre"
                summary="Nombre con el que se identifica el bot al hablar."
                help="El bot habla como esta persona. Si lo dejás vacío, usa el nombre del participante con el que entrenaste el chat."
              >
                <input value={t.ownerName} placeholder="Ej: Lucas" onChange={(e) => setT({ ...t, ownerName: e.target.value })} />
              </HelpField>
              {isWhatsApp && (
                <HelpField
                  label="Tu número (opcional)"
                  summary="Tu WhatsApp para recibir avisos del bot."
                  help="Si cargás tu número (solo dígitos con código de país), el bot te manda alertas por WhatsApp cuando se pausa un chat o requiere tu atención."
                >
                  <input value={t.ownerNumber} onChange={(e) => setT({ ...t, ownerNumber: e.target.value.replace(/\D/g, '') })} />
                </HelpField>
              )}
            </div>
            <div className="row fields">
              <HelpField
                label="Zona horaria"
                summary="Define tu hora local para saludos y horario de silencio."
                help="El bot la usa para saludar según el momento del día (buen día, buenas tardes, buenas noches) y aplicar horarios de silencio. Ej: America/Argentina/Buenos_Aires."
              >
                <input value={t.timezone} onChange={(e) => setT({ ...t, timezone: e.target.value })} />
              </HelpField>
            </div>
            <button className="primary" onClick={() => save(t)}>Guardar</button>
          </div>

          <div className="card">
            <SectionHeader
              title="Mensajes seguidos y ritmo de escritura"
              summary="Controla en cuántos mensajes divide sus respuestas y cuánto tarda escribiendo."
              help="Cada respuesta tiene entre el mínimo y el máximo de mensajes seguidos (se sortea cada vez). Antes de cada mensaje el bot aparece “escribiendo…” un tiempo al azar entre el mínimo y el máximo de segundos."
            />
            <div className="row fields">
              <HelpField
                label="Mensajes seguidos: mínimo"
                summary="Cantidad mínima de burbujas por respuesta."
                help="Debe ser al menos 1 y menor o igual que el máximo (hasta 8)."
              >
                <input type="number" min="1" max="8" value={pace.burst.min} onChange={(e) => setBurst('min', e.target.value)} />
              </HelpField>
              <HelpField
                label="Mensajes seguidos: máximo"
                summary="Cantidad máxima de burbujas por respuesta."
                help="En cada respuesta el bot elige al azar cuántos mensajes seguidos enviar entre el mínimo y este máximo (hasta 8)."
              >
                <input type="number" min="1" max="8" value={pace.burst.max} onChange={(e) => setBurst('max', e.target.value)} />
              </HelpField>
            </div>
            <div className="row fields">
              <HelpField
                label="Escribiendo antes de cada mensaje: mínimo (seg)"
                summary="Tiempo mínimo mostrando “escribiendo…”."
                help="Simula el tiempo real que tardarías escribiendo antes de enviar cada mensaje (0 a 120 seg)."
              >
                <input type="number" min="0" max="120" step="0.5" value={pace.typing.minSec} onChange={(e) => setTyping('minSec', e.target.value)} />
              </HelpField>
              <HelpField
                label="Escribiendo antes de cada mensaje: máximo (seg)"
                summary="Tiempo máximo mostrando “escribiendo…”."
                help="Se sortea una duración al azar entre el mínimo y este máximo antes de cada mensaje (hasta 120 seg)."
              >
                <input type="number" min="0" max="120" step="0.5" value={pace.typing.maxSec} onChange={(e) => setTyping('maxSec', e.target.value)} />
              </HelpField>
            </div>
            <button className="primary" onClick={savePace}>Guardar ritmo</button>
          </div>
        </>
      )}

      {section === 'followup' && (
        <div className="card">
          <SectionHeader
            title="Seguimientos"
            summary="Permite que el bot vuelva a escribir si el contacto dejó de responder."
            help={
              <>
                Si el contacto deja de contestar después de que el bot le escribió, el bot puede mandar un mensaje por su cuenta. Se cancela apenas el contacto (o vos) escriba. Respeta las pausas y el modo prueba. Los pendientes se pierden si reiniciás el servidor.
                {!isWhatsApp && <> En Instagram solo se le puede escribir a alguien hasta <b>24 h</b> después de su último mensaje: usá esperas menores a 1440 minutos.</>}
              </>
            }
            action={<label className="switch" title="Activar seguimientos"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /><span /></label>}
          />
          <div className="row fields">
            <HelpField
              label="Máximo de mensajes por silencio"
              summary="Cuántos seguimientos seguidos puede mandar como máximo."
              help="Límite de intentos automáticos si la otra persona no contesta (de 1 a 9). Se reinicia cuando el contacto responde."
            >
              <input type="number" min="1" max="9" value={f.maxAttempts} onChange={(e) => setF({ ...f, maxAttempts: Number(e.target.value) })} />
            </HelpField>
            <HelpField
              label="Esperas en minutos"
              summary="Minutos que espera el bot antes de cada seguimiento."
              help="Ingresá un valor por intento separados por coma (ej: 20, 120, 360). En Instagram usá valores menores a 1440 minutos."
            >
              <input value={f.delaysText} onChange={(e) => setF({ ...f, delaysText: e.target.value })} placeholder="20, 120, 360" />
            </HelpField>
          </div>
          <HelpInline
            label="Horario de silencio"
            summary="Franja horaria en la que el bot no envía mensajes espontáneos."
            help="Si está activado, el bot evita mandar seguimientos entre la hora de inicio y la hora de fin configuradas (según tu zona horaria)."
            control={<label className="switch" title="Horario de silencio"><input type="checkbox" checked={f.quietHours.enabled} onChange={(e) => setF({ ...f, quietHours: { ...f.quietHours, enabled: e.target.checked } })} /><span /></label>}
          />
          <div className="row">
            <span className="hint" style={{ margin: 0 }}>Desde</span>
            <input type="time" style={{ width: 120 }} value={f.quietHours.from} onChange={(e) => setF({ ...f, quietHours: { ...f.quietHours, from: e.target.value } })} />
            <span className="hint" style={{ margin: 0 }}>hasta</span>
            <input type="time" style={{ width: 120 }} value={f.quietHours.to} onChange={(e) => setF({ ...f, quietHours: { ...f.quietHours, to: e.target.value } })} />
          </div>
          <button className="primary" onClick={saveFollowUp}>Guardar seguimientos</button>
        </div>
      )}

      {section === 'safety' && (
        <div className="card">
          <SectionHeader
            title="Temas que pausan al bot"
            summary="Palabras clave que frenan al bot automáticamente para que respondas vos."
            help="Si el contacto menciona alguna de estas palabras, el bot deja de responderle y te avisa. Después lo reactivás desde el Panel."
          />
          {topics.map((x) => (
            <div className="big" key={x.id} style={{ display: 'block' }}>
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
                <h2>{x.label}</h2>
                <div className="row" style={{ margin: 0 }}>
                  <label className="switch"><input type="checkbox" checked={x.enabled} onChange={(e) => setTopics(topics.map((y) => (y.id === x.id ? { ...y, enabled: e.target.checked } : y)))} /><span /></label>
                  <button className="danger" onClick={() => setTopics(topics.filter((y) => y.id !== x.id))}>Borrar</button>
                </div>
              </div>
              <div className="chips">{x.keywords.map((k) => <span className="chip" key={k}>{k}<button onClick={() => delKeyword(x.id, k)}>×</button></span>)}</div>
              <input placeholder="Agregar palabra y Enter" onKeyDown={(e) => { if (e.key === 'Enter') { addKeyword(x.id, e.target.value); e.target.value = '' } }} />
            </div>
          ))}
          <div className="row fields" style={{ marginTop: 12 }}>
            <HelpField
              label="Nuevo tema"
              summary="Crea una nueva categoría de palabras sensibles."
              help="Agrupá palabras clave por tema (ej. Familia, Dinero, Urgencias) para poder activar o desactivar cada grupo por separado."
            >
              <input value={newTopic} onChange={(e) => setNewTopic(e.target.value)} placeholder="Ej: Familia" />
            </HelpField>
            <button style={{ alignSelf: 'flex-end' }} onClick={() => { if (newTopic.trim()) { setTopics([...topics, { id: String(Date.now()), label: newTopic.trim(), enabled: true, keywords: [] }]); setNewTopic('') } }}>Crear tema</button>
          </div>
        </div>
      )}

      {section === 'groups' && isWhatsApp && <GroupSettings s={s} save={save} notify={notify} />}

      {section === 'connection' && (
        isWhatsApp ? (
          <div className="card">
            <SectionHeader
              title="Sesión de WhatsApp"
              summary="Administra la conexión de tu cuenta de WhatsApp."
              help="Si se desconectó, probá primero “Reconectar”: usa la sesión guardada y no pide QR. Cerrá la sesión solo para vincular otro número."
            />
            <div className="row">
              <button onClick={() => api('/reconnect', 'POST').then(() => notify('Reconectando…'))}>Reconectar</button>
              <button className="danger" onClick={() => confirm('¿Cerrar la sesión de WhatsApp?') && api('/logout', 'POST').then(() => notify('Sesión cerrada'))}>Cerrar sesión</button>
            </div>
          </div>
        ) : (
          <InstagramConnection s={s} save={save} notify={notify} me={me} />
        )
      )}
    </>
  )
}
