# Bot + panel. El panel se compila en una etapa aparte; en la imagen final no queda nada en disco que importe:
# todo lo persistente vive en el servicio de persistencia (services/store).
FROM node:24-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web ./
RUN npm run build

FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY src ./src
COPY --from=web /web/dist ./web/dist
USER node
EXPOSE 3001
CMD ["node", "src/server.js"]
