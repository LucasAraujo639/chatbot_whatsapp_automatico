import { useState } from 'react'
import { usePlatform } from '../platform'

// Conexión con la API oficial de Instagram (app de Meta): token, app secret, verify token y la URL del webhook.
// El token y el app secret llegan enmascarados; si no los cambiás, el servidor conserva los reales.
export default function InstagramConnection({ s, save, notify, me }) {
  const { api } = usePlatform()
  const c = s.config
  const admin = me?.role === 'admin'
  const [f, setF] = useState({ accessToken: c.accessToken, appSecret: c.appSecret, verifyToken: c.verifyToken, apiVersion: c.apiVersion })
  // Abierto desde la propia compu (localhost), la dirección del navegador no le sirve a Meta: va la del túnel.
  const local = /^(localhost|127\.|\[::1\])/.test(window.location.hostname)
  const webhookUrl = local ? 'https://<tu-url-de-ngrok>/webhooks/instagram' : `${window.location.origin}/webhooks/instagram`
  const copy = () => navigator.clipboard?.writeText(webhookUrl).then(() => notify('URL copiada'), () => {})
  const status = s.connection === 'open' ? `Conectado como @${s.username}` : s.connection === 'connecting' ? 'Conectando…' : `Desconectado${s.error ? `: ${s.error}` : ''}`

  return (
    <div className="card">
      <h2>Conexión con Instagram</h2>
      <p className="hint">
        Usa la API oficial de Meta. Necesitás una cuenta <b>Profesional</b> (empresa o creador) y una app en developers.facebook.com con el producto
        <b> Instagram → API con inicio de sesión de Instagram</b> y los permisos <code>instagram_business_basic</code> e <code>instagram_business_manage_messages</code>.
        Generá ahí el token de acceso de tu cuenta y pegalo abajo (se renueva solo cada semana).
      </p>
      <p className="hint"><b>Estado:</b> {status}</p>
      <div className="row">
        <label className="f">Token de acceso (IGAA… del login de Instagram, o EAA… del login unificado)<input value={f.accessToken} disabled={!admin} onChange={(e) => setF({ ...f, accessToken: e.target.value.trim() })} placeholder="IGAA…" /></label>
        <label className="f">App secret (para verificar los webhooks)<input value={f.appSecret} disabled={!admin} onChange={(e) => setF({ ...f, appSecret: e.target.value.trim() })} /></label>
      </div>
      <div className="row">
        <label className="f">Verify token: una contraseña que elegís vos (cualquier texto) y pegás igual en Meta<input value={f.verifyToken} disabled={!admin} placeholder="Ej: contestador-lucas-2026" onChange={(e) => setF({ ...f, verifyToken: e.target.value.trim() })} /></label>
        <label className="f" style={{ maxWidth: 160 }}>Versión de la API<input value={f.apiVersion} disabled={!admin} onChange={(e) => setF({ ...f, apiVersion: e.target.value.trim() })} /></label>
      </div>
      <p className="hint">
        URL del webhook (en Meta: Webhooks → Instagram → suscribir el campo <code>messages</code>): <code>{webhookUrl}</code> {!local && <button onClick={copy}>Copiar</button>}<br />
        Tiene que ser pública y con HTTPS. Probando en tu compu, exponé el puerto del servidor con <code>ngrok http 3001</code> (o cloudflared) y usá esa URL + <code>/webhooks/instagram</code>.
        Mientras la app de Meta esté en modo desarrollo, solo te llegan mensajes de cuentas con un rol en la app.
      </p>
      {admin ? (
        <div className="row">
          <button className="primary" onClick={() => save(f, 'Conexión guardada')}>Guardar</button>
          <button onClick={() => api('/reconnect', 'POST').then(() => notify('Revalidando el token…'), (e) => notify('Error: ' + e.message))}>Reconectar</button>
        </div>
      ) : <p className="hint">Solo un admin puede cambiar la conexión.</p>}
    </div>
  )
}
