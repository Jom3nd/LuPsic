# Guia de Deployment - LuPsic

## 📋 Visão Geral

Este guia documenta o processo de implantação da plataforma LuPsic em ambiente de produção.

---

## 🚀 Deploy Manual com Docker

### 1. Preparação do Ambiente

```bash
# Verificar versões compatíveis
docker --version    # Deve ser 20.10+
docker compose version    # Deve ser 2.0+
ollama --version    # Instalar localmente
```

### 2. Clonar e Configurar

```bash
git clone <repository-url>
cd LuPsic

# Criar arquivo de ambiente
cp backend/.env.example backend/.env
cp frontend/mindful-assistant/.env.example frontend/mindful-assistant/.env 2>/dev/null || true
```

### 3. Configurar Variáveis

**backend/.env**
```env
DATABASE_URL="postgresql://luapsic:password@db:5432/luapsic_db?schema=public"
JWT_SECRET="gere_uma_chave_secreta_aqui_minimo_32_caracteres"
OLLAMA_URL="http://host.docker.internal:11434"
PORT=3000
```

**docker-compose.yml** (opcional para produção)
```yaml
# Criar docker-compose.override.yml para configurações de produção
```

### 4. Build e Deploy

```bash
# Build completo
docker-compose build --no-cache

# Subir serviços
docker-compose up -d

# Verificar status
docker-compose ps

# Verificar logs
docker-compose logs -f --tail=100
```

### 5. Verificação Final

```bash
# Health check Nginx
curl http://localhost/health

# Health check Backend
curl http://localhost:3000/health

# Verificar conexão com Banco
docker-compose exec db pg_isready -U luapsic -d luapsic_db

# Testar API
curl http://localhost/api/testes
```

---

## 🐳 Deploy com Docker Compose (Prod)

### Arquivo: docker-compose.prod.yml

```yaml
version: '3.9'

services:
  db:
    image: postgres:15-alpine
    restart: always
    environment:
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: ${POSTGRES_DB}
    volumes:
      - postgres_data:/var/lib/postgresql/data
    networks:
      - app-network

  nginx:
    build:
      context: docker-nginx
      dockerfile: Dockerfile
    restart: always
    ports:
      - "80:80"
      - "443:443"
    depends_on:
      backend:
        condition: service_healthy
    volumes:
      - ./docker-nginx/nginx.conf:/etc/nginx/conf.d/default.conf:ro
      - nginx_static_cache:/usr/share/nginx/html
    networks:
      - app-network

  backend:
    build:
      context: ./backend
      dockerfile: Dockerfile
    restart: always
    env_file:
      - .env.production
    environment:
      DATABASE_URL: ${DATABASE_URL}
      JWT_SECRET: ${JWT_SECRET}
      OLLAMA_URL: ${OLLAMA_URL}
      NODE_ENV: production
    depends_on:
      db:
        condition: service_healthy
    networks:
      - app-network

  frontend:
    build:
      context: ./frontend/mindful-assistant
    restart: always
    volumes:
      - nginx_static_cache:/usr/share/nginx/html
    networks:
      - app-network

volumes:
  postgres_data:
  nginx_static_cache:

networks:
  app-network:
    driver: bridge
```

### Deploy de Produção

```bash
# 1. Preparar arquivo .env.production
cp .env.example .env.production

# 2. Fazer deploy
docker-compose -f docker-compose.yml -f docker-compose.prod.yml up -d

# 3. Executar migrações (se não automático)
docker-compose -f docker-compose.yml -f docker-compose.prod.yml exec backend npx prisma migrate deploy

# 4. Gerar clientes
docker-compose -f docker-compose.yml -f docker-compose.prod.yml exec backend npx prisma generate
```

---

## 🌐 Configuração de Domínios (Multitenant)

### DNS Records

Para suporte a multitenant via subdomínios:

```
Tipo  | Nome                    | Valor
------|-------------------------|--------------------------------------------------
A     | lupsic.com              | IP_DO_SERVIDOR
A     | *.lupsic.com            | IP_DO_SERVIDOR
CNAME | api.lupsic.com          | lupsic.com
```

### Configuração do Nginx para Múltiplos Domínios

Edite `docker-nginx/nginx.conf`:

```nginx
server {
    listen 80;
    server_name lupsic.com *.lupsic.com;
    
    # Sua configuração aqui...
    
    # Tenant mapping via subdomínio
    set $tenant_subdomain $host;
    if ($tenant_subdomain ~ "^(.+)\.lupsic\.com$") {
        set $tenant_from_subdomain $1;
        proxy_set_header X-Tenant-ID $tenant_from_subdomain;
    }
}
```

---

## 🔒 Segurança em Produção

### Recomendações

1. **HTTPS**: Configure certbot/SSL
2. **Database**: Use senha forte e limite de conexão
3. **JWT**: Chave secreta mínima de 32 caracteres
4. **Firewall**: Restrinja portas (apenas 80, 443 expostas)

### Exemplo com Let's Encrypt

```bash
# Instalar certbot
docker run -it --rm -v /certbot:/etc/letsencrypt -v /certbot/scripts:/scripts certbot/certbot certonly --standalone -d lupsic.com -d www.lupsic.com

# Atualizar nginx.conf para SSL
# Adicionar bloco server { listen 443 ssl; ... }
```

---

## 📊 Monitoramento

### Métricas Básicas

```bash
# Uso de recursos
docker stats

# Espaço em disco
docker system df

# Logs do banco
docker-compose logs db

# Logs da aplicação
docker-compose logs backend | grep ERROR
```

### Health Checks

```bash
# Nginx
curl -I http://localhost/health

# Backend
curl http://localhost:3000/health

# Database
docker-compose exec db pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}
```

---

## 🔄 Atualizações

### Atualizar Imagem

```bash
# 1. Puxe novas versões
docker-compose pull

# 2. Rebuild
docker-compose build

# 3. Reinicie com zero downtime
docker-compose up -d

# 4. Limpeza
docker system prune -f
```

### Rollback

```bash
# Ver commits disponíveis
docker inspect psicologo-backend | grep Id

# Reverter para versão anterior
docker-compose down
# Ajustar tag da imagem
docker-compose up -d
```

---

## 🆘 Solução de Problemas

### Problemas Comuns

| Problema | Solução |
|----------|---------|
| `Error: connect ECONNREFUSED` | Verificar se serviços estão up: `docker-compose ps` |
| `Prisma migration error` | Verificar banco: `docker-compose exec db psql -U user -d db` |
| `Ollama connection failed` | Verificar OLLAMA_URL no .env |
| `Port already in use` | Parar serviços antigos: `docker-compose down` |
| `Memory limit exceeded` | Ajustar mem limit no docker-compose |

### Debug

```bash
# Executar shell no container
docker-compose exec backend sh

# Ver variáveis de ambiente
docker-compose exec backend env

# Logs em tempo real
docker-compose logs -f backend

# Recriar container
docker-compose up -d --no-build backend
```

---

## 📋 Checklist de Deploy

- [ ] Variáveis de ambiente configuradas
- [ ] Domínios apontando para o servidor
- [ ] Firewall configurado
- [ ] SSL/HTTPS habilitado
- [ ] Database migrado
- [ ] Usuários criados (se necessário)
- [ ] Health checks passando
- [ ] Backup configurado

---

*Documento atualizado: 2026-12-09*