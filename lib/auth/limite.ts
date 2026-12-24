// Limite de tentativas de login, por IP e por email: 5 falhas em 15 minutos (o mesmo da yourbox-next).
// Em memória, por processo: chega enquanto a app corre num só contentor.

const JANELA_MS = 15 * 60 * 1000;
const MAX_TENTATIVAS = 5;

const tentativas = new Map<string, number[]>();

export function falhou(chave: string, agora = Date.now()): void {
  const lista = (tentativas.get(chave) ?? []).filter((t) => agora - t < JANELA_MS);
  lista.push(agora);
  tentativas.set(chave, lista);
}

export function bloqueado(chave: string, agora = Date.now()): boolean {
  const lista = (tentativas.get(chave) ?? []).filter((t) => agora - t < JANELA_MS);
  if (lista.length) tentativas.set(chave, lista);
  else tentativas.delete(chave);
  return lista.length >= MAX_TENTATIVAS;
}

export function limpar(chave: string): void {
  tentativas.delete(chave);
}
