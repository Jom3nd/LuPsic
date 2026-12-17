import { gerarUsernameBase, gerarUsernameComSufixo } from '../auth/username';

describe('gerarUsernameBase', () => {
  it('gera iniciais mais o último sobrenome', () => {
    expect(gerarUsernameBase('João Guilherme Mendes Cruz dos Santos')).toBe('JGMCSANTOS');
  });

  it('remove acentos e partículas', () => {
    expect(gerarUsernameBase('  Ana de Souza ')).toBe('ASOUZA');
  });

  it('mantém nome único completo', () => {
    expect(gerarUsernameBase('João')).toBe('JOAO');
  });

  it('usa fallback para entrada sem letras ou números', () => {
    expect(gerarUsernameBase('!!!')).toBe('USUARIO');
  });
});

describe('gerarUsernameComSufixo', () => {
  it('não adiciona sufixo no primeiro candidato', () => {
    expect(gerarUsernameComSufixo('JGMCSANTOS', 1)).toBe('JGMCSANTOS');
  });

  it('adiciona sufixo numérico em colisões', () => {
    expect(gerarUsernameComSufixo('JGMCSANTOS', 2)).toBe('JGMCSANTOS2');
  });
});
