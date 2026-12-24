// Copiado da yourbox-next (lib/monitor/webpush.ts, testado com o exemplo do RFC 8291 em tests/unit/webpush.test.ts dela).
// Mudanças: nenhuma, além deste cabeçalho. Se se corrigir lá, corrigir cá.
//
// Notificações push no browser (Web Push), sem biblioteca: a cifra do RFC 8291 (aes128gcm, RFC 8188) e a
// identificação do servidor por VAPID (RFC 8292), com o node:crypto. Testado com o exemplo do RFC 8291 (Apêndice A) em
// tests/unit/webpush.test.ts.
//
// O browser subscreve com a chave pública VAPID e dá um endpoint (do serviço de push dele: Google, Mozilla, Apple,
// Microsoft) e duas chaves (p256dh, auth). Para avisar, cifra-se a mensagem para essas chaves e faz-se um POST ao
// endpoint, assinado com a chave privada VAPID.

import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto';

export type Subscricao = { endpoint: string; keys: { p256dh: string; auth: string } };
export type ChavesVapid = { publica: string; privada: string };

const b64u = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64url');
const deB64u = (s: string) => Buffer.from(s, 'base64url');

/** Um par de chaves VAPID novo (P-256), em base64url: a pública (65 bytes, como o browser a quer) e a privada (32). */
export function novasChavesVapid(): ChavesVapid {
  const e = createECDH('prime256v1');
  e.generateKeys();
  return { publica: b64u(e.getPublicKey()), privada: b64u(e.getPrivateKey()) };
}

/**
 * Cifra a mensagem para uma subscrição (RFC 8291). salt e chaves do servidor só se passam nos testes; de resto são
 * novos em cada mensagem.
 */
export function cifrar(texto: Buffer, ua: { p256dh: string; auth: string }, teste?: { salt: Buffer; privada: Buffer }): Buffer {
  const uaPublica = deB64u(ua.p256dh);
  const auth = deB64u(ua.auth);
  const e = createECDH('prime256v1');
  if (teste) e.setPrivateKey(teste.privada);
  else e.generateKeys();
  const asPublica = e.getPublicKey();
  const segredo = e.computeSecret(uaPublica);
  const salt = teste?.salt ?? randomBytes(16);

  const infoChave = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublica, asPublica]);
  const ikm = Buffer.from(hkdfSync('sha256', segredo, auth, infoChave, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

  const c = createCipheriv('aes-128-gcm', cek, nonce);
  const cifrado = Buffer.concat([c.update(Buffer.concat([texto, Buffer.from([2])])), c.final(), c.getAuthTag()]);

  // Cabeçalho do RFC 8188: salt, tamanho do registo (4096), tamanho do id e o id (a chave pública do servidor).
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublica.length]), asPublica, cifrado]);
}

/** O cabeçalho Authorization do VAPID: um JWT ES256 para a origem do endpoint, válido 12 horas. */
export function autorizacaoVapid(endpoint: string, chaves: ChavesVapid, contacto: string, agora = Date.now()): string {
  const publica = deB64u(chaves.publica);
  const jwk = { kty: 'EC', crv: 'P-256', d: chaves.privada, x: b64u(publica.subarray(1, 33)), y: b64u(publica.subarray(33, 65)) };
  const chave = createPrivateKey({ key: jwk, format: 'jwk' });
  const cabeca = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const corpo = b64u(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(agora / 1000) + 12 * 3600, sub: contacto })));
  const assinatura = sign('sha256', Buffer.from(cabeca + '.' + corpo), { key: chave, dsaEncoding: 'ieee-p1363' });
  return 'vapid t=' + cabeca + '.' + corpo + '.' + b64u(assinatura) + ', k=' + chaves.publica;
}

export type Aviso = { titulo: string; corpo: string; url?: string; tag?: string };

/**
 * Envia um aviso a uma subscrição. 'expirada': o serviço de push diz que já não existe (404/410), e deve apagar-se;
 * 'falhou': outro erro (fica para a próxima). Com prazo de 10 s.
 */
export async function enviarPush(s: Subscricao, aviso: Aviso, chaves: ChavesVapid, contacto: string): Promise<'enviado' | 'expirada' | 'falhou'> {
  try {
    const r = await fetch(s.endpoint, {
      method: 'POST',
      headers: {
        Authorization: autorizacaoVapid(s.endpoint, chaves, contacto),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '86400',
        Urgency: 'high',
      },
      body: new Uint8Array(cifrar(Buffer.from(JSON.stringify(aviso)), s.keys)),
      signal: AbortSignal.timeout(10_000),
    });
    if (r.status === 404 || r.status === 410) return 'expirada';
    return r.ok ? 'enviado' : 'falhou';
  } catch {
    return 'falhou';
  }
}

/** Uma subscrição como o browser a dá (PushSubscription.toJSON()), ou null. */
export function subscricaoValida(v: unknown): Subscricao | null {
  const s = v as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  if (!s || typeof s.endpoint !== 'string' || !/^https:\/\//.test(s.endpoint) || s.endpoint.length > 1000) return null;
  const { p256dh, auth } = s.keys ?? {};
  if (typeof p256dh !== 'string' || typeof auth !== 'string') return null;
  if (deB64u(p256dh).length !== 65 || deB64u(auth).length !== 16) return null;
  return { endpoint: s.endpoint, keys: { p256dh, auth } };
}
