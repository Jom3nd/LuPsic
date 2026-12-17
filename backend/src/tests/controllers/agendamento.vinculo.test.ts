import request from 'supertest';
import bcrypt from 'bcrypt';

jest.mock('../../auth/auth.middleware', () => ({
    autenticarToken: (req: any, _res: any, next: any) => {
        req.user = mockUser;
        next();
    },
    requireMaster: (_req: any, _res: any, next: any) => next(),
}));

import app from '../../app';
import prisma from '../../lib/prisma';

const TS = Date.now();

let mockUser: { id: number; role: string; email: string } = { id: 0, role: 'PACIENTE', email: '' };

let profissionalId: number;
let pacienteUsuarioId: number;
let pacienteId: number;
let paciente2UsuarioId: number;
let paciente2Id: number;
let salaId: number;

function buildISO(hour: number): string {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    d.setHours(hour, 0, 0, 0);
    return d.toISOString();
}

beforeAll(async () => {
    const hash = await bcrypt.hash('Senha@Test1!', 10);

    const prof = await prisma.usuario.create({
        data: { nome: 'Prof Vinc Test', username: `VINCPROF${TS}`, email: `vinc_prof_${TS}@lupsitest.com`, senha: hash, role: 'PROFISSIONAL' }
    });
    profissionalId = prof.id;

    const pacUsr = await prisma.usuario.create({
        data: { nome: 'Pac Vinc Test', username: `VINCPAC${TS}`, email: `vinc_pac_${TS}@lupsitest.com`, senha: hash, role: 'PACIENTE' }
    });
    pacienteUsuarioId = pacUsr.id;
    const pac = await prisma.paciente.create({ data: { idade: 30, usuarioId: pacUsr.id } });
    pacienteId = pac.id;

    const pac2Usr = await prisma.usuario.create({
        data: { nome: 'Pac2 Vinc Test', username: `VINCPAC2${TS}`, email: `vinc_pac2_${TS}@lupsitest.com`, senha: hash, role: 'PACIENTE' }
    });
    paciente2UsuarioId = pac2Usr.id;
    const pac2 = await prisma.paciente.create({ data: { idade: 25, usuarioId: pac2Usr.id } });
    paciente2Id = pac2.id;

    const sala = await prisma.sala.create({
        data: { id: 9998, nome: `Sala Vinc ${TS}`, numeroDaSala: 9998 }
    });
    salaId = sala.id;
}, 30000);

afterAll(async () => {
    await prisma.agendamento.deleteMany({ where: { OR: [{ pacienteId }, { pacienteId: paciente2Id }, { usuarioId: profissionalId }] } });
    await prisma.paciente.deleteMany({ where: { id: { in: [pacienteId, paciente2Id] } } });
    await prisma.usuario.deleteMany({ where: { id: { in: [pacienteUsuarioId, paciente2UsuarioId, profissionalId] } } });
    if (salaId) await prisma.sala.deleteMany({ where: { id: salaId } });
}, 30000);

describe('Agendamento — vínculo paciente ↔ profissional', () => {
    it('POST /agendamentos associa o paciente ao profissional escolhido', async () => {
        mockUser = { id: pacienteUsuarioId, role: 'PACIENTE', email: `vinc_pac_${TS}@lupsitest.com` };

        const criar = await request(app).post('/agendamentos').send({
            dataHoraInicio: buildISO(10),
            dataHoraFim: buildISO(11),
            usuarioId: profissionalId,
            salaId,
        });
        expect(criar.status).toBe(201);

        mockUser = { id: profissionalId, role: 'PROFISSIONAL', email: `vinc_prof_${TS}@lupsitest.com` };
        const res = await request(app).get('/paciente');
        expect(res.status).toBe(200);
        expect(res.body.map((p: any) => p.id)).toContain(pacienteId);
    }, 15000);

    it('PATCH /agendamentos/:id/status CONFIRMADO associa o paciente ao profissional', async () => {
        const ag = await prisma.agendamento.create({
            data: {
                dataHoraInicio: new Date(buildISO(12)),
                dataHoraFim: new Date(buildISO(13)),
                usuarioId: profissionalId,
                pacienteId: paciente2Id,
                salaId,
            }
        });

        mockUser = { id: profissionalId, role: 'FUNCIONARIO', email: `vinc_prof_${TS}@lupsitest.com` };
        const patch = await request(app).patch(`/agendamentos/${ag.id}/status`).send({ status: 'CONFIRMADO' });
        expect(patch.status).toBe(200);

        mockUser = { id: profissionalId, role: 'PROFISSIONAL', email: `vinc_prof_${TS}@lupsitest.com` };
        const res = await request(app).get('/paciente');
        expect(res.status).toBe(200);
        expect(res.body.map((p: any) => p.id)).toContain(paciente2Id);
    }, 15000);
});
