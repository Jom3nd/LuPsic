# ================================================================
# Multi-stage Dockerfile para LuPsic Backend
# ================================================================

# ---------- ESTÁGIO 1: Build ----------
FROM node:20-alpine AS build-stage

# Instalar dependências do sistema necessárias para bcrypt/node-gyp
RUN apk add --no-cache python3 make g++ libc6-compat

WORKDIR /app

# Copiar apenas package.json para instalar dependências primeiro (cache eficiente)
COPY package*.json ./

# Instalar TODAS as dependências (incluindo dev) para compilar bcrypt via node-gyp.
# --legacy-peer-deps mantém o build compatível com ts-jest 29, que declara
# Jest 29 como peer, enquanto o projeto usa Jest 30.
RUN npm ci --legacy-peer-deps

COPY prisma ./prisma/
COPY prisma.config.ts ./

# Gerar o cliente Prisma
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" npx prisma generate

# Copiar fonte e construir o TypeScript
COPY . .
RUN npm run build

# ---------- ESTÁGIO 2: Production ----------
FROM node:20-alpine AS production-stage

# Instalar apenas o necessário para executar (Python lê CSV/XLSX)
RUN apk add --no-cache libc6-compat python3 py3-pandas py3-openpyxl

WORKDIR /app

# Definir variável de ambiente de produção
ENV NODE_ENV=production
ENV PORT=3000

# Copiar node_modules do estágio build (já contém bcrypt compilado)
# E copiar dist e prisma
COPY --from=build-stage /app/node_modules ./node_modules
COPY --from=build-stage /app/dist ./dist
COPY --from=build-stage /app/prisma ./prisma
COPY --from=build-stage /app/prisma.config.ts ./prisma.config.ts
COPY --from=build-stage /app/scripts ./scripts

# Não rodar npm install novamente - node_modules já está pronto com bcrypt compilado

# Expor porta
EXPOSE 3000

# Executar migrações e iniciar o servidor
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && node dist/src/server.js"]