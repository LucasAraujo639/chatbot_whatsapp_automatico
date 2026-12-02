# contestador-automatico

Bot que responde mensajes de **WhatsApp** y de **Instagram** (DMs) en nombre del dueño, imitando su forma de escribir. Solo contesta a los contactos que el dueño habilita, y se controla desde un panel web. Cada plataforma es un mundo aparte (contactos, historial, bandeja y estilo propios) que comparte el mismo núcleo.

Si acabás de llegar al proyecto, leé primero esta página. El flujo técnico detallado está en [docs/arquitectura.md](docs/arquitectura.md).

## Qué hace

- Escucha los mensajes entrantes de WhatsApp (vía [Baileys](https://github.com/WhiskeySockets/Baileys)).
- Si el remitente está en la lista de contactos habilitados, junta los mensajes que llegan en ráfaga y genera una respuesta con un modelo de lenguaje.
- Arma el prompt con: la descripción del dueño (`data/about-me.md`), su perfil de estilo (`data/style-*.json`), el historial reciente de la conversación y un léxico permitido.
- Envía la respuesta en uno o varios mensajes, con pausas de "escribiendo…" para parecer humano.
- Opcionalmente, escribe seguimientos si la otra persona deja de contestar.
- Se pausa solo si detecta temas sensibles (dinero, emergencias, citas, etc.), y avisa al dueño.
- Si el dueño escribe a mano en esa conversación, el bot se calla un rato (`manualPauseMin`).

## Stack

- Node.js con ES modules (`"type": "module"`).
- Express 5: API del panel en el puerto 3001.
- Baileys: cliente de WhatsApp.
- React + Vite en `web/`: panel de control.
- Tests con `node --test`.
- Modelos: cualquier API compatible con OpenAI (por defecto, OpenCode). Ver `src/llm.js`.

## Puesta en marcha

Requisitos: Node.js (el proyecto no declara una versión mínima en `package.json`; se usó Node 24) y una cuenta de WhatsApp para vincular.

```bash
npm install
npm --prefix web install
npm run build      # genera web/dist, que el servidor sirve como panel
npm start          # API en http://localhost:3001
```

Para desarrollo con recarga automática del backend y del frontend:

```bash
npm run dev
```

Al arrancar, el bot muestra un QR en el panel. Escanearlo desde WhatsApp vincula la sesión, que se guarda en `auth/`.

Para correr los tests:

```bash
npm test
```

## Configuración

La configuración vive en `data/config.json` y se edita desde el panel. El archivo se crea con valores por defecto (`DEFAULTS` en `src/config.js`) si no existe.

Campos principales:

| Campo | Qué controla |
|-------|--------------|
| `dryRun` | Si es `true`, el bot genera las respuestas pero no las envía; solo las registra en el log. |
| `paused` | Pausa global del bot. |
| `contacts` | Lista de contactos `{ number, name, enabled, paused }`. Solo se responde a los `enabled`. |
| `ownerNumber` | Número del dueño, para recibir avisos y comandos. |
| `provider` | `baseUrl`, `model`, `maxTokens`, `temperature` y la clave de API del modelo. |
| `burst` / `typing` | Cuántos mensajes seguidos enviar y cuántos segundos "escribir" antes de cada uno. |
| `debounceMinSec` / `debounceMaxSec` | Espera antes de responder, para agrupar mensajes que llegan de a poco. |
| `manualPauseMin` | Minutos que el bot espera después de que el dueño escribe a mano. |
| `guard` | Rechaza respuestas con palabras que el dueño nunca usa, y pide reintentar. |
| `followUp` | Seguimientos automáticos, con horario silencioso (`quietHours`). |
| `sensitiveTopics` | Temas con palabras clave que pausan el bot y avisan al dueño. |

Notas:

- `.env.example` lista `ANTHROPIC_API_KEY`, `TARGET_NUMBER`, `OWNER_NUMBER`, `MODEL` y `DRY_RUN`, pero el código **no los lee**. La única variable de entorno que usa es `PORT`. La configuración real está en `data/config.json`.
- La clave del proveedor se guarda en `data/config.json`. Ese archivo, junto con `auth/` y `data/`, está en `.gitignore`. No lo subas al repositorio.

## Usuarios y acceso al panel

El panel pide usuario y contraseña. Creá el primer admin en la terminal del servidor:

```bash
npm run user -- <usuario> admin
```

El mismo comando sirve para recuperar el acceso: si el usuario ya existe, le cambia la contraseña y le cierra las sesiones. Los demás usuarios se crean desde la pestaña **Cuenta** del panel.

| Rol | Qué puede hacer |
|-----|-----------------|
| `admin` | Todo: además, el modelo y su API key, la sesión de WhatsApp (QR, cerrar sesión, reconectar) y los usuarios. |
| `operador` | Manejar el bot: contactos, bandeja, entrenamiento, ajustes y pruebas. |
| `lector` | Solo mirar. |

Los permisos se definen en `src/auth.js`; las rutas de login y de usuarios, en `src/routes/auth.js`. Los usuarios (con la contraseña hasheada con scrypt) se guardan en `data/users.json` y las sesiones en `data/sessions.json`, donde solo queda el hash del token.

## Instagram

El panel tiene un selector **WhatsApp | Instagram** arriba a la derecha. Instagram usa la API oficial de Meta (no tu usuario y contraseña), así que hace falta:

1. Una cuenta de Instagram **Profesional** (empresa o creador).
2. Una app en [developers.facebook.com](https://developers.facebook.com) con el producto **Instagram → API con inicio de sesión de Instagram** y los permisos `instagram_business_basic` e `instagram_business_manage_messages`. Desde ahí se genera el token de acceso de tu cuenta.
3. Una URL pública con HTTPS para el webhook. En tu compu: `ngrok http 3001` (o cloudflared) y usá `https://<tu-túnel>/webhooks/instagram`.
4. En el panel, con Instagram elegido: **Ajustes → Conexión con Instagram**, pegá el token, el app secret y un verify token inventado. En Meta, en Webhooks, suscribí el campo `messages` con esa URL y ese verify token.

Cómo se usa:

- Quien te escribe cae en **Desconocidos** de Instagram. Desde ahí lo aceptás y, con **Agregar a contactos**, el bot le empieza a contestar (Instagram no deja buscar a alguien por @usuario).
- El estilo se entrena aparte en **Entrenamiento**, con el export de Instagram (*Descargar tu información → Mensajes → JSON*, archivo `message_1.json` de cada chat). No cambia el estilo de WhatsApp.
- Instagram solo deja escribirle a alguien hasta **24 h** después de su último mensaje: los seguimientos con esperas más largas fallan (queda en el log).
- Mientras la app de Meta esté en modo desarrollo, solo te llegan mensajes de cuentas con un rol en la app.
- Arranca en modo prueba (`dryRun`), igual que WhatsApp. El modelo (pestaña Modelo) es el mismo para las dos plataformas.

### Publicarlo en internet

- El servidor escucha solo en `127.0.0.1`. Poné delante un proxy con HTTPS, como Caddy o nginx, y configurá `TRUST_PROXY=1`. Así la cookie sale con `Secure` y el límite de intentos de login usa la IP real.
- No expongas el puerto 3001 directamente. Si el proxy está en otra máquina, usá `HOST=0.0.0.0` y limitá el acceso con el firewall.
- Las sesiones duran 7 días. Después de 5 intentos fallidos desde una IP para un usuario, o de 20 en total desde esa IP, el login se bloquea 15 minutos.

## Estructura del repositorio

```
src/        Lógica del bot y de la API (ver docs/arquitectura.md)
web/        Panel de control en React + Vite
test/       Tests unitarios (node --test)
scripts/    Herramientas auxiliares (build-style.js)
data/       Configuración, perfiles e historial (no versionado); data/instagram/ para Instagram
auth/       Sesión de WhatsApp (no versionado)
docs/       Documentación técnica
```

## Documentación relacionada

- [docs/arquitectura.md](docs/arquitectura.md): flujo de un mensaje, módulos y decisiones de diseño.
