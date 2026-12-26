// Os avisos dos alertas: as Definições, os browsers que recebem push, quem recebe por email e o envio. Como o monitor
// da yourbox-next (lib/monitor/servidor.ts), mas na yb_gads e com as chaves VAPID desta app (cada site tem o seu
// service worker: um browser subscrito em app.yourbox.pt não serve para ads.yourbox.pt).
//
// Colecções (yb_gads):
//   definicoes   _id 'avisos' (ConfigAvisos) e _id 'vapid' (as chaves do push, criadas na primeira vez)
//   subscricoes  os browsers que pediram os avisos (um por endpoint), com o administrador que o fez
//   envios       o registo de cada envio (90 dias)

import { createHash } from 'node:crypto';
import type { Document } from 'mongodb';
import { comPrazo, dbGads, dbYourbox } from '../db';
import { urlPublica } from '../env';
import { eAdminYourbox, type Admin, type UtilizadorYourbox } from '../auth/utilizadores';
import { configCompleta, type ConfigAvisos } from './config';
import { enviarEmail } from './email';
import { enviarPush, novasChavesVapid, type Aviso, type ChavesVapid, type Subscricao } from './webpush';

const col = async <T extends Document = Document>(nome: string) => (await dbGads()).collection<T>(nome);
const contacto = () => 'mailto:' + (process.env.EMAIL_DE || 'info@weby.com.pt');

export async function garantirIndicesAvisos(): Promise<void> {
  await (await col('subscricoes')).createIndex({ endpoint: 1 }, { unique: true });
  await (await col('envios')).createIndex({ em: 1 }, { expireAfterSeconds: 90 * 86400 });
}

// ── As Definições ──

type DocDefinicoes = { _id: string; alteradoEm?: Date; alteradoPor?: string } & Partial<ConfigAvisos> & Partial<ChavesVapid>;

export async function lerConfig(): Promise<ConfigAvisos & { alteradoEm?: Date; alteradoPor?: string }> {
  const d = await (await col<DocDefinicoes>('definicoes')).findOne({ _id: 'avisos' }, comPrazo());
  return { ...configCompleta(d), alteradoEm: d?.alteradoEm, alteradoPor: d?.alteradoPor };
}

export async function gravarConfig(c: ConfigAvisos, quem: Admin): Promise<void> {
  await (await col<DocDefinicoes>('definicoes')).updateOne(
    { _id: 'avisos' },
    { $set: { ...c, alteradoEm: new Date(), alteradoPor: quem.nome || quem.email } },
    { upsert: true },
  );
}

/** As chaves VAPID: criadas na primeira vez que fazem falta, e as mesmas daí em diante (o upsert não as troca). */
export async function chavesVapid(): Promise<ChavesVapid> {
  const c = await col<DocDefinicoes>('definicoes');
  await c.updateOne({ _id: 'vapid' }, { $setOnInsert: { ...novasChavesVapid(), alteradoEm: new Date() } }, { upsert: true });
  const d = await c.findOne({ _id: 'vapid' }, comPrazo());
  return { publica: d!.publica!, privada: d!.privada! };
}

// ── Os browsers ──

export type DocSubscricao = Subscricao & { userId: string; nome: string; aparelho: string; criadoEm: Date; ultimoEnvio?: Date | null; falhas?: number };

export async function subscrever(a: Admin, s: Subscricao, aparelho: string): Promise<void> {
  await (await col<DocSubscricao>('subscricoes')).updateOne(
    { endpoint: s.endpoint },
    { $set: { keys: s.keys, userId: a.id, nome: a.nome || a.email, aparelho: aparelho.slice(0, 200) }, $setOnInsert: { criadoEm: new Date() } },
    { upsert: true },
  );
}

export async function cancelarSubscricao(endpoint: string): Promise<void> {
  await (await col<DocSubscricao>('subscricoes')).deleteOne({ endpoint });
}

/** Uma referência curta de um browser, para o ecrã: o endpoint é do serviço de push e não se mostra. */
export const refDe = (endpoint: string) => createHash('sha256').update(endpoint).digest('base64url').slice(0, 16);

/** Tira um browser da lista pela referência (o botão Tirar, para um browser que já não se usa). */
export async function cancelarPorRef(ref: string): Promise<boolean> {
  const s = (await subscricoes()).find((x) => refDe(x.endpoint) === ref);
  if (s) await cancelarSubscricao(s.endpoint);
  return !!s;
}

export async function subscricoes(filtro: Document = {}): Promise<DocSubscricao[]> {
  return (await col<DocSubscricao>('subscricoes')).find(filtro, comPrazo({ sort: { criadoEm: 1 } })).toArray();
}

// ── Os administradores (da weby, só leitura) ──

