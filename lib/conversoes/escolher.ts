// Que conversões "Cliente Yourbox" mandar à Google (fase 5, docs/fase5-valor.md), a partir das leads da fase 3
// (colecção leads) e do que já foi enviado (colecção conversoesEnviadas). Puro, sem BD nem rede (testes em
// tests/unit/conversoes.test.ts).
//
// As decisões do Helder (26/12/2026):
//   - só os clientes NOVOS (que não o eram antes da lead);
//   - o valor é a margem dos serviços desde a lead, actualizada enquanto se estiver dentro da janela da Google (90 dias
//     depois do clique); um segundo envio com o mesmo transactionId é um ajuste do valor, não outra conversão;
//   - sem indicar o consentimento (como o CSV do dashboard de leads).
//
// Uma conversão por clique (a acção conta "Uma"): se o mesmo gclid deu mais de uma lead, junta-se tudo nele.

import { createHash } from 'node:crypto';

/** O que se precisa de cada lead (os campos de DocLead, lib/negocio/negocio.ts). */
export type LeadParaEnvio = {
  _id: string;
  gclid: string;
  clicouEm: Date | null;
  em: Date;
  cliente: string | null;
  jaCliente: boolean;
  servicos: number;
  margem: number;
  primeiroServico: Date | null;
};

/** O que já foi enviado para um clique (colecção conversoesEnviadas, _id = transactionId). */
export type Enviada = {
  _id: string;
  gclid: string;
  valor: number;
  quando: string;
  enviadaEm: Date;
  vezes: number;
  /** O motivo, se a Google a recusou (verificarPedidos): não se volta a mandar. */
  recusada?: string;
};

export type Evento = {
  transactionId: string;
  gclid: string;
  /** RFC 3339, com o desvio (a hora do primeiro serviço, ou logo a seguir ao clique se fosse antes). */
  quando: string;
  valor: number;
  /** nova: o primeiro envio; ajuste: o valor mudou desde o último envio. */
  tipo: 'nova' | 'ajuste';
  leads: string[];
};

/** A janela da Google para esta acção (90 dias depois do clique), com um dia de folga para não chegar tarde. */
export const JANELA_DIAS = 89;

/** O id da conversão na Google: o mesmo para o mesmo clique, para os envios seguintes serem ajustes. */
export const idDaConversao = (gclid: string) => 'cli-' + createHash('sha256').update(gclid).digest('hex').slice(0, 32);

/** RFC 3339 em UTC (a Google aceita o Z). */
export const rfc3339 = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

const centimos = (v: number) => Math.round(v * 100) / 100;

export function escolher(leads: LeadParaEnvio[], enviadas: Map<string, Enviada>, agora: Date): Evento[] {
  const porClique = new Map<string, LeadParaEnvio[]>();
  for (const l of leads) {
    if (!l.gclid || !l.cliente || l.jaCliente || l.servicos <= 0 || !l.primeiroServico) continue;
    const xs = porClique.get(l.gclid) ?? [];
    xs.push(l);
    porClique.set(l.gclid, xs);
  }
  const eventos: Evento[] = [];
  for (const [gclid, xs] of porClique) {
    // O clique: o mais antigo que se saiba (sem ele, a hora da lead, que é sempre depois do clique).
    const clique = xs.map((l) => l.clicouEm ?? l.em).reduce((a, b) => (a < b ? a : b));
    if (agora.getTime() - clique.getTime() > JANELA_DIAS * 86_400_000) continue;
    const valor = centimos(xs.reduce((a, l) => a + l.margem, 0));
    const id = idDaConversao(gclid);
    const antes = enviadas.get(id);
    if (antes?.recusada) continue;
    if (antes) {
      // Ajuste só quando o valor muda (e nunca abaixo de 0: a Google não tira a conversão).
      const novo = Math.max(0, valor);
      if (Math.abs(novo - antes.valor) < 0.005) continue;
      eventos.push({ transactionId: id, gclid, quando: antes.quando, valor: novo, tipo: 'ajuste', leads: xs.map((l) => l._id) });
      continue;
    }
    if (valor <= 0) continue; // um cliente sem margem ainda não se manda: vai quando a tiver
    const primeiro = xs.map((l) => l.primeiroServico!).reduce((a, b) => (a < b ? a : b));
    // A conversão tem de ser depois do clique.
    const quando = primeiro > clique ? primeiro : new Date(clique.getTime() + 60_000);
    eventos.push({ transactionId: id, gclid, quando: rfc3339(quando), valor, tipo: 'nova', leads: xs.map((l) => l._id) });
  }
  return eventos.sort((a, b) => a.quando.localeCompare(b.quando));
}
