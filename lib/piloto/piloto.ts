// Uma volta do piloto (no worker, uma vez por dia à hora das Definições, ou quando alguém carrega em Correr agora):
//   1. os dados de hoje, da nossa BD (dados.ts);
//   2. a análise da IA (ia.ts): o resumo, as propostas com o porquê, o que vigiar;
//   3. as regras (regras.ts) decidem o que se faz com cada proposta, conforme o modo;
//   4. no modo sozinho, o que as regras deixam aplica-se pelo mesmo caminho das alterações à mão (prever com
//      validateOnly e aplicar, executar.ts), com os travões da escrita e em nome do "Piloto automático";
//   5. o relatório fica na colecção relatorios (ecrã Piloto) e vai por email a quem recebe os alertas.

import { ObjectId } from 'mongodb';
import type { Admin } from '../auth/utilizadores';
import { destinoDe, enviar, lerConfig, registarEnvio } from '../avisos/servidor';
import { urlPublica } from '../env';
import { aplicar, prever } from '../escrita/executar';
import { ErroEscrita, estadoEscrita } from '../escrita/guarda';
import { comTrinco } from '../sync/sincronizar';
import { diaLisboa, horaLisboa } from '../tempo';
import { textoObjectivo, type ConfigPiloto } from './config';
import { recolherDados } from './dados';
import { analisar } from './ia';
import { emailDoRelatorio } from './mensagem';
import { avaliar, descrever } from './regras';
import {
  estadoPiloto,
  gravarEstadoPiloto,
  guardarRelatorio,
  lerConfigPiloto,
  limparPedido,
  type DocRelatorio,
  type PropostaRelatorio,
} from './relatorios';

/** Quem fica no registo das alterações que o piloto aplica sozinho. */
export const PILOTO: Admin = { id: 'piloto', nome: 'Piloto automático', email: '' };

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Se é altura de correr: há um pedido (Correr agora), ou o modo está ligado, já passou a hora e hoje ainda não correu. */
export function eAltura(c: ConfigPiloto & { pedidoEm?: Date | null }, diaFeito: string | undefined, agora: Date): boolean {
  if (c.pedidoEm) return true;
  if (c.modo === 'desligado') return false;
  const hl = horaLisboa(agora);
  return diaFeito !== hl.slice(0, 10) && Number(hl.slice(11, 13)) >= c.hora;
}

export async function talvezPiloto(agora = new Date()): Promise<DocRelatorio | null | 'nada'> {
  const [c, e] = await Promise.all([lerConfigPiloto(), estadoPiloto()]);
  if (!eAltura(c, e?.diaFeito, agora)) return 'nada';
  // Uma falha não volta a tentar de minuto a minuto: espera uma hora (salvo um novo Correr agora).
  if (!c.pedidoEm && e?.erro && e.ultimaTentativa && agora.getTime() - e.ultimaTentativa.getTime() < 3600_000) return 'nada';
  return comTrinco('piloto', 20 * 60_000, () => volta(c, agora));
}

type Analisador = typeof analisar;

/**
 * Uma volta já, sem olhar à hora (npm run worker -- --uma --piloto). O ensaio da conta de teste
 * (scripts/ensaio-piloto.ts) passa outras Definições e uma IA fingida, para experimentar a escrita sem gastar na IA.
 */
export async function correrPilotoJa(quem: string, o: { agora?: Date; config?: Partial<ConfigPiloto>; analisador?: Analisador } = {}): Promise<DocRelatorio | null> {
  const agora = o.agora ?? new Date();
  const c = { ...(await lerConfigPiloto()), ...o.config };
  return comTrinco('piloto', 20 * 60_000, () => volta({ ...c, pedidoEm: agora, pedidoPor: quem }, agora, o.analisador ?? analisar));
}

