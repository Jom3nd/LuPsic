import rateLimit from 'express-rate-limit';

function isRateLimitDisabled(): boolean {
    return process.env.NODE_ENV !== 'production';
}

/**
 * Rate limiter para endpoints de autenticação
 * Máximo 5 tentativas por 15 minutos
 */
export const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutos
    max: 5, // máximo 5 tentativas
    message: 'Muitas tentativas de login. Tente novamente em 15 minutos.',
    skip: isRateLimitDisabled
});

/**
 * Rate limiter geral para a aplicação
 * Máximo 100 requisições por minuto
 */
export const generalLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minuto
    max: 100, // máximo 100 requisições
    message: 'Muitas requisições. Tente novamente mais tarde.',
    skip: isRateLimitDisabled
});

export const googleSheetsLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    message: { error: 'Muitas requisições para a integração Google Sheets. Tente novamente em instantes.' },
    skip: isRateLimitDisabled
});

export const googleSheetsSyncLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 10,
    message: { error: 'Muitas sincronizações em pouco tempo. Aguarde antes de tentar novamente.' },
    skip: isRateLimitDisabled
});

export const googleSheetsOAuthLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: { error: 'Muitas tentativas de conexão Google. Tente novamente mais tarde.' },
    skip: isRateLimitDisabled
});

export const planilhasLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    message: { error: 'Muitas requisições de planilhas. Tente novamente em instantes.' },
    skip: isRateLimitDisabled
});
