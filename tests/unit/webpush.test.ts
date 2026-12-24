// Copiado da yourbox-next (tests/unit/webpush.test.ts), com o caminho do módulo trocado.
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { autorizacaoVapid, cifrar, novasChavesVapid, subscricaoValida } from '@/lib/avisos/webpush';

const d = (s: string) => Buffer.from(s, 'base64url');

describe('Web Push (RFC 8291)', () => {
  it('cifra como o exemplo do Apêndice A', () => {
    const corpo = cifrar(
      d('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24'),
      { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
      { salt: d('DGv6ra1nlYgDCS1FRnbzlw'), privada: d('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') },
    );
    const cabeca = d('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
    const cifrado = d('8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ');
    expect(corpo.equals(Buffer.concat([cabeca, cifrado]))).toBe(true);
  });

  it('o browser consegue decifrar uma mensagem com chaves novas', () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const auth = Buffer.alloc(16, 7);
    const corpo = cifrar(Buffer.from('{"titulo":"Teste"}'), { p256dh: ua.getPublicKey('base64url'), auth: auth.toString('base64url') });
    const salt = corpo.subarray(0, 16);
    const asPublica = corpo.subarray(21, 86);
    const segredo = ua.computeSecret(asPublica);
    const ikm = Buffer.from(hkdfSync('sha256', segredo, auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPublica]), 32));
    const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
    const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
    const dados = corpo.subarray(86);
    const dc = createDecipheriv('aes-128-gcm', cek, nonce);
    dc.setAuthTag(dados.subarray(dados.length - 16));
    const claro = Buffer.concat([dc.update(dados.subarray(0, dados.length - 16)), dc.final()]);
    expect(claro.toString()).toBe('{"titulo":"Teste"}\u0002');
  });

  it('o VAPID é um JWT ES256 assinado pela chave, para a origem do endpoint', () => {
    const chaves = novasChavesVapid();
    const h = autorizacaoVapid('https://fcm.googleapis.com/fcm/send/abc', chaves, 'mailto:info@weby.com.pt', 1_000_000_000_000);
    const m = h.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/)!;
    expect(m[4]).toBe(chaves.publica);
    expect(JSON.parse(d(m[2]).toString())).toEqual({ aud: 'https://fcm.googleapis.com', exp: 1_000_000_000 + 43200, sub: 'mailto:info@weby.com.pt' });
    const pub = d(chaves.publica);
    const chave = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
    expect(verify('sha256', Buffer.from(m[1] + '.' + m[2]), { key: chave, dsaEncoding: 'ieee-p1363' }, d(m[3]))).toBe(true);
  });

  it('só aceita subscrições com endpoint https e as duas chaves', () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const keys = { p256dh: ua.getPublicKey('base64url'), auth: Buffer.alloc(16).toString('base64url') };
    expect(subscricaoValida({ endpoint: 'https://push.example/x', keys })).toEqual({ endpoint: 'https://push.example/x', keys });
    expect(subscricaoValida({ endpoint: 'http://push.example/x', keys })).toBeNull();
    expect(subscricaoValida({ endpoint: 'https://push.example/x', keys: { p256dh: 'abc', auth: keys.auth } })).toBeNull();
  });
});