async function volta(c: Awaited<ReturnType<typeof lerConfigPiloto>>, agora: Date, analisador: Analisador = analisar): Promise<DocRelatorio> {
  const pedidoPor = c.pedidoEm ? c.pedidoPor ?? 'alguém' : null;
  if (c.pedidoEm) await limparPedido().catch(() => {});
  await gravarEstadoPiloto({ ultimaTentativa: agora });
  try {
    // Correr agora com o piloto desligado faz uma volta em sombra (para ver o que faria).
    const modo = c.modo === 'desligado' ? 'sombra' : c.modo;
    const [dados, escrita] = await Promise.all([recolherDados(c, agora), estadoEscrita()]);
    const ia = await analisador(dados.paraIA);
    const avaliadas = avaliar(ia.resposta.propostas, dados.situacao, c, modo);

    const propostas: PropostaRelatorio[] = [];
    for (const a of avaliadas) {
      const titulo = descrever(a.pedido, a.bruto, dados.situacao);
      if (a.decisao === 'recusada') propostas.push({ ...a, titulo, estado: 'recusada' });
      else if (a.decisao === 'sombra') propostas.push({ ...a, titulo, estado: 'sombra' });
      else if (a.decisao === 'aprovar') propostas.push({ ...a, titulo, estado: 'por aprovar' });
      else if (!escrita.ligada) propostas.push({ ...a, titulo, estado: 'por aprovar', motivo: 'A escrita não está ligada nesta conta: ' + escrita.motivo });
      else propostas.push(await aplicarSozinho({ ...a, titulo, estado: 'por aprovar' }));
    }

    const r: DocRelatorio = {
      _id: new ObjectId(),
      em: agora,
      dia: diaLisboa(agora),
      modo,
      objectivo: textoObjectivo(c),
      conta: escrita.conta,
      teste: escrita.teste,
      pedidoPor,
      resumo: ia.resposta.resumo,
      situacao: ia.resposta.situacao,
      vigiar: ia.resposta.vigiar,
      propostas,
      numeros: dados.numeros,
      ia: { modelo: ia.modelo, entrada: ia.entrada, saida: ia.saida, custoUsd: ia.custoUsd, ms: ia.ms },
    };
    r.email = await mandarRelatorio(r).catch((x) => 'falhou: ' + msg(x));
    await guardarRelatorio(r);
    await gravarEstadoPiloto({ ultimaTentativa: agora, ultimaOk: new Date(), erro: null, diaFeito: r.dia });
    return r;
  } catch (x) {
    await gravarEstadoPiloto({ ultimaTentativa: agora, erro: msg(x) }).catch(() => {});
    throw x;
  }
}

/** Aplica uma proposta como se fosse à mão: pré-visualizar (a Google valida) e aplicar. Se pedir uma segunda confirmação, fica para uma pessoa. */
async function aplicarSozinho(p: PropostaRelatorio): Promise<PropostaRelatorio> {
  try {
    const previsao = await prever(p.pedido!, PILOTO);
    if (previsao.confirmarTambem) return { ...p, estado: 'por aprovar', motivo: 'Pede uma segunda confirmação: ' + previsao.confirmarTambem, linhas: previsao.linhas };
    await aplicar(previsao.id, PILOTO, false);
    return { ...p, estado: 'aplicada', escrita: previsao.id, linhas: previsao.linhas, tratadoPor: PILOTO.nome, tratadoEm: new Date() };
  } catch (e) {
    return { ...p, estado: 'falhou', erro: e instanceof ErroEscrita ? e.message : msg(e) };
  }
}

async function mandarRelatorio(r: DocRelatorio): Promise<string> {
  if (process.env.AVISOS_ENVIO === 'desligado') return 'desligado';
  const destino = await destinoDe(await lerConfig());
  if (!destino.emails.length && !destino.subs.length) return 'sem destinatários';
  const email = emailDoRelatorio(r, urlPublica() + '/piloto');
  const aplicadas = r.propostas.filter((p) => p.estado === 'aplicada').length;
  const porAprovar = r.propostas.filter((p) => p.estado === 'por aprovar').length;
  const resultado = await enviar(
    email,
    [{ titulo: 'Relatório do piloto', corpo: r.resumo.slice(0, 160) + (aplicadas || porAprovar ? ' (' + aplicadas + ' aplicadas, ' + porAprovar + ' por aprovar)' : ''), url: '/piloto', tag: 'piloto' }],
    destino,
  );
  await registarEnvio({ em: new Date(), tipo: 'piloto', assunto: email.assunto, chaves: [], emails: destino.emails.length, browsers: destino.subs.length, ...resultado });
  return resultado.email;
}
