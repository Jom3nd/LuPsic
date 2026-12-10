import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { getTenantContext } from './tenant-context';

declare global {
  namespace Express {
    interface Request {
      tenantId?: string;
    }
  }
}

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
});

const adapter = new PrismaPg(pool);

const basePrisma = new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
});

const tenantModels = new Set([
    'Usuario',
    'Paciente',
    'Sessao',
    'Agendamento',
    'Sala',
    'IAResponse',
]);

type QueryArgs = Record<string, unknown>;

function isRecord(value: unknown): value is QueryArgs {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function addTenantToWhere(args: QueryArgs, tenantId: string): QueryArgs {
    const where = isRecord(args.where) ? args.where : {};
    return {
        ...args,
        where: {
            ...where,
            tenantId,
        },
    };
}

function addTenantToCreate(args: QueryArgs, tenantId: string): QueryArgs {
    const data = isRecord(args.data) ? args.data : {};
    return {
        ...args,
        data: {
            ...data,
            tenantId,
        },
    };
}

function addTenantToCreateMany(args: QueryArgs, tenantId: string): QueryArgs {
    if (Array.isArray(args.data)) {
        return {
            ...args,
            data: args.data.map(item => isRecord(item) ? { ...item, tenantId } : item),
        };
    }

    return addTenantToCreate(args, tenantId);
}

function applyTenantScope(operation: string, args: QueryArgs, tenantId: string): QueryArgs {
    switch (operation) {
        case 'create':
            return addTenantToCreate(args, tenantId);
        case 'createMany':
            return addTenantToCreateMany(args, tenantId);
        case 'upsert': {
            const scopedArgs = addTenantToWhere(args, tenantId);
            const create = isRecord(args.create) ? args.create : {};
            return {
                ...scopedArgs,
                create: {
                    ...create,
                    tenantId,
                },
            };
        }
        case 'findUnique':
        case 'findUniqueOrThrow':
        case 'findFirst':
        case 'findFirstOrThrow':
        case 'findMany':
        case 'count':
        case 'aggregate':
        case 'groupBy':
        case 'update':
        case 'updateMany':
        case 'delete':
        case 'deleteMany':
            return addTenantToWhere(args, tenantId);
        default:
            return args;
    }
}

const prisma = basePrisma.$extends({
    query: {
        $allModels: {
            async $allOperations({ model, operation, args, query }) {
                const tenantId = getTenantContext();
                if (!tenantId || !model || !tenantModels.has(model)) {
                    return query(args);
                }

                return query(applyTenantScope(operation, args, tenantId));
            },
        },
    },
});

export default prisma;

// Tipos exportados para uso em controllers
export { TenantInfo } from '../middleware/tenant.middleware';