# Arquitectura

Este documento explica cómo funciona el bot por dentro. Para una visión general y la puesta en marcha, ver el [README](../README.md).

## Vista general

```
WhatsApp ◄─► adapters/whatsapp.js ──► conversation.js ──► responder.js ──► (puerto chat) ──► llm.js ──► modelo
            (adaptador: Messenger)      (núcleo)    │            │
                                          │         │            ├─ (puerto load) ◄─ adapters/style-docs.js ◄─ wa:style (perfil, corpus, léxico, about)
wa:history ◄─ adapters/history-docs.js             │            └─ style.js, lexicon.js, allowlist.js, topics.js (puros)
            (adaptador: HistoryStore)               ├─ message-buffer.js (debounce, pausa manual)
                                                    ├─ followup.js       (seguimientos)
                                                    └─ pacing.js         (ritmo de envío)

Desconocidos: unknown-service.js ──► unknown-inbox.js (reglas) ◄─ adapters/unknown-inbox-docs.js ◄─ wa:inbox
                                └──► greeter.js (prompt)      ◄─ adapters/greeter-docs.js       ◄─ wa:greeter

bot.js = factory del bot de WhatsApp de UNA cuenta: elige los adaptadores, conecta el núcleo y expone estado/eventos.
tenant.js = todo lo de una cuenta (doc-store, config, bot de WhatsApp, bot de Instagram, API del panel).

Panel web (web/) ──JWT──► Express (app.js) ──► auth ──► tenants.get(usuario) ──► routes/panel.js (su tenant)
                                                                 │
                                         adapters/doc-store.js (caché) ──HTTP──► services/store ──► PostgreSQL
```

Hay tres piezas:

