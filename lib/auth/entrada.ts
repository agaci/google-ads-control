// A entrada a partir do backoffice da Yourbox, sem voltar a pedir a password.
//
// O backoffice (yourbox-next) gera uma senha curta, assinada com o segredo partilhado ENTRADA_SEGREDO, e redirige para
// <URL_APP>/api/auth/entrada?t=<senha>. Aqui confere-se a assinatura, o prazo (60 s) e que a senha nunca foi usada,
// e abre-se uma sessão desta app. O token de sessão da Yourbox nunca passa num endereço.
//
// Formato da senha: base64url(JSON {u, exp, n}) + "." + base64url(HMAC-SHA256(primeira parte, ENTRADA_SEGREDO))
//   u   = _id do utilizador na weby
//   exp = prazo, em milissegundos desde 1970 (agora + 60 s)
//   n   = 16 bytes ao acaso em base64url (cada senha serve uma só vez)
// O lado da yourbox-next está descrito em docs/entrada-yourbox.md, com o código para lá copiar (assinarEntrada).

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { MongoServerError } from 'mongodb';
import { dbGads } from '../db';

export const VALIDADE_ENTRADA_MS = 60_000;
// Folga para relógios ligeiramente desacertados entre os dois contentores (são do mesmo servidor, mas por segurança).
const FOLGA_MS = 5_000;

type Conteudo = { u: string; exp: number; n: string };

export function segredoEntrada(): string | null {
  const s = process.env.ENTRADA_SEGREDO;
  return s && s.length >= 32 ? s : null;
}

function assinatura(parte: string, segredo: string): string {
  return createHmac('sha256', segredo).update(parte).digest('base64url');
}

/** O que a yourbox-next faz do lado dela (aqui serve para os testes e de modelo). */
export function assinarEntrada(userId: string, segredo: string, agora = Date.now()): string {
  const conteudo: Conteudo = { u: userId, exp: agora + VALIDADE_ENTRADA_MS, n: randomBytes(16).toString('base64url') };
  const parte = Buffer.from(JSON.stringify(conteudo)).toString('base64url');
  return parte + '.' + assinatura(parte, segredo);
}

export type Recusa = 'formato' | 'assinatura' | 'expirada';

/** Confere a assinatura e o prazo (sem a BD). */
export function lerEntrada(senha: string, segredo: string, agora = Date.now()): Conteudo | Recusa {
  const [parte, assin, ...resto] = senha.split('.');
  if (!parte || !assin || resto.length) return 'formato';
  const esperada = Buffer.from(assinatura(parte, segredo));
  const recebida = Buffer.from(assin);
  if (esperada.length !== recebida.length || !timingSafeEqual(esperada, recebida)) return 'assinatura';
  let c: Partial<Conteudo>;
  try {
    c = JSON.parse(Buffer.from(parte, 'base64url').toString('utf8'));
  } catch {
    return 'formato';
  }
  if (typeof c.u !== 'string' || !c.u || typeof c.exp !== 'number' || typeof c.n !== 'string' || c.n.length < 16) return 'formato';
  if (c.exp + FOLGA_MS < agora || c.exp - agora > VALIDADE_ENTRADA_MS + FOLGA_MS) return 'expirada';
  return c as Conteudo;
}

let indices: Promise<unknown> | null = null;

/** Marca a senha como usada. false se já tinha sido (alguém a repetiu). */
export async function gastarEntrada(c: Conteudo): Promise<boolean> {
  const col = (await dbGads()).collection<{ _id: string; userId: string; usada: Date; apagar: Date }>('entradasUsadas');
  indices ??= col.createIndex({ apagar: 1 }, { expireAfterSeconds: 0 }).catch((e) => {
    indices = null;
    throw e;
  });
  await indices;
  try {
    // Guarda-se até muito depois do prazo da senha: enquanto lá estiver, não se repete.
    await col.insertOne({ _id: c.n, userId: c.u, usada: new Date(), apagar: new Date(c.exp + 24 * 60 * 60 * 1000) });
    return true;
  } catch (e) {
    if (e instanceof MongoServerError && e.code === 11000) return false;
    throw e;
  }
}
