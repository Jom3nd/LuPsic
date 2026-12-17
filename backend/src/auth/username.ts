import prisma from '../lib/prisma';

interface UsernameDb {
  usuario: {
    findMany(args: {
      where: { username: { startsWith: string } };
      select: { username: true };
    }): Promise<Array<{ username: string | null }>>;
  };
}

const PARTICULAS = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E']);

export function normalizarUsername(valor: string): string {
  return valor
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function gerarUsernameBase(nome: string): string {
  const tokens = nome
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);

  const semParticulas = tokens.filter((token) => !PARTICULAS.has(token));
  const relevantes = semParticulas.length > 0 ? semParticulas : tokens;

  if (relevantes.length === 0) return 'USUARIO';
  if (relevantes.length === 1) return relevantes[0];

  const iniciais = relevantes.slice(0, -1).map((token) => token[0]).join('');
  return `${iniciais}${relevantes[relevantes.length - 1]}`;
}

export function gerarUsernameComSufixo(base: string, sufixo: number): string {
  return sufixo <= 1 ? base : `${base}${sufixo}`;
}

export async function gerarUsernameUnico(nome: string, db: UsernameDb = prisma as unknown as UsernameDb): Promise<string> {
  const base = gerarUsernameBase(nome);
  const existentes = await db.usuario.findMany({
    where: { username: { startsWith: base } },
    select: { username: true },
  });
  const usados = new Set(existentes.map((item) => item.username).filter(Boolean));

  let sufixo = 1;
  let candidato = gerarUsernameComSufixo(base, sufixo);
  while (usados.has(candidato)) {
    sufixo += 1;
    candidato = gerarUsernameComSufixo(base, sufixo);
  }
  return candidato;
}
