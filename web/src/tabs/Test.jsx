import { useState } from 'react'
import ChatThread from '../components/ChatThread'
import { HelpField, HelpInline, SectionHeader } from '../components/Help'
import { useSimChat } from '../hooks/useSimChat'
import { usePlatform } from '../platform'

export default function Test({ s, notify }) {
  const { name: platformName } = usePlatform()
  const [contact, setContact] = useState('') // '' = estilo general
  const { items, typing, pausedBy, send, reset, simulateSilence, canSimulateSilence, realTiming, setRealTiming } = useSimChat(contact)
  const [draft, setDraft] = useState('')
  const submit = (e) => {
    e.preventDefault()
    send(draft)
    setDraft('')
  }
  return (
    <div className="card">
      <SectionHeader
        title="Chat de prueba"
        summary="Simula una conversación con tu bot sin enviar mensajes reales."
        help={`Simulá ser el contacto, sin ${platformName}. Es temporal: no se guarda ni se envía nada, y usa tu modelo, tu estilo y los temas sensibles configurados. Si mandás varios mensajes seguidos, el bot contesta todo junto y puede citar alguno.`}
        action={
          <>
            <button onClick={simulateSilence} disabled={!canSimulateSilence} title="El bot escribe por su cuenta como si el contacto no hubiera contestado">Simular silencio</button>
            <button onClick={reset} disabled={items.length === 0}>Reiniciar chat</button>
          </>
        }
      />
      <HelpField
        label="Probar como si fuera"
        summary="Elige con qué estilo de contacto querés probar al bot."
        help="Podés probar el estilo general o elegir un contacto específico para ver cómo responde usando su estilo propio, notas y memoria."
        style={{ maxWidth: 360, marginBottom: 10 }}
      >
        <select value={contact} onChange={(e) => { setContact(e.target.value); reset() }}>
          <option value="">Cualquiera (estilo general)</option>
          {s.config.contacts.map((c) => <option key={c.number} value={c.number}>{c.name || (c.username ? '@' + c.username : c.number)}{s.contactStyles?.[c.number] ? ' · estilo propio' : ''}</option>)}
        </select>
      </HelpField>
      <HelpInline
        label="Simular tiempos de “escribiendo…”"
        summary="Reproduce las pausas reales de escritura configuradas en Ajustes."
        help="Si está activado, el simulador espera los segundos configurados en Ajustes → Mensajes seguidos y ritmo de escritura antes de mostrar cada respuesta."
        control={<input type="checkbox" style={{ width: 'auto', marginTop: 3 }} checked={realTiming} onChange={(e) => setRealTiming(e.target.checked)} />}
      />
      <ChatThread items={items} typing={typing} allowed={s.allowedWords} notify={notify} />
      <form className="row chat-input" onSubmit={submit}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={pausedBy ? 'Chat pausado: reiniciá para seguir probando' : 'Escribí un mensaje…'}
          disabled={!!pausedBy}
          autoFocus
        />
        <button className="primary" disabled={!!pausedBy || !draft.trim()}>Enviar</button>
      </form>
    </div>
  )
}
