// Autenticação na Google Ads API com uma conta de serviço do Google Cloud (docs/fase0-acessos.md).
//
// Desde 09/09/2026 não há developer token: o nível de acesso (Explorer, Basic…) é o do projecto Google Cloud dono da
// conta de serviço. O email da conta de serviço entra como utilizador na conta Google Ads (Administrador > Acesso e
// segurança). Não é preciso conta de gestor (MCC) para gerir a conta da própria empresa.
//
// O ficheiro JSON da chave (GADS_CONTA_SERVICO) fica fora do git. Com ele assina-se um JWT (RS256) que se troca por um
// token de acesso OAuth2, guardado até perto de expirar. O mesmo esquema do FCM na yourbox-next (lib/push/fcm.ts).

import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

type ContaServico = { project_id: string; client_email: string; private_key: string };

const ESCOPO = 'https://www.googleapis.com/auth/adwords';
/** A Data Manager API (fase 5, o envio das conversões; docs/fase5-valor.md): a mesma conta de serviço, outro âmbito. */
export const ESCOPO_DATA_MANAGER = 'https://www.googleapis.com/auth/datamanager';
const URL_TOKEN = 'https://oauth2.googleapis.com/token';

export type EstadoConta =
  | { ok: true; email: string; projecto: string }
  | { ok: false; motivo: string };

let conta: ContaServico | null = null;

/** A conta de serviço, ou o motivo por que não serve. Só se guarda depois de lida com sucesso. */
export function estadoConta(): EstadoConta {
  if (conta) return { ok: true, email: conta.client_email, projecto: conta.project_id };
  const caminho = process.env.GADS_CONTA_SERVICO;
  if (!caminho) return { ok: false, motivo: 'Falta GADS_CONTA_SERVICO (o caminho do ficheiro JSON da conta de serviço).' };
  try {
    const j = JSON.parse(readFileSync(caminho, 'utf8')) as ContaServico;
    if (!j.project_id || !j.client_email || !j.private_key) throw new Error('o ficheiro não tem project_id, client_email ou private_key');
    conta = j;
    return { ok: true, email: j.client_email, projecto: j.project_id };
  } catch (e) {
    return { ok: false, motivo: 'O ficheiro da conta de serviço não serve: ' + (e as Error).message };
  }
}

/** O id da conta Google Ads, só com os 10 algarismos (sem hífenes). */
export function clienteId(): string | null {
  const id = (process.env.GADS_CLIENTE_ID ?? '').replace(/\D/g, '');
  return id.length === 10 ? id : null;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** JWT assinado para pedir o token de acesso (exportado para os testes). */
export function jwtDaConta(c: ContaServico, agora = Math.floor(Date.now() / 1000), escopo = ESCOPO): string {
  const cabecalho = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const corpo = b64url(JSON.stringify({ iss: c.client_email, scope: escopo, aud: URL_TOKEN, iat: agora, exp: agora + 3600 }));
  const assinatura = createSign('RSA-SHA256').update(cabecalho + '.' + corpo).sign(c.private_key);
  return cabecalho + '.' + corpo + '.' + b64url(assinatura);
}

const acessos = new Map<string, { token: string; expira: number }>();

/** Token de acesso OAuth2 válido para o âmbito (pede um novo quando faltar menos de um minuto). */
export async function tokenDeAcesso(escopo = ESCOPO): Promise<string> {
  const acesso = acessos.get(escopo);
  if (acesso && acesso.expira > Date.now() + 60_000) return acesso.token;
  const e = estadoConta();
  if (!e.ok || !conta) throw new Error(e.ok ? 'Conta de serviço por ler' : e.motivo);
  const r = await fetch(URL_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwtDaConta(conta, undefined, escopo) }),
    signal: AbortSignal.timeout(10_000),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!r.ok || !j.access_token) throw new Error('A Google recusou a conta de serviço: ' + (j.error_description ?? j.error ?? r.status));
  acessos.set(escopo, { token: j.access_token, expira: Date.now() + (j.expires_in ?? 3600) * 1000 });
  return j.access_token;
}
