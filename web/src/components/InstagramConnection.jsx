import { useState } from 'react'
import { usePlatform } from '../platform'
import { HelpField, SectionHeader } from './Help'

// Conexión con la API oficial de Instagram (app de Meta): token, app secret, verify token y la URL del webhook.
// El token y el app secret llegan enmascarados; si no los cambiás, el servidor conserva los reales.
// Cada cuenta tiene su propia URL de webhook (/webhooks/instagram/<id de la cuenta>).
export default function InstagramConnection({ s, save, notify }) {
  const { api } = usePlatform()
  const c = s.config
  const [f, setF] = useState({ accessToken: c.accessToken, appSecret: c.appSecret, verifyToken: c.verifyToken, apiVersion: c.apiVersion })
  // Abierto desde la propia compu (localhost), la dirección del navegador no le sirve a Meta: va la del túnel.
  const local = /^(localhost|127\.|\[::1\])/.test(window.location.hostname)
  const webhookPath = s.webhookPath || '/webhooks/instagram/<id de tu cuenta>'
  const webhookUrl = local ? `https://<tu-url-de-ngrok>${webhookPath}` : `${window.location.origin}${webhookPath}`
  const copy = () => navigator.clipboard?.writeText(webhookUrl).then(() => notify('URL copiada'), () => {})
  const status = s.connection === 'open' ? `Conectado como @${s.username}` : s.connection === 'connecting' ? 'Conectando…' : `Desconectado${s.error ? `: ${s.error}` : ''}`

  return (
    <div className="card">
      <SectionHeader
        title="Conexión con Instagram"
        summary="Conecta tu cuenta profesional de Instagram mediante la API oficial de Meta."
        help={
          <>
            Usa la API oficial de Meta. Necesitás una cuenta <b>Profesional</b> (empresa o creador) y una app en developers.facebook.com con el producto
            <b> Instagram → API con inicio de sesión de Instagram</b> y los permisos <code>instagram_business_basic</code> e <code>instagram_business_manage_messages</code>.
            Generá ahí el token de acceso de tu cuenta y pegalo abajo (se renueva solo cada semana).
          </>
        }
      />
      <p className="hint"><b>Estado:</b> {status}</p>
      <div className="row fields">
        <HelpField
          label="Token de acceso"
          summary="Clave de acceso de tu cuenta profesional de Instagram."
          help="Pegá el token generado en Meta (IGAA… del login de Instagram, o EAA… del login unificado). Se renueva automáticamente cada semana."
        >
          <input value={f.accessToken} onChange={(e) => setF({ ...f, accessToken: e.target.value.trim() })} placeholder="IGAA…" />
        </HelpField>
        <HelpField
          label="App secret"
          summary="Clave secreta de tu app de Meta para validar webhooks."
          help="Se usa para verificar criptográficamente que los mensajes entrantes realmente provienen de Meta."
        >
          <input value={f.appSecret} onChange={(e) => setF({ ...f, appSecret: e.target.value.trim() })} />
        </HelpField>
      </div>
      <div className="row fields">
        <HelpField
          label="Verify token"
          summary="Contraseña que elegís vos para verificar el webhook en Meta."
          help="Poné cualquier texto que inventes (ej: contestador-lucas-2026) y pegá exactamente el mismo valor cuando configures el webhook en Meta."
        >
          <input value={f.verifyToken} placeholder="Ej: contestador-lucas-2026" onChange={(e) => setF({ ...f, verifyToken: e.target.value.trim() })} />
        </HelpField>
        <HelpField
          label="Versión de la API"
          summary="Versión de la API de Meta que usa el bot."
          help="Dejá el valor por defecto salvo que Meta te pida actualizar la versión de la Graph API."
          style={{ maxWidth: 200 }}
        >
          <input value={f.apiVersion} onChange={(e) => setF({ ...f, apiVersion: e.target.value.trim() })} />
        </HelpField>
      </div>
      <SectionHeader
        as="h4"
        title="URL del webhook"
        summary={<>Dirección donde Meta envía tus DMs: <code>{webhookUrl}</code> {!local && <button type="button" onClick={copy}>Copiar</button>}</>}
        help={
          <>
            <p>En Meta: Webhooks → Instagram → suscribir el campo <code>messages</code> con la URL <code>{webhookUrl}</code>.</p>
            <p>Tiene que ser pública y con HTTPS. Probando en tu compu, exponé el puerto del servidor con <code>ngrok http 3001</code> (o cloudflared) y usá esa URL + <code>{webhookPath}</code>. Mientras la app de Meta esté en modo desarrollo, solo te llegan mensajes de cuentas con un rol en la app.</p>
          </>
        }
        style={{ marginTop: 8 }}
      />
      <div className="row">
        <button className="primary" onClick={() => save(f, 'Conexión guardada')}>Guardar</button>
        <button onClick={() => api('/reconnect', 'POST').then(() => notify('Revalidando el token…'), (e) => notify('Error: ' + e.message))}>Reconectar</button>
      </div>
    </div>
  )
}
