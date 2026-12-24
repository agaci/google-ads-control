# Imagem da app para o servidor do comgo (deploy/comgo/docker-compose.yml), como a da yourbox-next: compila no próprio
# servidor, a partir do código do git; a configuração vem do compose. Na fase 1 junta-se a etapa "worker"
# (sincronização e alertas), com a mesma imagem e outro comando.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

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
