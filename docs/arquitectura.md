# Arquitectura

Este documento explica cómo funciona el bot por dentro. Para una visión general y la puesta en marcha, ver el [README](../README.md).

## Vista general

```
WhatsApp ◄─► adapters/whatsapp.js ──► conversation.js ──► responder.js ──► (puerto chat) ──► llm.js ──► modelo
            (adaptador: Messenger)      (núcleo)    │            │
                                          │         │            ├─ (puerto load) ◄─ adapters/style-files.js ◄─ data/style-*.json, about-me.md
data/history.json ◄─ adapters/history-file.js       │            └─ style.js, lexicon.js, allowlist.js, topics.js (puros)
            (adaptador: HistoryStore)               ├─ message-buffer.js (debounce, pausa manual)
                                                    ├─ followup.js       (seguimientos)
                                                    └─ pacing.js         (ritmo de envío)

Desconocidos: unknown-service.js ──► unknown-inbox.js (reglas) ◄─ adapters/unknown-inbox-file.js ◄─ data/unknown-inbox.json
                                └──► greeter.js (prompt)      ◄─ adapters/greeter-file.js       ◄─ data/greeter.json

bot.js = composition root: elige los adaptadores, conecta el núcleo y expone estado/eventos al panel.

Panel web (web/) ──► Express (server.js) ──► config.js / bot.js / routes/
```

Hay dos caras que comparten el mismo proceso Node:

- **Bot**: escucha WhatsApp y responde.
- **API + panel**: Express expone el estado, la configuración y las herramientas de simulación. El panel se actualiza por Server-Sent Events (`/api/events`).

## Flujo de un mensaje entrante