- **Bot** (por cuenta): escucha WhatsApp/Instagram y responde.
- **API + panel**: Express expone el estado, la configuración y las herramientas de simulación de la cuenta logueada. El panel se actualiza por Server-Sent Events (`/api/events`).
- **Servicio de persistencia** (`services/store`): guarda cuentas, refresh tokens y los documentos de cada cuenta en PostgreSQL. Ver [Cuentas y persistencia](#cuentas-y-persistencia).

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

## Cuentas y persistencia

```
web/ ──cookies at (JWT 15 min) + rt (refresh 30 días)──► src/app.js
                                                          ├─ routes/auth.js   registro, login, refresh, logout, /api/users (admin)
                                                          ├─ tenants.js       Map<userId, Promise<tenant>>  (se crean a pedido)
                                                          └─ tenant.js        doc-store + config + bot WA + bot IG + routes/panel.js
                                                                   │
                         adapters/store-client.js ──Bearer STORE_API_TOKEN──► services/store (Express, sin estado) ──► PostgreSQL
```

- **Servicio de persistencia** (`services/store/`): un paquete aparte. No tiene estado en memoria: cada pedido es una consulta a PostgreSQL (`repo-postgres.js`), así se puede escalar o reiniciar sin perder nada. Tablas `users`, `refresh_tokens` (solo hashes) y `documents (user_id, namespace, key, value jsonb)`; borrar una cuenta borra todo lo suyo en cascada. Solo lo llama el bot, con `Authorization: Bearer STORE_API_TOKEN`. No tiene reglas de negocio: validar contraseñas, firmar JWT o decidir roles lo hace el bot. `repo-memory.js` implementa la misma interfaz para los tests.
- **Cliente** (`adapters/store-client.js`): la misma interfaz que el repositorio del store, por HTTP. Los tests del bot usan el repo en memoria del store directamente en su lugar.
- **Doc-store** (`adapters/doc-store.js`): caché write-through de los documentos de una cuenta. Al crear el tenant se traen todos (`hydrate`); después las lecturas son **síncronas** desde memoria, así el núcleo (`conversation.js`, `responder.js`, `greeter.js`, `unknown-inbox.js`) no cambió, y las escrituras salen en segundo plano, agrupadas por documento (400 ms) y en orden; si el store falla, se reintenta. `tenant.stop()` (al apagar o al borrar la cuenta) hace `flush()`.
- **Documentos** de cada cuenta (namespace / clave):

  | Namespace | Claves | Qué es |
  |-----------|--------|--------|
  | `config` | `main` | Config de la cuenta (secretos cifrados, ver abajo). |
  | `wa:style`, `ig:style` | `profile`, `corpus`, `lexicon`, `about`, `allowlist`, `contacts/<id>/{profile,corpus,lexicon,notes}` | Estilo entrenado y notas por contacto. |
  | `wa:history`, `wa:group-history`, `ig:history` | id del contacto o grupo | Historial de cada conversación. |
  | `wa:inbox`, `ig:inbox` / `wa:greeter`, `ig:greeter` | `main` | Bandeja de desconocidos / asistente de bienvenida. |
  | `wa:address-book` | `main` | Números agendados en el teléfono. |
  | `wa:auth` | `creds`, `<tipo>-<id>` | Sesión de WhatsApp (`adapters/wa-auth-docs.js` reemplaza a `useMultiFileAuthState`; mismos nombres que los archivos de `auth/`). |

- **Secretos**: `provider.apiKey`, `instagram.accessToken` e `instagram.appSecret` se cifran con AES-256-GCM (`src/secrets.js`, clave `DATA_ENCRYPTION_KEY`) antes de salir hacia el store. El panel sigue viéndolos enmascarados. La sesión de WhatsApp (`wa:auth`) no se cifra.
- **Sesiones**: `src/jwt.js` firma y verifica HS256 (rechaza otro `alg`). El access token se verifica sin consultar al store; para que borrar una cuenta, cambiar una contraseña o cerrar sesión surtan efecto antes de que venza, el proceso guarda un corte por usuario y los `jti` cerrados hasta su vencimiento. El refresh token rota en cada uso (`POST /refresh-tokens/rotate`, en una transacción); si llega uno ya rotado, el store responde `reused` y se cierran todas las sesiones de la cuenta.
- **Bots por cuenta**: `tenants.startAll()` al iniciar levanta solo las cuentas con sesión de WhatsApp o token de Instagram guardados. Abrir el panel arranca el bot de WhatsApp de la cuenta (si no tiene sesión, aparece su QR). El webhook de Instagram es `/webhooks/instagram/<id de la cuenta>` y valida con el verify token y el app secret de esa cuenta.
- **Lo que sí vive en el proceso del bot**: los sockets de WhatsApp, los timers (debounce, seguimientos) y la caché de documentos. No hay nada en disco: se puede apagar y levantar en otra máquina. Pero **un bot por cuenta debe correr en un solo proceso a la vez** (dos procesos con la misma sesión de WhatsApp se la pisan): para escalar a varias instancias habría que repartir las cuentas entre procesos.

## Estilo por contacto

El estilo general vive en los documentos `wa:style/profile`, `corpus` y `lexicon` de la cuenta. Cada contacto puede tener **su propio estilo**, entrenado con el chat exportado con esa persona (pestaña Entrenamiento → "Entrenar para"), en `wa:style/contacts/<número>/…` con los mismos documentos más `notes` ("Cómo le hablo", texto libre que se edita en Contactos).

`createStyleRegistry` (`adapters/style-docs.js`) resuelve qué usar: `load(número)` devuelve el estilo del contacto si tiene uno propio y si no el general, siempre con el "Datos sobre vos" general y las notas del contacto. `conversation.js` pasa `{ contact: número }` a `respond`, y el simulador acepta `contact` para probar el estilo de un contacto. "Volver al estilo general" borra los archivos de estilo del contacto y conserva sus notas.

No es fine-tuning: entrenar es procesar el .txt localmente (sin llamadas al modelo) y el prompt tiene el mismo tamaño con estilo propio o general, así que el costo por mensaje no cambia.

## Grupos

Los grupos tienen reglas propias (`src/group-chat.js`) y nunca pasan por el flujo de contactos ni por la bandeja de desconocidos: `bot.js` manda a `groupChat.receive` todo mensaje con `group`. Se configuran en Ajustes → **Configuración de Grupos** (`config.groups`: `intervalMin` y la lista `{ id, name, enabled, paused }`, elegida de los grupos de WhatsApp vía `GET /api/groups`).

- El bot habla como máximo **un mensaje cada `intervalMin` minutos** y contesta todo lo que se dijo mientras tanto (como "Nombre: texto"). Si el grupo estaba callado, espera `GATHER_MS` (20 s) para juntar lo que sigue.
- Si escribís vos en el grupo, cuenta como el turno: el bot vuelve a esperar el intervalo.
- Temas sensibles pausan el grupo y te avisan; respeta `dryRun` y la pausa general. No hay seguimientos.
- El historial va a `wa:group-history`. Un grupo puede tener estilo propio y notas igual que un contacto (su id es la clave en `wa:style/contacts/`).

## Instagram

Instagram es un segundo mundo que reutiliza el mismo núcleo con otros adaptadores. No comparte contactos, historial, bandeja, asistente de bienvenida ni estilo con WhatsApp.

```
Meta ──webhook──► /webhooks/instagram/<cuenta> ──► instagram-bot.js ──► adapters/instagram.js ──► conversation.js (mismo núcleo)
                  (público, firma HMAC)            (factory por cuenta) (Messenger: Graph API)        └─► onUnknown: unknown-service.js
Panel ──► /api/instagram/* (routes/instagram.js) ──► instagram-bot.js           ig:* (historial, bandeja, estilo, greeter)
```

- **Webhook** (`/webhooks/instagram/<id de la cuenta>`): `GET` responde el challenge si coincide el verify token; `POST` verifica `X-Hub-Signature-256` con el app secret sobre el cuerpo crudo (por eso se monta antes de `express.json` y de la auth), contesta 200 y procesa en segundo plano.
- **Config**: vive en `config.instagram`. `instagram-config.js` arma la vista que usa el núcleo: la config general (modelo, tu nombre, zona horaria, ritmo, temas sensibles) con lo de Instagram encima, sin nada exclusivo de WhatsApp (`contacts`, `groups`, `ownerNumber`). Los contactos se guardan como `{ id (IGSID), username, name, enabled, paused }` y el núcleo los ve con `number = id`. El token y el app secret se enmascaran para el panel y se guardan cifrados.
- **Contactos**: el núcleo recibe un `findContact` por id (el de WhatsApp compara teléfonos). Quien no es contacto va a la bandeja de Instagram; "Agendar" ahí significa sumarlo a Contactos de Instagram.
- **Ecos**: Instagram manda un eco (`is_echo`) de todo lo que sale de la cuenta. Los del bot se descartan por `message_id` o, si el eco llega antes de que la API devuelva el id, por texto + destinatario en una ventana corta. Los que escribiste vos desde la app llegan como `fromOwner` y activan la pausa manual.
- **Ventana de 24 h**: el adaptador recuerda el último mensaje de cada persona y `send` falla con un error claro fuera de la ventana.
- **Token**: al arrancar se valida (`GET /me`) y se renueva cada 7 días (`/refresh_access_token`); se revisa una vez por día.
- **Avisos**: no hay número del dueño; los avisos (temas sensibles, bloqueos) quedan en el log de Instagram del panel.
- **Prompts**: `responder.js` y `greeter.js` reciben `platformName` en la config ("WhatsApp" por defecto) para decir por dónde se habla.

## Desconocidos

Quien escribe sin estar en `contacts` ni en la agenda del teléfono cae en la bandeja (`unknown-service.js` + `unknown-inbox.js`, persistida en `wa:inbox`, con los últimos 10 mensajes). No se le contesta nada hasta que el dueño decide en la pestaña **Desconocidos**:

- **Aceptar**: se arma un borrador (`greeter.js`) — el texto fijo de `unknownInbox.fixedText` o, con `unknownInbox.mode = "ai"`, uno generado por el asistente de bienvenida — el dueño lo edita y se envía **una sola vez**. Queda `replied`; si la persona vuelve a escribir, contesta el dueño. Respeta `dryRun`.
- **Rechazar**: no se envía nada.
- **Listo** (checkbox en un respondido): lo da por terminado y pasa a la pestaña **Listos**, compacto. Si vuelve a escribir el mensaje se guarda pero no pide respuesta, y no se puede quitar de la bandeja hasta desmarcarlo (vuelve a respondido).
- **Agendar** (desde pendientes, respondidos o rechazados): guarda el número en la agenda del teléfono (`sock.addOrEditContact` de Baileys).

Para reconocer a la persona, cada tarjeta muestra su foto de perfil, la "info" y, si es una cuenta de empresa, los datos del perfil de negocio (`profilePictureUrl`, `fetchStatus`, `getBusinessProfile`). Se piden por `GET /api/unknown/:id/profile` y el servidor los cachea 10 minutos; lo que la persona no comparte por privacidad simplemente no aparece.
- Si el dueño le escribe a mano a un pendiente, pasa a `replied`.

La agenda se conoce por los eventos `contacts.upsert`/`contacts.update` de Baileys (contactos con `name`) y se guarda en `wa:address-book`. Si todavía no sincronizó, un agendado puede aparecer como desconocido.

El **asistente de bienvenida** no usa el corpus del chat exportado: su prompt sale de `wa:greeter` (instrucciones libres + reglas "si te dicen X → respondé Y"), que se edita y prueba desde el panel.

## Módulos

| Módulo | Responsabilidad |
|--------|-----------------|
| `server.js` | Lee el entorno, arma la app y arranca las cuentas. |
| `app.js` | App Express: seguridad, webhook de Instagram por cuenta, autenticación y API de cada cuenta. |
| `auth.js` / `jwt.js` / `routes/auth.js` | Cuentas (registro, contraseñas scrypt, roles), JWT + refresh rotativo, rutas de sesión y de administración. |
| `tenant.js` / `tenants.js` | Todo lo de una cuenta / registro de las cuentas cargadas en el proceso. |
| `routes/panel.js` | API del panel de una cuenta (estado, config, estilo, modelo, simulador, bandeja, Instagram). |
| `secrets.js` | Cifrado AES-256-GCM de los secretos de la config. |
| `legacy-import.js` | Convierte `data/` + `auth/` de la versión de una sola cuenta en documentos (`npm run migrate`). |
| `adapters/store-client.js` / `adapters/doc-store.js` | Cliente HTTP del servicio de persistencia / caché write-through de los documentos de una cuenta. |
| `adapters/wa-auth-docs.js` | Sesión de WhatsApp (Baileys) en documentos `wa:auth`. |
| `bot.js` | Factory del bot de WhatsApp de una cuenta: arma el núcleo con sus adaptadores y expone estado y eventos. |
| `conversation.js` | Núcleo independiente de la plataforma: lote de mensajes, temas sensibles, respuesta, envío, seguimientos y pausas. Define los puertos `Messenger` y `HistoryStore`. |
| `adapters/whatsapp.js` | Adaptador de WhatsApp (Baileys): conexión, reconexión, traducción de mensajes entrantes y envío. |
| `adapters/history-docs.js` | Adaptador de historial: un documento por conversación. |
| `adapters/style-docs.js` | Adaptador del estilo entrenado: perfil, corpus, léxico y "Datos sobre vos", y estilos propios por contacto (`createStyleRegistry`). Implementa el `load(contact)` del responder. |
| `adapters/greeter-docs.js` | Adaptador de las instrucciones y reglas del asistente de bienvenida. |
| `adapters/unknown-inbox-docs.js` | Adaptador de la bandeja de desconocidos. |
| `config.js` | Config de una cuenta (`createConfig`): fusión con valores por defecto y guardado en `config/main`. |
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
| `instagram-bot.js` | Factory del bot de Instagram de una cuenta: el núcleo con los adaptadores de Instagram y los documentos `ig:*`. |
| `instagram-config.js` | Vista de la config para Instagram (herencia de la general, contactos por id, secretos enmascarados). Funciones puras. |
| `adapters/instagram.js` | Adaptador de la API de Instagram: webhooks → `IncomingMessage`, `Messenger` (envío, "escribiendo…"), ecos, ventana de 24 h, perfil y renovación del token. |
| `routes/instagram.js` / `routes/instagram-webhook.js` | API del panel para Instagram (`/api/instagram/*`) y webhook público de Meta. |

## Decisiones de diseño

- **Imitar sin inventar**. El guard rechaza respuestas con palabras que el dueño no usa. Es la principal defensa contra respuestas que no suenen a él.
- **Modo seguro por defecto**. `dryRun` arranca en `true` en cada cuenta nueva. Para enviar de verdad hay que cambiarlo desde el panel.
- **Inyección de dependencias**. `respond` y `createFollowUpScheduler` reciben el modelo, el reloj y los timers como parámetros. Así se testean sin WhatsApp ni red.
- **Configuración editable en caliente**. `updateConfig` actualiza la caché, la manda al store y emite un evento para que el panel se actualice.
- **Respuestas en partes**. El modelo puede devolver varios mensajes. `limitParts` respeta el máximo de `burst` uniendo el excedente en el último, para no perder contenido.
- **Reconexión**. Si la conexión se cae, el bot reintenta con espera creciente (`scheduleReconnect`).
- **Puertos y adaptadores**. El núcleo (`conversation.js`) no sabe qué plataforma usa: recibe mensajes neutros (`receive`) y habla hacia afuera por los puertos `Messenger` y `HistoryStore`. Para sumar Telegram, Discord o una API REST se escribe un adaptador nuevo en `src/adapters/` que implemente `Messenger` y llame a `receive`, y se conecta en `bot.js`.
  El resto del núcleo sigue la misma regla: `responder.js`, `greeter.js`, `unknown-inbox.js`, `style.js` y `simulator.js` no importan `fs`, `config.js` ni `llm.js`. Lo que necesitan de afuera (config, modelo, datos) llega por parámetros, y **solo `bot.js` / `instagram-bot.js` deciden qué implementación usar** (`reply` y `greet` son `respond` y `generateGreeting` ya conectados; `routes/panel.js` los toma de ahí). Así se pasó de archivos en `data/` a documentos en el store sin tocar el núcleo.

## Tests

`test/` cubre la lógica pura (léxico, teléfonos, ritmo, seguimientos, respuestas, temas, intenciones, simulador) y el flujo completo del núcleo con adaptadores en memoria. Los adaptadores de documentos se prueban con `createMemoryDocStore()`. `test/auth.test.js` levanta la app completa (`src/app.js`) contra el repo en memoria del store: registro, login, refresh, CSRF, aislamiento entre cuentas, administración y webhook por cuenta. `test/doc-store.test.js` prueba el cliente HTTP contra el servicio real, la caché y la sesión de WhatsApp en documentos; `test/legacy-import.test.js`, la migración. `npm test` corre también los tests de `services/store` (con `TEST_DATABASE_URL` corren además contra PostgreSQL). No hay tests de `adapters/whatsapp.js`, porque depende de WhatsApp y de la red.

## Limitaciones conocidas

- `web/README.md` es la plantilla por defecto de Vite y no describe el proyecto.
- `@anthropic-ai/sdk` figura en `package.json`, pero no se usa. El cliente de modelos es `fetch` en `src/llm.js`.
- `scripts/build-style.js` no tiene entrada en `package.json` y escribe en `data/` (formato viejo). El entrenamiento se hace desde el panel.
- Un cambio de rol tarda hasta 15 minutos en reflejarse (el rol viaja en el JWT). Las revocaciones inmediatas (cerrar sesión, borrar cuenta, cambiar contraseña) valen en el proceso que las hizo; en otro proceso, a los 15 minutos.
- Un bot por cuenta en un solo proceso: no hay reparto de cuentas entre varias instancias del bot.
- Al abrir el panel, una cuenta sin WhatsApp vinculado queda generando QR mientras el proceso siga andando.
- El modo `DRY_RUN` solo se controla desde `config.dryRun`. La variable de entorno del mismo nombre no tiene efecto.
