# Inicio rápido

Necesitás Docker corriendo y dos terminales abiertas en la carpeta del proyecto.

## 1. Levantar PostgreSQL (Docker)

Antes de arrancar el sistema, levantá la base de datos en segundo plano:

```bash
docker compose up -d postgres
```

**¿Por qué hay que levantarlo?**
El bot no guarda datos en archivos locales: toda la persistencia pasa por el servicio `store`, que necesita conectarse a PostgreSQL (puerto `5432`) para funcionar. Ahí se almacenan las cuentas de usuario, sesiones de acceso, la sesión vinculada de WhatsApp, la configuración de cada bot, contactos, historial, estilo entrenado y credenciales cifradas (API keys y tokens de Instagram). Sin este contenedor activo, `npm run dev` falla al intentar iniciar el `store`.

Se levanta solo `postgres` (y no el contenedor `store`) porque `npm run dev` ya ejecuta el `store` localmente en el puerto `4000`. Los datos quedan guardados en el volumen `pgdata` de Docker aunque reinicies o apagues el contenedor.

## 2. Levantar el sistema

En la primera terminal:

```bash
npm run dev
```

Esto levanta el store (puerto `4000`), el backend/API (puerto `3001`) y el panel web (http://localhost:5173).

## 3. Levantar ngrok

En la segunda terminal:

```bash
ngrok http 3001
```

Esto expone el backend con una URL pública HTTPS (necesaria para el webhook de Instagram).
