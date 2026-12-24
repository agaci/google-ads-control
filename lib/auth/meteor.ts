// A password no formato do Meteor 1.6 (accounts-password), o mesmo da yourbox-next (lib/auth/meteor.ts):
// bcrypt(SHA-256 hex da password), em users.services.password.bcrypt. As contas são as da Yourbox; esta app só confere.

import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';

export function sha256Hex(texto: string): string {
  return createHash('sha256').update(texto).digest('hex');
}

/** Accounts._checkPassword: compara com o bcrypt guardado pelo Meteor. */
export async function passwordCerta(password: string, hashBcrypt: string | undefined): Promise<boolean> {
  if (!hashBcrypt) return false;
  return bcrypt.compare(sha256Hex(password), hashBcrypt);
}

// bcrypt de 10 rondas (como os do Meteor) de um texto qualquer: sem utilizador compara-se na mesma, para o tempo de
// resposta não dizer se o email existe.
export const HASH_FICTICIO = bcrypt.hashSync('sem-utilizador-' + Math.random(), 10);
