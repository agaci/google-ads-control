// As sessões desta app, na BD dela (yb_gads.sessoes). Não se usam os tokens da Yourbox
// (users.services.resume.loginTokens): esta app não escreve na weby, e uma sessão daqui não abre a plataforma.
//
// O cookie leva um segredo ao acaso; na BD fica só o SHA-256 dele, para uma cópia da BD não dar sessões.
// Em cada pedido confirma-se que a pessoa continua administradora da Yourbox: tirar o papel lá fecha a porta aqui.

import { createHash, randomBytes } from 'node:crypto';
import { comPrazo, dbGads } from '../db';
import { comoAdmin, eAdminYourbox, porId, type Admin } from './utilizadores';

export const COOKIE_SESSAO = 'gads_sessao';
export const VALIDADE_SESSAO_DIAS = 7;
const VALIDADE_MS = VALIDADE_SESSAO_DIAS * 24 * 60 * 60 * 1000;

type Sessao = { _id: string; userId: string; criada: Date; expira: Date; via: 'password' | 'yourbox'; ip: string };

export function hashSessao(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

let indices: Promise<unknown> | null = null;
async function sessoes() {
  const col = (await dbGads()).collection<Sessao>('sessoes');
  // A BD apaga sozinha as sessões expiradas (índice TTL). Uma vez por processo.
  indices ??= col.createIndex({ expira: 1 }, { expireAfterSeconds: 0 }).catch((e) => {
    indices = null;
    throw e;
  });
  await indices;
  return col;
}

export const OPCOES_COOKIE = {
  httpOnly: true,
  sameSite: 'lax' as const,
  // Em desenvolvimento a app corre em http://localhost; em produção, só por https.
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: VALIDADE_SESSAO_DIAS * 24 * 60 * 60,
};

/** Abre uma sessão para um administrador já identificado. Devolve o token para o cookie. */
export async function abrirSessao(userId: string, via: Sessao['via'], ip: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const agora = new Date();
  await (await sessoes()).insertOne({ _id: hashSessao(token), userId, criada: agora, expira: new Date(agora.getTime() + VALIDADE_MS), via, ip });
  return token;
}

/** O administrador dono de uma sessão válida, ou null. */
export async function adminDaSessao(token: string | null | undefined): Promise<Admin | null> {
  if (!token) return null;
  const s = await (await sessoes()).findOne({ _id: hashSessao(token) }, comPrazo());
  // O TTL do Mongo corre de minuto a minuto: até lá, a sessão expirada ainda lá está.
  if (!s || s.expira.getTime() <= Date.now()) return null;
  const u = await porId(s.userId);
  return u && eAdminYourbox(u) ? comoAdmin(u) : null;
}

export async function fecharSessao(token: string): Promise<void> {
  await (await sessoes()).deleteOne({ _id: hashSessao(token) });
}