1. **Recepción** (`src/bot.js`, evento `messages.upsert`). Solo se procesan mensajes de tipo `notify`. Se descartan grupos, estados y mensajes sin texto.
2. **Identificación del contacto** (`handle`). Se resuelve el número de teléfono, incluido el caso en que WhatsApp entrega un ID interno (`@lid`). Si el número no está en `contacts`, el núcleo lo entrega al puerto `onUnknown` (ver [Desconocidos](#desconocidos)).
3. **Mensajes del dueño**. Si el mensaje lo escribió el dueño a mano (no el bot), se marca una pausa de `manualPauseMin` minutos para ese contacto y se cancelan los seguimientos. Los mensajes viejos reentregados al reconectar se ignoran.
4. **Debounce**. Los mensajes de la misma persona se acumulan en un buffer. El procesamiento arranca `debounceMinSec`–`debounceMaxSec` segundos después del último mensaje.
5. **Flush** (`flush`). Se revisan las condiciones: contacto habilitado, bot no pausado, sin pausa manual activa. Si hay una pausa manual, los mensajes se reencolan.
6. **Temas sensibles**. Si el texto contiene palabras de un tema habilitado (`findSensitiveTopic`), el bot se pausa para ese contacto, guarda el historial y avisa al dueño. No responde.
7. **Generación** (`respond` en `src/responder.js`). Se arma el prompt y se llama al modelo. Si `guard.enabled` está activo, se revisa que la respuesta solo use palabras del léxico permitido; si no, se pide reintentar hasta `guard.maxRetries` veces. Si sigue fallando, la respuesta se bloquea y se avisa al dueño.
8. **Envío** (`sendParts`). Cada parte se envía con un tiempo de "escribiendo…" aleatorio (`typing`). Si `dryRun` está activo, solo se registra en el log.
9. **Seguimiento**. Al terminar, `followUps.arm` programa un seguimiento. Si la otra persona no contesta, el scheduler puede escribir de nuevo, hasta `maxAttempts` veces, respetando `quietHours`.

## Estilo por contacto

El estilo general vive en `data/style-*.json`. Cada contacto puede tener **su propio estilo**, entrenado con el chat exportado con esa persona (pestaña Entrenamiento → "Entrenar para"), en `data/contacts/<número>/` con los mismos archivos más `notes.md` ("Cómo le hablo", texto libre que se edita en Contactos).

`createStyleRegistry` (`adapters/style-files.js`) resuelve qué usar: `load(número)` devuelve el estilo del contacto si tiene uno propio y si no el general, siempre con el "Datos sobre vos" general y las notas del contacto. `conversation.js` pasa `{ contact: número }` a `respond`, y el simulador acepta `contact` para probar el estilo de un contacto. "Volver al estilo general" borra los archivos de estilo del contacto y conserva sus notas.

No es fine-tuning: entrenar es procesar el .txt localmente (sin llamadas al modelo) y el prompt tiene el mismo tamaño con estilo propio o general, así que el costo por mensaje no cambia.

## Grupos

Los grupos tienen reglas propias (`src/group-chat.js`) y nunca pasan por el flujo de contactos ni por la bandeja de desconocidos: `bot.js` manda a `groupChat.receive` todo mensaje con `group`. Se configuran en Ajustes → **Configuración de Grupos** (`config.groups`: `intervalMin` y la lista `{ id, name, enabled, paused }`, elegida de los grupos de WhatsApp vía `GET /api/groups`).

- El bot habla como máximo **un mensaje cada `intervalMin` minutos** y contesta todo lo que se dijo mientras tanto (como "Nombre: texto"). Si el grupo estaba callado, espera `GATHER_MS` (20 s) para juntar lo que sigue.
- Si escribís vos en el grupo, cuenta como el turno: el bot vuelve a esperar el intervalo.
- Temas sensibles pausan el grupo y te avisan; respeta `dryRun` y la pausa general. No hay seguimientos.
- El historial va a `data/group-history.json`. Un grupo puede tener estilo propio y notas igual que un contacto (su id es la carpeta en `data/contacts/`).

## Instagram

Instagram es un segundo mundo que reutiliza el mismo núcleo con otros adaptadores. No comparte contactos, historial, bandeja, asistente de bienvenida ni estilo con WhatsApp.

```
Meta ──webhook──► routes/instagram-webhook.js ──► instagram-bot.js ──► adapters/instagram.js ──► conversation.js (mismo núcleo)
                  (público, firma HMAC)          (composition root)    (Messenger: Graph API)        └─► onUnknown: unknown-service.js
Panel ──► /api/instagram/* (routes/instagram.js) ──► instagram-bot.js           data/instagram/ (historial, bandeja, estilo, greeter)
```

- **Webhook** (`/webhooks/instagram`): `GET` responde el challenge si coincide el verify token; `POST` verifica `X-Hub-Signature-256` con el app secret sobre el cuerpo crudo (por eso se monta antes de `express.json` y de la auth), contesta 200 y procesa en segundo plano.
- **Config**: vive en `config.instagram`. `instagram-config.js` arma la vista que usa el núcleo: la config general (modelo, tu nombre, zona horaria, ritmo, temas sensibles) con lo de Instagram encima, sin nada exclusivo de WhatsApp (`contacts`, `groups`, `ownerNumber`). Los contactos se guardan como `{ id (IGSID), username, name, enabled, paused }` y el núcleo los ve con `number = id`. El token y el app secret se enmascaran para el panel y solo un admin los cambia.
- **Contactos**: el núcleo recibe un `findContact` por id (el de WhatsApp compara teléfonos). Quien no es contacto va a la bandeja de Instagram; "Agendar" ahí significa sumarlo a Contactos de Instagram.
- **Ecos**: Instagram manda un eco (`is_echo`) de todo lo que sale de la cuenta. Los del bot se descartan por `message_id` o, si el eco llega antes de que la API devuelva el id, por texto + destinatario en una ventana corta. Los que escribiste vos desde la app llegan como `fromOwner` y activan la pausa manual.
- **Ventana de 24 h**: el adaptador recuerda el último mensaje de cada persona y `send` falla con un error claro fuera de la ventana.
- **Token**: al arrancar se valida (`GET /me`) y se renueva cada 7 días (`/refresh_access_token`); se revisa una vez por día.
- **Avisos**: no hay número del dueño; los avisos (temas sensibles, bloqueos) quedan en el log de Instagram del panel.
- **Prompts**: `responder.js` y `greeter.js` reciben `platformName` en la config ("WhatsApp" por defecto) para decir por dónde se habla.

## Desconocidos

Quien escribe sin estar en `contacts` ni en la agenda del teléfono cae en la bandeja (`unknown-service.js` + `unknown-inbox.js`, persistida en `data/unknown-inbox.json`, con los últimos 10 mensajes). No se le contesta nada hasta que el dueño decide en la pestaña **Desconocidos**:

- **Aceptar**: se arma un borrador (`greeter.js`) — el texto fijo de `unknownInbox.fixedText` o, con `unknownInbox.mode = "ai"`, uno generado por el asistente de bienvenida — el dueño lo edita y se envía **una sola vez**. Queda `replied`; si la persona vuelve a escribir, contesta el dueño. Respeta `dryRun`.
- **Rechazar**: no se envía nada.
- **Listo** (checkbox en un respondido): lo da por terminado y pasa a la pestaña **Listos**, compacto. Si vuelve a escribir el mensaje se guarda pero no pide respuesta, y no se puede quitar de la bandeja hasta desmarcarlo (vuelve a respondido).
- **Agendar** (desde pendientes, respondidos o rechazados): guarda el número en la agenda del teléfono (`sock.addOrEditContact` de Baileys).

Para reconocer a la persona, cada tarjeta muestra su foto de perfil, la "info" y, si es una cuenta de empresa, los datos del perfil de negocio (`profilePictureUrl`, `fetchStatus`, `getBusinessProfile`). Se piden por `GET /api/unknown/:id/profile` y el servidor los cachea 10 minutos; lo que la persona no comparte por privacidad simplemente no aparece.
- Si el dueño le escribe a mano a un pendiente, pasa a `replied`.

La agenda se conoce por los eventos `contacts.upsert`/`contacts.update` de Baileys (contactos con `name`) y se guarda en `data/address-book.json`. Si todavía no sincronizó, un agendado puede aparecer como desconocido.

El **asistente de bienvenida** no usa el corpus del chat exportado: su prompt sale de `data/greeter.json` (instrucciones libres + reglas "si te dicen X → respondé Y"), que se edita y prueba desde el panel.

## Módulos

| Módulo | Responsabilidad |
|--------|-----------------|
| `server.js` | API Express, panel estático y arranque del bot. |
| `bot.js` | Composition root: arma el núcleo con sus adaptadores y expone estado y eventos al panel. |
| `conversation.js` | Núcleo independiente de la plataforma: lote de mensajes, temas sensibles, respuesta, envío, seguimientos y pausas. Define los puertos `Messenger` y `HistoryStore`. |
| `adapters/whatsapp.js` | Adaptador de WhatsApp (Baileys): conexión, reconexión, traducción de mensajes entrantes y envío. |
| `adapters/history-file.js` | Adaptador de historial en `data/history.json`. |
| `adapters/style-files.js` | Adaptador del estilo entrenado: perfil, corpus, léxico y "Datos sobre vos" en `data/`, y estilos propios por contacto en `data/contacts/<número>/` (`createStyleRegistry`). Implementa el `load(contact)` del responder. |
| `adapters/greeter-file.js` | Adaptador de las instrucciones y reglas del asistente de bienvenida (`data/greeter.json`). |
| `adapters/unknown-inbox-file.js` | Adaptador de la bandeja de desconocidos (`data/unknown-inbox.json`). |
| `config.js` | Carga, fusión con valores por defecto y guardado de `data/config.json`. |
| `responder.js` | Armado del prompt, llamada al modelo y control de fidelidad (guard). Sin I/O: recibe `ResponderDeps` (`getConfig`, `chat`, `load`, `random`, `now`). |
| `llm.js` | Cliente HTTP para cualquier API compatible con OpenAI. |
| `style.js` | Parseo de exports de chat y cálculo del perfil de estilo (`buildProfile`). Funciones puras. |
| `owner.js` | Nombre con el que el bot se presenta (`ownerNameOf`). Funciones puras. |
| `lexicon.js` / `allowlist.js` | Léxico del dueño y palabras extra permitidas por el dueño. |
| `topics.js` | Detección de temas sensibles por palabras clave. |
| `intents.js` | Situaciones típicas (saludos, cariño, etc.) con las respuestas reales del dueño como ejemplo para el modelo. |
| `retrieval.js` | Búsqueda BM25 simplificada en el corpus: devuelve los pares "contacto → dueño" más parecidos al mensaje actual. |
| `reply-parser.js` | Formato de los mensajes entrantes y separación de la respuesta del modelo en partes. |
| `followup.js` | Scheduler de seguimientos, con horario silencioso. Dependencias inyectadas para testear. |
| `pacing.js` | Cálculo de ráfagas y tiempos de escritura. Funciones puras. |
| `phone.js` | Normalización de números y variantes (por ejemplo, Argentina con y sin 9). |
| `simulator.js` / `routes/simulate.js` | Simula conversaciones y seguimientos sin enviar nada por WhatsApp. |
| `routes/contacts.js` | Verificación de que un número existe en WhatsApp. |
| `routes/vocabulary.js` | Alta y baja de palabras permitidas. |
| `unknown-inbox.js` / `unknown-service.js` | Reglas de la bandeja de desconocidos (sin disco: puerto `InboxStorage`) y decisiones (aceptar, rechazar, agendar). |
| `greeter.js` | Asistente de bienvenida para desconocidos: prompt propio con instrucciones y reglas. Sin I/O: recibe `GreeterDeps`. |
| `routes/unknown.js` | API de la bandeja y del asistente de bienvenida. |
| `instagram-bot.js` | Composition root de Instagram: el núcleo con los adaptadores de Instagram y `data/instagram/`. |
| `instagram-config.js` | Vista de la config para Instagram (herencia de la general, contactos por id, secretos enmascarados). Funciones puras. |
| `adapters/instagram.js` | Adaptador de la API de Instagram: webhooks → `IncomingMessage`, `Messenger` (envío, "escribiendo…"), ecos, ventana de 24 h, perfil y renovación del token. |
| `routes/instagram.js` / `routes/instagram-webhook.js` | API del panel para Instagram (`/api/instagram/*`) y webhook público de Meta. |

## Decisiones de diseño

- **Imitar sin inventar**. El guard rechaza respuestas con palabras que el dueño no usa. Es la principal defensa contra respuestas que no suenen a él.
- **Modo seguro por defecto**. `dryRun` y `paused` arrancan en `true` en `data/config.json` del repositorio local. Para enviar de verdad hay que cambiarlos desde el panel.
- **Inyección de dependencias**. `respond` y `createFollowUpScheduler` reciben el modelo, el reloj y los timers como parámetros. Así se testean sin WhatsApp ni red.
- **Configuración editable en caliente**. `updateConfig` escribe el JSON y emite un evento para que el panel se actualice.
- **Respuestas en partes**. El modelo puede devolver varios mensajes. `limitParts` respeta el máximo de `burst` uniendo el excedente en el último, para no perder contenido.
- **Reconexión**. Si la conexión se cae, el bot reintenta con espera creciente (`scheduleReconnect`).
- **Puertos y adaptadores**. El núcleo (`conversation.js`) no sabe qué plataforma usa: recibe mensajes neutros (`receive`) y habla hacia afuera por los puertos `Messenger` y `HistoryStore`. Para sumar Telegram, Discord o una API REST se escribe un adaptador nuevo en `src/adapters/` que implemente `Messenger` y llame a `receive`, y se conecta en `bot.js`.
  El resto del núcleo sigue la misma regla: `responder.js`, `greeter.js`, `unknown-inbox.js`, `style.js` y `simulator.js` no importan `fs`, `config.js` ni `llm.js`. Lo que necesitan de afuera (config, modelo, archivos) llega por parámetros, y **solo `bot.js` decide qué implementación usar** (`reply` y `greet` son `respond` y `generateGreeting` ya conectados; `server.js` los toma de ahí). Para cambiar dónde se guarda algo (otra carpeta, una base de datos) alcanza con un adaptador nuevo en `src/adapters/` y cambiar una línea en `bot.js`.

## Tests

Hay 10 archivos en `test/` que cubren la lógica pura: léxico, teléfonos, ritmo, seguimientos, respuestas, temas, intenciones y simulador. `test/conversation.test.js` prueba el flujo completo del núcleo con adaptadores en memoria, y la bandeja de desconocidos también se prueba en memoria. Los adaptadores de archivos se prueban con carpetas temporales (`createStyleFiles({ dir })`, `createUnknownInboxFile(file)`, `createGreeterStore(file)`). No hay tests de `adapters/whatsapp.js`, porque depende de WhatsApp y de la red.

## Limitaciones conocidas

- `.env.example` no coincide con lo que lee el código (ver [README](../README.md#configuración)).
- `web/README.md` es la plantilla por defecto de Vite y no describe el proyecto.
- `@anthropic-ai/sdk` figura en `package.json`, pero no se usa. El cliente de modelos es `fetch` en `src/llm.js`.
- `scripts/build-style.js` no tiene entrada en `package.json`. Se ejecuta a mano con `node scripts/build-style.js <export.txt> <nombre>`.
- El modo `DRY_RUN` solo se controla desde `config.dryRun`. La variable de entorno del mismo nombre no tiene efecto.
