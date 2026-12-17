import request from 'supertest';
import app from '../../app';
import prisma from '../../lib/prisma';
import bcrypt from 'bcrypt';

const TS = Date.now();
const SENHA = 'Senha@Test1!';
const ids: number[] = [];

jest.setTimeout(30000);

let masterId: number;
let masterUsername: string;
let profId: number;
let profUsername: string;
let prof2Id: number;
let pacId: number;
let pacUsername: string;

async function criar(nome: string, role: 'MASTER' | 'PROFISSIONAL' | 'PACIENTE', prefix: string) {
    const username = `${prefix}${TS}`;
    const usuario = await prisma.usuario.create({
        data: {
            nome,
            username,
            email: `${prefix.toLowerCase()}_${TS}@test.com`,
            senha: await bcrypt.hash(SENHA, 10),
            role,
        },
    });
    ids.push(usuario.id);
    return usuario;
}

async function loginAgent(identifier: string, senha: string, paciente = false) {
    const agent = request.agent(app);
    const res = await agent
        .post(paciente ? '/auth/login/paciente' : '/auth/login')
        .send({ identifier, senha });
    expect(res.status).toBe(200);
    return agent;
}

beforeAll(async () => {
    const master = await criar('Master Admin Test', 'MASTER', 'ADMMASTER');
    masterId = master.id;
    masterUsername = master.username;

    const prof = await criar(`Admin Target ${TS}`, 'PROFISSIONAL', 'ADMTARGET');
    profId = prof.id;
    profUsername = prof.username;

    const prof2 = await criar('Admin Target Dois', 'PROFISSIONAL', 'ADMTARGET2');
    prof2Id = prof2.id;

    const pac = await criar('Admin Paciente', 'PACIENTE', 'ADMPAC');
    pacId = pac.id;
    pacUsername = pac.username;
});

afterAll(async () => {
    for (const id of ids) {
        await prisma.refreshToken.deleteMany({ where: { usuarioId: id } });
        await prisma.paciente.deleteMany({ where: { usuarioId: id } });
        await prisma.usuario.deleteMany({ where: { id } });
    }
});

describe('Admin de perfis (MASTER)', () => {
    it('busca usuários por nome, ID, e-mail e username', async () => {
        const agent = await loginAgent(masterUsername, SENHA);

        const porNome = await agent.get('/usuario/admin').query({ q: `Admin Target ${TS}` });
        expect(porNome.status).toBe(200);
        expect(porNome.body.map((u: any) => u.id)).toContain(profId);

        const porId = await agent.get('/usuario/admin').query({ q: String(profId) });
        expect(porId.status).toBe(200);
        expect(porId.body.some((u: any) => u.id === profId)).toBe(true);

        const porEmail = await agent.get('/usuario/admin').query({ q: `admtarget_${TS}@test.com` });
        expect(porEmail.status).toBe(200);
        expect(porEmail.body.some((u: any) => u.id === profId)).toBe(true);

        const porUsername = await agent.get('/usuario/admin').query({ q: profUsername.toLowerCase() });
        expect(porUsername.status).toBe(200);
        expect(porUsername.body.some((u: any) => u.id === profId)).toBe(true);
    });

    it('bloqueia usuário não-MASTER no endpoint admin', async () => {
        const agent = await loginAgent(profUsername, SENHA);
        const res = await agent.get('/usuario/admin');
        expect(res.status).toBe(403);
    });

    it('permite ao MASTER alterar username e rejeita duplicado', async () => {
        const agent = await loginAgent(masterUsername, SENHA);

        const res = await agent
            .patch(`/usuario/admin/${profId}`)
            .send({ username: 'joao.teste' });
        expect(res.status).toBe(200);
        expect(res.body.username).toBe('JOAOTESTE');

        const dup = await agent
            .patch(`/usuario/admin/${prof2Id}`)
            .send({ username: 'joao.teste' });
        expect(dup.status).toBe(400);
        expect(dup.body.error).toMatch(/já cadastrado|cadastrado/i);

        expect(prof2Id).toBeGreaterThan(0);
    });

    it('redefine senha com troca obrigatória e libera após alteração', async () => {
        const masterAgent = await loginAgent(masterUsername, SENHA);

        const patch = await masterAgent
            .patch(`/usuario/admin/${pacId}`)
            .send({ senha: 'Temp@1234', deveAlterarSenha: true });
        expect(patch.status).toBe(200);
        expect(patch.body.deveAlterarSenha).toBe(true);

        const pacAgent = request.agent(app);
        const loginTemp = await pacAgent
            .post('/auth/login/paciente')
            .send({ identifier: pacUsername, senha: 'Temp@1234' });
        expect(loginTemp.status).toBe(200);
        expect(loginTemp.body.user.deveAlterarSenha).toBe(true);

        const bloqueado = await pacAgent.get('/paciente');
        expect(bloqueado.status).toBe(403);
        expect(bloqueado.body.error).toContain('Alteração de senha obrigatória');

        const troca = await pacAgent
            .post('/auth/alterar-senha')
            .send({ senhaAtual: 'Temp@1234', novaSenha: 'Nova@Senha123' });
        expect(troca.status).toBe(200);

        const loginAntigo = await request(app)
            .post('/auth/login/paciente')
            .send({ identifier: pacUsername, senha: 'Temp@1234' });
        expect(loginAntigo.status).toBe(400);

        const pacAgent2 = await loginAgent(pacUsername, 'Nova@Senha123', true);
        const loginNovo = await pacAgent2
            .post('/auth/login/paciente')
            .send({ identifier: pacUsername, senha: 'Nova@Senha123' });
        expect(loginNovo.status).toBe(200);
        expect(loginNovo.body.user.deveAlterarSenha).toBe(false);

        const aposTroca = await pacAgent2.get('/paciente');
        expect(aposTroca.status).not.toBe(403);
    });

    it('rejeita senha fraca e username inválido na atualização admin', async () => {
        const agent = await loginAgent(masterUsername, SENHA);

        const senhaFraca = await agent
            .patch(`/usuario/admin/${profId}`)
            .send({ senha: 'fraca' });
        expect(senhaFraca.status).toBe(400);

        const usernameInvalido = await agent
            .patch(`/usuario/admin/${profId}`)
            .send({ username: 'ab' });
        expect(usernameInvalido.status).toBe(400);

        expect(masterId).toBeGreaterThan(0);
    });
});
