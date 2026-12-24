import { describe, expect, it } from 'vitest';
import { assinarEntrada, lerEntrada, VALIDADE_ENTRADA_MS } from '@/lib/auth/entrada';

const SEGREDO = 'x'.repeat(40);

describe('senha de entrada vinda do backoffice', () => {
  it('aceita uma senha acabada de assinar', () => {
    const agora = 1_800_000_000_000;
    const r = lerEntrada(assinarEntrada('abc123', SEGREDO, agora), SEGREDO, agora + 1000);
    expect(typeof r).toBe('object');
    expect(r).toMatchObject({ u: 'abc123' });
  });

  it('recusa depois do prazo', () => {
    const agora = 1_800_000_000_000;
    expect(lerEntrada(assinarEntrada('abc123', SEGREDO, agora), SEGREDO, agora + VALIDADE_ENTRADA_MS + 10_000)).toBe('expirada');
  });

  it('recusa um prazo longe demais no futuro (senha forjada ou relógio muito errado)', () => {
    const agora = 1_800_000_000_000;
    expect(lerEntrada(assinarEntrada('abc123', SEGREDO, agora + 10 * 60_000), SEGREDO, agora)).toBe('expirada');
  });

  it('recusa outro segredo', () => {
    expect(lerEntrada(assinarEntrada('abc123', SEGREDO), 'y'.repeat(40))).toBe('assinatura');
  });

  it('recusa o conteúdo alterado', () => {
    const [, assin] = assinarEntrada('abc123', SEGREDO).split('.');
    const outro = Buffer.from(JSON.stringify({ u: 'admin', exp: Date.now() + 30_000, n: 'n'.repeat(22) })).toString('base64url');
    expect(lerEntrada(outro + '.' + assin, SEGREDO)).toBe('assinatura');
  });

  it('recusa lixo', () => {
    expect(lerEntrada('', SEGREDO)).toBe('formato');
    expect(lerEntrada('a.b.c', SEGREDO)).toBe('formato');
    expect(lerEntrada('abc', SEGREDO)).toBe('formato');
  });
});