const ADMIN = { 'roles.Master': 'Administrator', 'profile.companyProvider': 'Yourbox', 'profile.active': { $ne: false } };

/** Os administradores da Yourbox, para escolher quem recebe os emails. */
export async function administradores(): Promise<Admin[]> {
  const us = await (await dbYourbox())
    .collection<UtilizadorYourbox>('users')
    .find(ADMIN, comPrazo({ projection: { emails: 1, 'profile.name': 1 }, limit: 200 }))
    .toArray();
  return us
    .map((u) => ({ id: u._id, nome: u.profile?.name || '', email: u.emails?.[0]?.address || '' }))
    .filter((u) => u.email)
    .sort((a, b) => (a.nome || a.email).localeCompare(b.nome || b.email, 'pt'));
}

/** Dos ids dados, os que continuam administradores da Yourbox (quem deixou de o ser deixa de receber). */
async function adminsActivos(ids: string[]): Promise<Map<string, Admin>> {
  if (!ids.length) return new Map();
  const us = await (await dbYourbox())
    .collection<UtilizadorYourbox>('users')
    .find({ _id: { $in: [...new Set(ids)] } }, comPrazo({ projection: { emails: 1, 'profile.name': 1, 'profile.companyProvider': 1, 'profile.active': 1, roles: 1 } }))
    .toArray();
  return new Map(us.filter(eAdminYourbox).map((u) => [u._id, { id: u._id, nome: u.profile?.name || '', email: u.emails?.[0]?.address || '' }]));
}

export type Destino = { emails: string[]; subs: DocSubscricao[] };

/** Para onde vão os avisos com esta configuração. */
export async function destinoDe(c: ConfigAvisos): Promise<Destino> {
  const subs = c.push ? await subscricoes() : [];
  const activos = await adminsActivos([...c.emails, ...subs.map((s) => s.userId)]);
  return {
    emails: c.emails.map((id) => activos.get(id)?.email).filter((e): e is string => !!e),
    subs: subs.filter((s) => activos.has(s.userId)),
  };
}

/** Só este administrador: o email dele e os browsers dele (o aviso de teste). */
export async function destinoDoAdmin(a: Admin): Promise<Destino> {
  return { emails: a.email ? [a.email] : [], subs: await subscricoes({ userId: a.id }) };
}

// ── Enviar ──

export type ResultadoEnvio = { email: string; push: { enviados: number; expirados: number; falhados: number } };

/** Um email (uma mensagem para todos) e um push por aviso a cada browser; apaga as subscrições que expiraram. */
export async function enviar(email: { assunto: string; texto: string } | null, pushes: Aviso[], destino: Destino): Promise<ResultadoEnvio> {
  const r: ResultadoEnvio = { email: 'nenhum', push: { enviados: 0, expirados: 0, falhados: 0 } };
  if (email && destino.emails.length) {
    try {
      r.email = await enviarEmail({ to: destino.emails, subject: email.assunto, text: email.texto });
    } catch (e) {
      r.email = 'falhou: ' + (e instanceof Error ? e.message : String(e));
    }
  }
  if (pushes.length && destino.subs.length) {
    const chaves = await chavesVapid();
    const c = await col<DocSubscricao>('subscricoes');
    for (const s of destino.subs) {
      let estado: 'enviado' | 'expirada' | 'falhou' = 'enviado';
      for (const p of pushes) {
        const x = await enviarPush(s, p, chaves, contacto());
        if (x === 'enviado') r.push.enviados++;
        else if (x === 'expirada') r.push.expirados++;
        else r.push.falhados++;
        if (x !== 'enviado') estado = x;
        if (x === 'expirada') break;
      }
      try {
        if (estado === 'expirada') await c.deleteOne({ endpoint: s.endpoint });
        else if (estado === 'enviado') await c.updateOne({ endpoint: s.endpoint }, { $set: { ultimoEnvio: new Date(), falhas: 0 } });
        else await c.updateOne({ endpoint: s.endpoint }, { $inc: { falhas: 1 } });
      } catch {
        // Sem BD: fica para a próxima.
      }
    }
  }
  return r;
}

export type DocEnvio = { em: Date; tipo: 'alertas' | 'teste' | 'piloto'; assunto: string; chaves: string[]; emails: number; browsers: number } & ResultadoEnvio;

export async function registarEnvio(d: DocEnvio): Promise<void> {
  await (await col<DocEnvio>('envios')).insertOne({ ...d });
}

export async function ultimosEnvios(n = 10): Promise<DocEnvio[]> {
  return (await col<DocEnvio>('envios')).find({}, comPrazo({ sort: { em: -1 }, limit: n, projection: { _id: 0 } })).toArray();
}

export const urlDosAlertas = () => urlPublica() + '/conversoes';
