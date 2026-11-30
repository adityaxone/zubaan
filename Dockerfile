# Zubaan prototype: one small Node container. No build step.
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production PORT=3000 ZUBAAN_DATA=/app/data

# Dependencies first, so code changes don't reinstall them
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server.js ./
COPY lib ./lib
COPY public ./public

# Deals, voice clips and the audit log live here: mount a volume to keep them
RUN mkdir -p /app/data && chown -R node:node /app/data
VOLUME ["/app/data"]
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://localhost:3000/api/admin/state').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
