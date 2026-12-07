import { useState } from 'react'
import { api } from '../api'
import { HelpField, SectionHeader } from '../components/Help'

const RECOMMENDED_MODEL = 'deepseek-v4.1-flash'

const PRESETS = [
  ['OpenCode Zen', 'https://opencode.ai/inference/openai/v1'],
  ['OpenRouter', 'https://openrouter.ai/api/v1'],
  ['Groq', 'https://api.groq.com/openai/v1'],
  ['Ollama (local)', 'http://localhost:11434/v1'],
]

export default function Model({ s, save, notify }) {
  const [p, setP] = useState(s.config.provider)
  const [guard, setGuard] = useState(s.config.guard)
  const [models, setModels] = useState([])
  const [result, setResult] = useState('')
  const set = (k, v) => setP({ ...p, [k]: v })
  const num = (k) => (e) => set(k, Number(e.target.value))

  const load = async () => {
    try { const r = await api('/llm/models', 'POST', p); setModels(r.models); notify(`${r.models.length} modelos`) } catch (e) { notify('Error: ' + e.message) }
  }
  const test = async () => {
    setResult('Probando…')
    try { setResult('✅ ' + (await api('/llm/test', 'POST', p)).reply) } catch (e) { setResult('❌ ' + e.message) }
  }

  return (
    <div className="card">
      <SectionHeader
        title="Modelo de IA"
        summary="Configura el proveedor y el modelo de inteligencia artificial que genera las respuestas."
        help={<>Sirve cualquier API compatible con OpenAI (OpenCode Zen, OpenRouter, Groq u Ollama). Recomendado: <code>{RECOMMENDED_MODEL}</code>. Esta configuración es compartida entre WhatsApp e Instagram.</>}
      />
      <div className="row">
        {PRESETS.map(([n, u]) => <button key={n} onClick={() => set('baseUrl', u)}>{n}</button>)}
      </div>
      <div className="row fields">
        <HelpField
          label="URL base"
          summary="Dirección de la API del proveedor de IA."
          help="Podés elegir uno de los accesos rápidos de arriba (OpenCode Zen, OpenRouter, Groq u Ollama) o pegar cualquier endpoint compatible con OpenAI."
        >
          <input value={p.baseUrl} onChange={(e) => set('baseUrl', e.target.value)} />
        </HelpField>
      </div>
      <div className="row fields">
        <HelpField
          label="API key"
          summary="Clave privada de tu cuenta en el proveedor de IA."
          help="Necesaria para autenticar las llamadas al modelo. Se guarda en el servidor y se usa para generar todas las respuestas."
        >
          <input type="password" value={p.apiKey} placeholder="pegá tu key" onChange={(e) => set('apiKey', e.target.value)} />
        </HelpField>
      </div>
      <div className="row fields">
        <HelpField
          label="Modelo"
          summary="Nombre del modelo de IA que redacta las respuestas."
          help={<>Tocá “Listar modelos” para ver los disponibles en tu proveedor. Recomendado: <code>{RECOMMENDED_MODEL}</code>.</>}
        >
          <input list="models" value={p.model} onChange={(e) => set('model', e.target.value)} />
          <datalist id="models">{models.map((m) => <option key={m} value={m} />)}</datalist>
        </HelpField>
        <button style={{ alignSelf: 'flex-end' }} onClick={load}>Listar modelos</button>
      </div>
      {models.length > 0 && (
        <div className="chips">
          {models.map((m) => (
            <button key={m} className={m === p.model ? 'primary' : ''} onClick={() => set('model', m)}>
              {m}{m === RECOMMENDED_MODEL ? ' · Recomendado' : ''}
            </button>
          ))}
        </div>
      )}
      <div className="row fields">
        <HelpField
          label="Largo máximo de respuesta (tokens)"
          summary="Limita qué tan largas pueden ser las respuestas del bot."
          help={<>Por defecto: <b>200</b> tokens. Con pocos tokens la respuesta se corta, y algunos modelos gastan tokens “pensando”.</>}
        >
          <input type="number" value={p.maxTokens} onChange={num('maxTokens')} />
        </HelpField>
        <HelpField
          label="Creatividad (0–1.5)"
          summary="Controla qué tan variadas o predecibles son las respuestas."
          help={<>Por defecto: <b>1</b>. Valores bajos hacen respuestas más estables; valores altos las vuelven más espontáneas y variadas.</>}
        >
          <input type="number" step="0.1" value={p.temperature} onChange={num('temperature')} />
        </HelpField>
      </div>
      <div className="big">
        <div style={{ flex: 1, minWidth: 0 }}>
          <SectionHeader
            title="Control de vocabulario"
            summary="Evita que el bot use palabras que vos nunca escribirías."
            help={`Si la respuesta usa palabras que nunca escribís (ej. “Holuu”), la rehace hasta ${guard.maxRetries} veces; si no lo logra, no envía nada y te avisa en el Panel. Necesita haber entrenado el estilo.`}
            compact
          />
        </div>
        <label className="switch"><input type="checkbox" checked={guard.enabled} onChange={(e) => setGuard({ ...guard, enabled: e.target.checked })} /><span /></label>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="primary" onClick={() => save({ provider: p, guard })}>Guardar</button>
        <button onClick={test}>Probar conexión</button>
      </div>
      {result && <p className="hint">{result}</p>}
    </div>
  )
}
