# Imagens da app e do worker para o servidor do comgo (deploy/comgo/docker-compose.yml), como as da yourbox-next:
# compila no próprio servidor, a partir do código do git; a configuração vem do compose. A última etapa (a app) é a
# imagem por omissão; o worker (sincronização e vigia) é a etapa "worker" (build: { target: worker }).

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && npm run worker:build

# O worker (worker/index.ts): um só ficheiro, mais as dependências de produção.
FROM node:22-alpine AS worker
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY --from=build /app/.worker ./.worker
USER node
CMD ["node", "--enable-source-maps", ".worker/worker.mjs"]

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3400
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
# O output standalone não leva a pasta public/: copia-se à mão.
COPY --from=build /app/public ./public
USER node
EXPOSE 3400
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3400/api/saude').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
