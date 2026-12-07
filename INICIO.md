# Inicio rápido

Necesitás dos terminales abiertas en la carpeta del proyecto.

## 1. Levantar el sistema

En la primera terminal:

```bash
npm run dev
```

Esto levanta el store (puerto `4000`), el backend/API (puerto `3001`) y el panel web (http://localhost:5173).

## 2. Levantar ngrok

En la segunda terminal:

```bash
ngrok http 3001
```

Esto expone el backend con una URL pública HTTPS (necesaria para el webhook de Instagram).
