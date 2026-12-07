import { QRCodeSVG } from 'qrcode.react'
import { usePlatform } from '../platform'
import AllowWords from '../components/AllowWords'
import { SectionHeader } from '../components/Help'

const KIND = { in: 'recibido', out: 'enviado', dry: 'simulado', alert: 'alerta', info: 'info', error: 'error' }

export default function Panel({ s, save, notify, applyConfig }) {
  const { api, key: platform } = usePlatform()
  const c = s.config
  const dry = c.dryRun
  return (
    <>
      {platform === 'instagram' && s.connection !== 'open' && (
        <div className="card">
          <SectionHeader
            title="Conectar Instagram"
            summary="Vincula tu cuenta profesional de Instagram para recibir y responder mensajes."
            help={`${s.error ? `No se pudo conectar: ${s.error}. ` : ''}Cargá el token de acceso, el app secret y el verify token en Ajustes → Conexión con Instagram, y suscribí el webhook en tu app de Meta.`}
            compact
          />
        </div>
      )}
      {platform === 'whatsapp' && s.connection !== 'open' && (
        <div className="card">
          <SectionHeader
            title="Conectar WhatsApp"
            summary="Vincula tu cuenta de WhatsApp escaneando el código QR."
            help="En el celular: WhatsApp → Dispositivos vinculados → Vincular un dispositivo, y escaneá este código."
          />
          {s.connection === 'qr' && s.qr ? (
            <div className="qr"><QRCodeSVG value={s.qr} size={240} /></div>
          ) : <p className="hint">Esperando que el servidor genere el QR…</p>}
        </div>
      )}

      <div className="card">
        <div className={'big ' + (dry ? 'safe' : 'live')}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <SectionHeader
              title={dry ? 'Modo prueba' : 'Modo real: el bot ENVÍA mensajes'}
              summary={dry ? 'Sirve para probar el bot sin enviar mensajes reales.' : 'El bot envía respuestas reales a tus contactos activados.'}
              help={dry ? 'En modo prueba las respuestas se muestran abajo en Actividad pero no se mandan a ningún contacto.' : 'En modo real todas las respuestas generadas se envían de verdad a los contactos activados.'}
              compact
            />
          </div>
          <button className={dry ? 'primary' : 'danger'} onClick={() => save({ dryRun: !dry }, dry ? 'Modo real activado' : 'Modo prueba activado')}>
            {dry ? 'Pasar a modo real' : 'Volver a prueba'}
          </button>
        </div>
        <div className="big">
          <div style={{ flex: 1, minWidth: 0 }}>
            <SectionHeader
              title={c.paused ? 'Bot en pausa' : 'Bot activo'}
              summary={c.paused ? 'Detiene las respuestas automáticas para todos los contactos.' : 'Responde automáticamente a los contactos activados.'}
              help={c.paused ? 'Mientras está en pausa no responde a nadie hasta que lo reanudes.' : 'Cuando está activo contesta únicamente a los contactos y grupos que tengas habilitados.'}
              compact
            />
          </div>
          <button className={c.paused ? 'primary' : ''} onClick={() => save({ paused: !c.paused }, c.paused ? 'Reanudado' : 'Pausado')}>
            {c.paused ? 'Reanudar' : 'Pausar todo'}
          </button>
        </div>
        {c.contacts.filter((x) => x.paused).map((x) => (
          <div className={'big' + (x.ignored ? ' live' : '')} key={x.number}>
            <div>
              <h2>
                {x.name || (x.username ? '@' + x.username : x.number)}{' '}
                {x.ignored ? <span className="tag" style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}>Ignorado · [IGNORE_USER]</span> : 'está en pausa'}
              </h2>
              <p className="hint" style={{ margin: 0 }}>
                {x.ignored
                  ? 'El bot cortó la charla por boludeo o falta de respeto. Revisá el chat y elegí si querés volver a hablarle.'
                  : 'Se pausó por un tema sensible. Respondé vos y reactivalo cuando quieras.'}
              </p>
            </div>
            <button className="primary" onClick={() => api(`/contacts/${x.number}/paused`, 'POST', { paused: false }).then((cfg) => { applyConfig(cfg); notify('Reactivado') })}>
              {x.ignored ? 'Volver a habilitar' : 'Reactivar'}
            </button>
          </div>
        ))}
      </div>

      <div className="card">
        <SectionHeader
          title="Actividad"
          summary="Registro en vivo de mensajes recibidos, enviados, simulados y alertas."
          help="Acá ves en tiempo real todo lo que hace el bot: mensajes entrantes, respuestas enviadas o simuladas, avisos por temas sensibles y palabras detectadas por el control de vocabulario que podés aprobar con “+ Permitir”."
        />
        <div className="log">
          {s.log.length === 0 && <p className="hint">Todavía no hay mensajes.</p>}
          {[...s.log].reverse().map((l, i) => (
            <div key={i}><small>{new Date(l.t).toLocaleTimeString()}</small> <span className="tag">{KIND[l.kind] || l.kind}</span>{l.contact && <small>{l.contact} · </small>}{l.text} <AllowWords words={l.words} allowed={s.allowedWords} notify={notify} /></div>
          ))}
        </div>
      </div>
    </>
  )
}
