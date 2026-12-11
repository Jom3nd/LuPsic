-- Script para criar usuário amster no Supabase
-- Executar no SQL Editor do Supabase
--
-- Como usar:
-- 1. Gere o hash da senha com: npm run hash-password -- "123456"
-- 2. Substitua {{BCRYPT_HASH}} pelo hash gerado
-- 3. Execute o script

-- Primeiro, verificar se o usuário já existe
SELECT * FROM "Usuario" WHERE email = 'amster@gmail.com';

-- Criar o usuário AMSTER (MASTER)
-- Substitua {{BCRYPT_HASH}} pelo hash gerado acima
INSERT INTO "Usuario" (email, nome, senha, "role")
VALUES (
    'amster@gmail.com',
    'Amster Usuário',
    '{{Bcrypt_HASH}}',
    'MASTER'
)
ON CONFLICT (email)
DO UPDATE SET
    nome = 'Amster Usuário',
    "role" = 'MASTER';

-- Verificar
SELECT id, email, nome, "role" FROM "Usuario" WHERE email = 'amster@gmail.com';

-- NOTA: Para gerar o hash da senha, execute:
-- node -e "const bcrypt = require('bcrypt'); bcrypt.hash('123456', 10).then(console.log)"