import { AsyncLocalStorage } from 'node:async_hooks';

const tenantContext = new AsyncLocalStorage<string>();

export function runWithTenant<T>(tenantId: string, callback: () => T): T {
    return tenantContext.run(tenantId, callback);
}

export function getTenantContext(): string | undefined {
    return tenantContext.getStore();
}
