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

# Instalar TODAS as dependências (incluindo dev) para compilar bcrypt via node-gyp
RUN npm install

COPY prisma ./prisma/

# Gerar o cliente Prisma
RUN npx prisma generate

# Copiar fonte e construir o TypeScript
COPY . .
RUN npm run build

# ---------- ESTÁGIO 2: Production ----------
FROM node:20-alpine AS production-stage

# Instalar apenas o necessário para executar
RUN apk add --no-cache libc6-compat

WORKDIR /app

# Definir variável de ambiente de produção
ENV NODE_ENV=production
ENV PORT=3000

# Copiar node_modules do estágio build (já contém bcrypt compilado)
# E copiar dist e prisma
COPY --from=build-stage /app/node_modules ./node_modules
COPY --from=build-stage /app/dist ./dist
COPY --from=build-stage /app/prisma ./prisma

# Não rodar npm install novamente - node_modules já está pronto com bcrypt compilado

# Expor porta
EXPOSE 3000

# Executar migrações e iniciar o servidor
CMD ["sh", "-c", "npx prisma migrate deploy && npm start"]