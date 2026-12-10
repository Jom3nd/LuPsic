# LuPsic - Sistema de Gestão Clínica com IA

> **Status**: Em desenvolvimento ativo

O **LuPsic** é uma plataforma robusta desenvolvida para otimizar o fluxo de trabalho de psicólogos e profissionais de saúde mental. O sistema combina gestão de pacientes e sessões com o poder da Inteligência Artificial local para geração de insights clínicos, garantindo a privacidade total dos dados.

---

## 🚀 Principais Funcionalidades

### Gestão Clínica (CRUD)
- **Painel de Pacientes**: Cadastro completo e histórico de prontuários.
- **Agendamento Inteligente**: Organização de sessões com interpretação de datas em linguagem natural.
- **Isolamento de Dados**: Arquitetura multi-usuário onde cada profissional possui seu ambiente isolado e seguro.

### Inteligência Artificial Local (Ollama)
- **Resumos Clínicos**: Geração automática de resumos a partir de notas de sessões.
- **Análise de Sentimento**: Identificação de padrões emocionais no discurso do paciente.
- **Planos Terapêuticos**: Sugestões de abordagens baseadas em evidências.
- **Chat Clínico**: Assistente inteligente para suporte em diagnósticos e técnicas terapêuticas.

---

## 🏗️ Arquitetura

### Stack Tecnológica

| Camada | Tecnologia |
|--------|------------|
| **Backend** | Node.js 20, Express, TypeScript |
| **Frontend** | React 18, Vite, TypeScript, Tailwind CSS |
| **Database** | PostgreSQL 15, Prisma ORM |
| **IA** | Ollama, Qwen3:4b |
| **Infra** | Docker, Nginx, Docker Compose |

### Infraestrutura

```mermaid
graph LR
    A[Nginx Proxy] --> B[Backend API]
    B --> C[PostgreSQL]
    A --> D[Frontend]
    B --> E[Ollama - Local AI]
```

---

## 📦 Deploy com Docker

### Pré-requisitos

- Docker Engine 20.10+
- Docker Compose 2.0+
- Ollama (instalado localmente ou remotamente)

### Instalação Rápida

```bash
# 1. Clone o repositório
git clone <repository-url>
cd LuPsic

# 2. Configure as variáveis de ambiente
cp backend/.env.example backend/.env
# Editar backend/.env com suas credenciais

# 3. Inicie os serviços
docker-compose up -d --build

# 4. Execute as migrações (automático via Dockerfile)
# As migrações rodam automaticamente no startup

# 5. Acesse a plataforma
# Frontend: http://localhost
# API: http://localhost/api
```

### Serviços

| Serviço | Porta | Descrição |
|---------|-------|-----------|
| `nginx` | 80, 443 | Proxy reverso com headers de segurança |
| `backend` | 3000 | API REST com IA integrada |
| `db` | 5432 | Banco de dados PostgreSQL |
| `frontend` | - | UI React servida pelo Nginx |

---

## 🔧 Configuração

### Variáveis de Ambiente

```bash
# .env (backend)
DATABASE_URL="postgresql://user:password@db:5432/psicologo_db?schema=public"
JWT_SECRET="sua_chave_secreta_aqui"
OLLAMA_URL="http://host.docker.internal:11434"
PORT=3000

# Postgres
POSTGRES_USER=user
POSTGRES_PASSWORD=password
POSTGRES_DB=psicologo_db
```

### Variáveis do Docker Compose

```bash
# docker-compose.override.yml (para desenvolvimento)
environment:
  - NODE_ENV=development
  - DATABASE_URL=postgresql://user:password@localhost:5432/psicologo_db?schema=public
```

---

## 🛡️ Segurança

### Headers de Segurança (Nginx)

O Nginx está configurado com os seguintes headers:

- `X-Frame-Options: DENY` - Previne clickjacking
- `X-Content-Type-Options: nosniff` - Previne MIME sniffing
- `X-XSS-Protection: 1; mode=block` - Proteção contra XSS
- `Referrer-Policy: strict-origin-when-cross-origin` - Controle de referrer
- `Permissions-Policy` - Restrição de APIs sensíveis

### Multitenant Support

A plataforma suporta multitenancy via:
- **Header**: `X-Tenant-ID: <tenant-id>`
- **Subdomínio**: `clinica.lupsic.com`
- **Path-based**: em desenvolvimento

---

## 🧪 Testes

```bash
# Executar todos os testes
npm test --prefix backend

# Testes específicos da IA
npm test --prefix backend -- backend/src/tests/ai.service.test.ts
npm test --prefix backend -- backend/src/tests/controllers/ai.controller.test.ts
```

### Cobertura de Código

- Backend: 85%+ (IA e Controllers)
- Frontend: em andamento

---

## 📊 Monitoramento

### Health Checks

- **Nginx**: `http://localhost/health`
- **Backend**: `http://localhost:3000/health`
- **Database**: via Docker healthcheck

### Logs

```bash
# Logs de todos os serviços
docker-compose logs -f

# Logs de serviço específico
docker-compose logs -f nginx
docker-compose logs -f backend
```

---

## 🔄 Atualizações

```bash
# Atualizar imagens
docker-compose pull

# Reconstruir e reiniciar
docker-compose up -d --build

# Limpar caches
docker system prune -f
```

---

## 📚 Documentação

- [Plano de Implementação da IA](docs/superpowers/plans/2026-12-09-ai-testing-coverage.md)
- [Plano de Refactoring Docker/Nginx](docs/superpowers/plans/2026-12-09-multitenant-nginx-refactor.md)

---

## 🤝 Contribuição

1. Fork do projeto
2. Crie uma branch para sua feature (`git checkout -b feature/amazing-feature`)
3. Commit suas mudanças (`git commit -m 'Add amazing feature'`)
4. Push para a branch (`git push origin feature/amazing-feature`)
5. Abra um Pull Request

---

## 📄 Licença

Este projeto está licenciado sob termos de uso interno para fins clínicos e educacionais.

---

*Gerado com [Claude Code](https://claude.com/claude-code) por Jom3nd*