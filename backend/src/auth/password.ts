export function validatePasswordStrength(password: string): void {
    if (password.length < 8) {
        throw new Error('Senha deve ter no mínimo 8 caracteres');
    }
    if (!/[A-Z]/.test(password)) {
        throw new Error('Senha deve conter uma letra maiúscula');
    }
    if (!/[a-z]/.test(password)) {
        throw new Error('Senha deve conter uma letra minúscula');
    }
    if (!/[0-9]/.test(password)) {
        throw new Error('Senha deve conter um número');
    }
    if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) {
        throw new Error('Senha deve conter um caractere especial (!@#$%^&*)');
    }
}
