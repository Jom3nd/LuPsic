import { Request, Response, NextFunction } from 'express';

/**
 * Interface para tenant info no request
 */
declare global {
  namespace Express {
    interface Request {
      tenantId?: string;
      tenant?: TenantInfo;
    }
  }
}

/**
 * Informações do tenant
 */
export interface TenantInfo {
  id: string;
  name?: string;
  subdomain?: string;
}

/**
 * Middleware de resolução de tenant
 * Resolve o tenant a partir de:
 * 1. Subdomínio (ex: clinica1.lupsic.com -> clinica1)
 * 2. Header X-Tenant-ID
 * 3. Default tenant (para ambientes de desenvolvimento)
 */
export function tenantResolver(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  let tenantId: string | undefined;
  let tenantInfo: TenantInfo | undefined;

  // Prioridade 1: Header X-Tenant-ID (para testes e APIs)
  const headerTenantId = req.headers['x-tenant-id'] as string | undefined;
  if (headerTenantId && headerTenantId.trim() !== '') {
    tenantId = headerTenantId.trim();
  }

  // Prioridade 2: Subdomínio (ex: clinica1.lupsic.com)
  const host = req.headers['host'] || '';
  const match = host.match(/^(.+)\.lupsic\.com$/);
  if (match && match[1] !== 'www' && !tenantId) {
    tenantId = match[1];
    tenantInfo = {
      id: tenantId,
      subdomain: tenantId,
    };
  }

  // Prioridade 3: Default tenant (ambiente development ou master)
  if (!tenantId) {
    tenantId = process.env.DEFAULT_TENANT_ID || 'default';
  }

  // Validação básica do tenantId
  if (!isValidTenantId(tenantId)) {
    res.status(400).json({
      error: 'Invalid tenant identifier',
      message: 'O tenantId fornecido é inválido. Use apenas caracteres alfanuméricos, hífens e underscores.',
    });
    return;
  }

  // Adicionar tenant ao request
  req.tenantId = tenantId;
  req.tenant = tenantInfo || { id: tenantId };

  // Log para debugging (em produção, usar logger apropriado)
  if (process.env.NODE_ENV === 'development') {
    console.log(`[Tenant] Resolved tenantId: ${tenantId} for host: ${host}`);
  }

  next();
}

/**
 * Middleware de validação de tenant
 * Garante que o tenant está autenticado antes de processar a requisição
 */
export function requireTenant(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.tenantId) {
    res.status(500).json({
      error: 'Tenant not resolved',
      message: 'O middleware de resolução de tenant não foi aplicado.',
    });
    return;
  }
  next();
}

/**
 * Valida o formato do tenantId
 * @param tenantId - O tenantId a ser validado
 * @returns true se válido, false caso contrário
 */
function isValidTenantId(tenantId: string): boolean {
  // TenantId deve conter apenas: letras, números, hífens e underscores
  const tenantIdPattern = /^[a-zA-Z0-9_-]+$/;
  return tenantIdPattern.test(tenantId) && tenantId.length <= 64;
}

/**
 * Middleware para validar que o recurso pertence ao tenant correto
 * Usado para validação adicional em endpoints sensíveis
 */
export function validateTenantOwnership(
  resourceTenantIdField: string = 'tenantId'
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const resource = req.body;
    if (resource && typeof resource === 'object') {
      const resourceTenantId = resource[resourceTenantIdField];
      if (resourceTenantId && resourceTenantId !== req.tenantId) {
        res.status(403).json({
          error: 'Tenant access denied',
          message: 'Este recurso pertence a outro tenant.',
        });
        return;
      }
    }
    next();
  };
}

/**
 * Helper para extrair tenantId de diferentes formatos
 */
export function extractTenantId(req: Request): string | null {
  return req.tenantId || null;
}

export default tenantResolver;