import request from 'supertest';
import app from '../../app';
import prisma from '../../lib/prisma';
import { gerarUsernameBase } from '../../auth/username';

const TS = Date.now();
const SENHA = 'Senha@Test1!';
const criados: number[] = [];

afterAll(async () => {
    for (const id of criados) {
        await prisma.refreshToken.deleteMany({ where: { usuarioId: id } });
        await prisma.paciente.deleteMany({ where: { usuarioId: id } });
        await prisma.usuario.deleteMany({ where: { id } });
    }
});

describe('Registro gera username', () => {
    it('gera username base a partir do nome e sufixo em homônimos', async () => {
        const nome = `Joana Silva${TS}`;
        const base = gerarUsernameBase(nome);

        const res1 = await request(app)
            .post('/auth/registrar/paciente')
            .send({ nome, email: `joana1_${TS}@test.com`, senha: SENHA, idade: 30 });

        expect(res1.status).toBe(201);
        expect(res1.body.paciente.username).toBe(base);
        criados.push(res1.body.paciente.usuarioId);

        const res2 = await request(app)
            .post('/auth/registrar/paciente')
            .send({ nome, email: `joana2_${TS}@test.com`, senha: SENHA, idade: 30 });

        expect(res2.status).toBe(201);
        expect(res2.body.paciente.username).toBe(`${base}2`);
        criados.push(res2.body.paciente.usuarioId);
    });
});
