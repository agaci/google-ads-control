// Os travões das alterações (fase 2). Puro e sem importações: também o usa o formulário das Definições (browser).

export type Travoes = {
  /** O orçamento diário mais alto que a app aceita pôr numa campanha. */
  orcamentoMax: number;
  /** Uma subida de orçamento acima desta percentagem pede uma segunda confirmação. */
  subidaPct: number;
  /** O CPC máximo mais alto que a app aceita pôr numa palavra-chave (fase 4). */
  cpcMax: number;
};

export const TRAVOES: Travoes = { orcamentoMax: 150, subidaPct: 50, cpcMax: 10 };
