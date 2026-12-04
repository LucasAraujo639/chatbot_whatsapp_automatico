# contestador-automatico

Bot que responde mensajes de **WhatsApp** y de **Instagram** (DMs) en nombre del dueño, imitando su forma de escribir. Solo contesta a los contactos que el dueño habilita, y se controla desde un panel web. Cada plataforma es un mundo aparte (contactos, historial, bandeja y estilo propios) que comparte el mismo núcleo.

Es **multi-cuenta**: cualquiera se registra desde el panel y tiene su propio bot (su WhatsApp, su Instagram, su modelo, sus datos). Todo lo persistente vive en un **servicio de persistencia aparte** (`services/store`, stateless, sobre PostgreSQL); el bot no guarda nada en disco.

Si acabás de llegar al proyecto, leé primero esta página. El flujo técnico detallado está en [docs/arquitectura.md](docs/arquitectura.md).

## Qué hace

- Escucha los mensajes entrantes de WhatsApp (vía [Baileys](https://github.com/WhiskeySockets/Baileys)).
- Si el remitente está en la lista de contactos habilitados, junta los mensajes que llegan en ráfaga y genera una respuesta con un modelo de lenguaje.
- Arma el prompt con: la descripción del dueño ("Datos sobre vos"), su perfil de estilo entrenado, el historial reciente de la conversación y un léxico permitido.
- Envía la respuesta en uno o varios mensajes, con pausas de "escribiendo…" para parecer humano.
- Opcionalmente, escribe seguimientos si la otra persona deja de contestar.
- Se pausa solo si detecta temas sensibles (dinero, emergencias, citas, etc.), y avisa al dueño.
- Si el dueño escribe a mano en esa conversación, el bot se calla un rato (`manualPauseMin`).

## Stack

- Node.js con ES modules (`"type": "module"`).
- Express 5: API del panel en el puerto 3001 y servicio de persistencia (`services/store`) en el 4000.
- PostgreSQL: cuentas, sesiones y documentos de cada cuenta (vía el servicio de persistencia).
- Baileys: cliente de WhatsApp.
- React + Vite en `web/`: panel de control.
- Tests con `node --test`.
- Modelos: cualquier API compatible con OpenAI (por defecto, OpenCode). Ver `src/llm.js`.

## Puesta en marcha

Requisitos: Node.js 22 o más nuevo (se usó Node 24), PostgreSQL (o Docker) y una cuenta de WhatsApp para vincular.

```bash
cp .env.example .env   # completá JWT_SECRET, DATA_ENCRYPTION_KEY y STORE_API_TOKEN (los comandos para generarlos están en el archivo)
npm install            # instala también services/store
npm --prefix web install
docker compose up -d postgres store   # o un PostgreSQL propio + `npm run store`
npm run build          # genera web/dist, que el servidor sirve como panel
npm start              # API en http://localhost:3001
```

Para desarrollo con recarga automática (store, backend y frontend juntos; necesita PostgreSQL andando):

```bash
npm run dev
```

Entrá al panel y usá **Crear cuenta**: la primera cuenta es admin. Al abrir el panel, el bot de tu cuenta muestra un QR; escanearlo desde WhatsApp vincula la sesión, que queda guardada en el store (no en disco).

Todo con Docker (base, store y bot): `docker compose --profile full up -d --build`.

Para correr los tests:

```bash
npm test
```

## Configuración

Cada cuenta tiene su propia configuración, que se edita desde el panel y se guarda en el store (documento `config/main` de la cuenta). Lo que no se cambió toma los valores por defecto (`DEFAULTS` en `src/config.js`).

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

- Las variables de entorno (`.env.example`) son solo de infraestructura: puertos, `STORE_URL`/`STORE_API_TOKEN`, `JWT_SECRET`, `DATA_ENCRYPTION_KEY` y `DATABASE_URL`. La configuración del bot es por cuenta y está en el store.
- La API key del modelo y los tokens de Instagram se guardan **cifrados** (AES-256-GCM con `DATA_ENCRYPTION_KEY`). Si perdés esa clave, cada cuenta tiene que volver a cargar los suyos.

## Cuentas y acceso al panel

El registro es abierto: en la pantalla de inicio, **Crear cuenta** (usuario, email y contraseña de al menos 10 caracteres). Se entra con el usuario o el email. Cada cuenta maneja **su propio bot** y no ve nada de las demás.

| Rol | Qué puede hacer |
|-----|-----------------|
| `user` | Todo sobre su propio bot: WhatsApp (QR), Instagram, modelo y API key, contactos, entrenamiento, ajustes. |
| `admin` | Lo mismo, y además administra las cuentas de la plataforma (pestaña **Cuenta**): rol, contraseña y borrado. La primera cuenta registrada es admin. |

Desde la terminal (con el store andando):

```bash
npm run user -- <usuario> [admin|user] --email <email>   # crea una cuenta
npm run user -- <usuario>                               # le cambia la contraseña y le cierra las sesiones
```

Sesiones: un access token JWT de 15 minutos (cookie `at`, se verifica sin consultar la base) y un refresh token de 30 días (cookie `rt`, solo viaja a `/api/auth`) que **rota en cada uso**; si alguien reutiliza uno ya rotado, se cierran todas las sesiones de esa cuenta. En la base solo queda el hash del refresh token y el hash scrypt de la contraseña. La lógica está en `src/auth.js` y `src/routes/auth.js`.

### Migrar desde la versión de una sola cuenta

Si venías usando el bot con `data/` y `auth/`, registrá tu cuenta y subí todo a ella (con el bot apagado):

```bash
npm run migrate -- <tu-usuario>
```

Sube la config, el estilo entrenado (general y por contacto), el historial, la bandeja, el asistente de bienvenida, la agenda, lo de Instagram y la sesión de WhatsApp (no hace falta volver a escanear el QR). No borra `data/` ni `auth/`: guardalos como respaldo.

## Instagram

El panel tiene un selector **WhatsApp | Instagram** arriba a la derecha. Instagram usa la API oficial de Meta (no tu usuario y contraseña), así que hace falta:

1. Una cuenta de Instagram **Profesional** (empresa o creador).
2. Una app en [developers.facebook.com](https://developers.facebook.com) con el producto **Instagram → API con inicio de sesión de Instagram** y los permisos `instagram_business_basic` e `instagram_business_manage_messages`. Desde ahí se genera el token de acceso de tu cuenta.
3. Una URL pública con HTTPS para el webhook. Cada cuenta tiene la suya: `https://<tu-dominio>/webhooks/instagram/<id de tu cuenta>` (el panel te la muestra en Ajustes). En tu compu: `ngrok http 3001` (o cloudflared).
4. En el panel, con Instagram elegido: **Ajustes → Conexión con Instagram**, pegá el token, el app secret y un verify token inventado. En Meta, en Webhooks, suscribí el campo `messages` con esa URL y ese verify token.

Cómo se usa:

- Quien te escribe cae en **Desconocidos** de Instagram. Desde ahí lo aceptás y, con **Agregar a contactos**, el bot le empieza a contestar (Instagram no deja buscar a alguien por @usuario).
- El estilo se entrena aparte en **Entrenamiento**, con el export de Instagram (*Descargar tu información → Mensajes → JSON*, archivo `message_1.json` de cada chat). No cambia el estilo de WhatsApp.
- Instagram solo deja escribirle a alguien hasta **24 h** después de su último mensaje: los seguimientos con esperas más largas fallan (queda en el log).
- Mientras la app de Meta esté en modo desarrollo, solo te llegan mensajes de cuentas con un rol en la app.
- Arranca en modo prueba (`dryRun`), igual que WhatsApp. El modelo (pestaña Modelo) es el mismo para las dos plataformas de tu cuenta.

### Publicarlo en internet

- El servidor escucha solo en `127.0.0.1`. Poné delante un proxy con HTTPS, como Caddy o nginx, y configurá `TRUST_PROXY=1`. Así la cookie sale con `Secure` y el límite de intentos de login usa la IP real.
- No expongas el puerto 3001 directamente. Si el proxy está en otra máquina, usá `HOST=0.0.0.0` y limitá el acceso con el firewall.
- Las sesiones duran hasta 30 días sin entrar (el refresh token se renueva con cada uso). Después de 5 intentos fallidos desde una IP para un usuario, o de 20 en total desde esa IP, el login se bloquea 15 minutos. Desde una misma IP se pueden crear hasta 5 cuentas por hora.
- El servicio de persistencia no tiene que quedar expuesto: escucha en `127.0.0.1` (o en la red interna de Docker) y exige `STORE_API_TOKEN`.

## Estructura del repositorio

```
src/             Lógica del bot y de la API (ver docs/arquitectura.md)
services/store/  Servicio de persistencia stateless (Express + PostgreSQL), con sus propios tests
web/             Panel de control en React + Vite
test/            Tests unitarios (node --test)
scripts/         Herramientas: alta de cuentas, migración, vaciar bandeja, build-style.js
docs/            Documentación técnica
data/, auth/     Solo de la versión vieja de una sola cuenta (no versionados): se suben al store con `npm run migrate`
```

## Documentación relacionada

- [docs/arquitectura.md](docs/arquitectura.md): flujo de un mensaje, módulos y decisiones de diseño.
