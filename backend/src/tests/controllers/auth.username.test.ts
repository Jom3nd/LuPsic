import request from 'supertest';
import app from '../../app';
import prisma from '../../lib/prisma';
import bcrypt from 'bcrypt';
import { gerarUsernameBase } from '../../auth/username';

const TS = Date.now();
const SENHA = 'Senha@Test1!';
const NOME = `Joana Silva${TS}`;
const BASE = gerarUsernameBase(NOME);
const criados: number[] = [];
let pacienteUsuarioId = 0;
let pacienteUsername = '';
let profissionalUsername = '';

beforeAll(async () => {
    const res1 = await request(app)
        .post('/auth/registrar/paciente')
        .send({ nome: NOME, email: `joana1_${TS}@test.com`, senha: SENHA, idade: 30 });
    pacienteUsuarioId = res1.body.paciente?.usuarioId;
    pacienteUsername = res1.body.paciente?.username;
    if (pacienteUsuarioId) criados.push(pacienteUsuarioId);

    const hash = await bcrypt.hash(SENHA, 10);
    profissionalUsername = `PROFUSER${TS}`;
    const prof = await prisma.usuario.create({
        data: {
            nome: 'Profissional Username',
            username: profissionalUsername,
            email: `profuser_${TS}@test.com`,
            senha: hash,
            role: 'PROFISSIONAL',
        },
    });
    criados.push(prof.id);
});

afterAll(async () => {
    for (const id of criados) {
        await prisma.refreshToken.deleteMany({ where: { usuarioId: id } });
        await prisma.paciente.deleteMany({ where: { usuarioId: id } });
        await prisma.usuario.deleteMany({ where: { id } });
    }
});

describe('Registro gera username', () => {
    it('gera username base a partir do nome e sufixo em homônimos', async () => {
        expect(pacienteUsuarioId).toBeTruthy();
        expect(pacienteUsername).toBe(BASE);

        const res2 = await request(app)
            .post('/auth/registrar/paciente')
            .send({ nome: NOME, email: `joana2_${TS}@test.com`, senha: SENHA, idade: 30 });

        expect(res2.status).toBe(201);
        expect(res2.body.paciente.username).toBe(`${BASE}2`);
        criados.push(res2.body.paciente.usuarioId);
    });
});

describe('Login por e-mail ou username', () => {
    it('permite login de profissional por username (case-insensitive) e por e-mail', async () => {
        const porUsername = await request(app)
            .post('/auth/login')
            .send({ identifier: profissionalUsername.toLowerCase(), senha: SENHA });
        expect(porUsername.status).toBe(200);
        expect(porUsername.body.user.username).toBe(profissionalUsername);

        const porEmail = await request(app)
            .post('/auth/login')
            .send({ email: `profuser_${TS}@test.com`, senha: SENHA });
        expect(porEmail.status).toBe(200);
        expect(porEmail.body.user.username).toBe(profissionalUsername);
    });

    it('permite login de paciente por username e mantém login por e-mail', async () => {
        const porUsername = await request(app)
            .post('/auth/login/paciente')
            .send({ identifier: pacienteUsername.toLowerCase(), senha: SENHA });
        expect(porUsername.status).toBe(200);
        expect(porUsername.body.user.username).toBe(pacienteUsername);

        const porEmail = await request(app)
            .post('/auth/login/paciente')
            .send({ email: `joana1_${TS}@test.com`, senha: SENHA });
        expect(porEmail.status).toBe(200);
        expect(porEmail.body.user.username).toBe(pacienteUsername);
    });

    it('bloqueia paciente no endpoint de login profissional mesmo via username', async () => {
        const res = await request(app)
            .post('/auth/login')
            .send({ identifier: pacienteUsername, senha: SENHA });
        expect(res.status).toBe(400);
    });
});
