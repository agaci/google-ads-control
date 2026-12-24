// Quem pode entrar: só os administradores da Yourbox (decisão do Helder, 24/12/2026). Os utilizadores são os da
// plataforma (collection users da weby), lidos sem nunca escrever.

import type { Collection } from 'mongodb';
import { comPrazo, dbYourbox } from '../db';

export type UtilizadorYourbox = {
  _id: string;
  emails?: { address: string }[];
  profile?: { name?: string; companyProvider?: string; active?: boolean };
  roles?: { Master?: string[] | string };
  services?: { password?: { bcrypt?: string } };
};

/** O que esta app guarda e mostra de quem entrou. */
export type Admin = { id: string; nome: string; email: string };

async function users(): Promise<Collection<UtilizadorYourbox>> {
  return (await dbYourbox()).collection<UtilizadorYourbox>('users');
}

// Só os campos de que precisamos. A password só se lê no login.
const CAMPOS = { emails: 1, 'profile.name': 1, 'profile.companyProvider': 1, 'profile.active': 1, roles: 1 } as const;

/** O papel do Meteor (roles.Master): na weby aparece como lista e, nalguns documentos antigos, como texto. */
export function papel(u: UtilizadorYourbox): string {
  const m = u.roles?.Master;
  return (Array.isArray(m) ? m[0] : m) ?? '';
}

/** Administrador da Yourbox, com a conta activa (o mesmo critério do podeUsarAvisosPresenca da yourbox-next). */
export function eAdminYourbox(u: UtilizadorYourbox): boolean {
  return papel(u) === 'Administrator' && u.profile?.companyProvider === 'Yourbox' && u.profile?.active !== false;
}

export function comoAdmin(u: UtilizadorYourbox): Admin {
  return { id: u._id, nome: String(u.profile?.name ?? ''), email: String(u.emails?.[0]?.address ?? '') };
}

function escaparRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Utilizador pelo email (com a password, para o login), sem distinguir maiúsculas. */
export async function porEmailComPassword(email: string): Promise<UtilizadorYourbox | null> {
  const col = await users();
  const limpo = email.trim();
  const projection = { ...CAMPOS, 'services.password.bcrypt': 1 };
  return (
    (await col.findOne({ 'emails.address': limpo.toLowerCase() }, comPrazo({ projection }))) ??
    (await col.findOne({ 'emails.address': { $regex: '^' + escaparRegex(limpo) + '$', $options: 'i' } }, comPrazo({ projection })))
  );
}

/** Utilizador pelo _id, sem credenciais. */
export async function porId(id: string): Promise<UtilizadorYourbox | null> {
  return (await users()).findOne({ _id: id }, comPrazo({ projection: CAMPOS }));
}
