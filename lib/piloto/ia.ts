// A análise da IA (Claude, pela API da Anthropic): recebe os dados de hoje (dados.ts) e devolve, num JSON com
// esquema fixo, o resumo, a situação, as propostas (cada uma com o porquê e o que se espera) e o que vigiar.
// Não escreve nada: o que fazer com cada proposta decidem as regras (regras.ts) e o modo das Definições.
//
// A chave é a ANTHROPIC_API_KEY, só no worker. Modelo: PILOTO_MODELO (por omissão claude-opus-5-5). Uma volta por dia
// custa uns cêntimos (fica no relatório: ia.custoUsd).

import Anthropic from '@anthropic-ai/sdk';
import { DIAS } from '../sync/criterios';
import type { Prioridade, PropostaIA } from './regras';

export const MODELO = () => process.env.PILOTO_MODELO || 'claude-opus-5-5';
/** Preço por milhão de tokens (entrada, saída) em dólares, para o registo do custo. */
const PRECO: Record<string, [number, number]> = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-fable-5-2': [8, 40] };

export const iaConfigurada = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE);

export class ErroIA extends Error {}

export type RespostaIA = { resumo: string; situacao: string; propostas: PropostaIA[]; vigiar: string[] };

const texto = { type: 'string' };
const lista = { type: 'array', items: texto };
/** Um texto de uma lista fixa, ou vazio quando a alteração não o usa. */
const opcao = (xs: string[]) => ({ type: 'string', enum: ['', ...xs] });

/**
 * O pedido de alteração: os campos de todas as alterações. O esquema estrito pede todos; os que a alteração não usa vão
 * vazios ('' , 0, []), não a null: a API aceita no máximo 16 campos com null ou anyOf (o compilador do esquema fica caro).
 * As regras tiram os vazios antes de validar (semNulos, regras.ts).
 */
const PEDIDO = {
  type: 'object',
  additionalProperties: false,
  required: [
    'accao', 'tipo', 'id', 'estado', 'campanha', 'grupo', 'euros', 'texto', 'correspondencia', 'nivel', 'sempre', 'intervalos', 'incluir', 'excluir', 'presenca',
    'titulos', 'descricoes', 'url', 'caminho1', 'caminho2',
  ],
  properties: {
    accao: { type: 'string', enum: ['estado', 'orcamento', 'negativa', 'palavra', 'cpc', 'correspondencia', 'remover', 'horario', 'zonas', 'presenca', 'anuncio'] },
    tipo: opcao(['campanha', 'grupo', 'palavra', 'anuncio']),
    id: texto,
    estado: opcao(['ENABLED', 'PAUSED']),
    campanha: texto,
    grupo: texto,
    euros: { type: 'number' },
    texto,
    correspondencia: opcao(['EXACT', 'PHRASE', 'BROAD']),
    nivel: opcao(['campanha', 'grupo']),
    sempre: { type: 'boolean' },
    intervalos: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['dia', 'de', 'ate'], properties: { dia: { type: 'string', enum: [...DIAS] }, de: { type: 'integer' }, ate: { type: 'integer' } } },
    },
    incluir: lista,
    excluir: lista,
    presenca: opcao(['PRESENCE']),
    titulos: lista,
    descricoes: lista,
    url: texto,
    caminho1: texto,
    caminho2: texto,
  },
};

const ESQUEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['resumo', 'situacao', 'propostas', 'vigiar'],
  properties: {
    resumo: texto,
    situacao: texto,
    propostas: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['pedido', 'porque', 'esperado', 'prioridade'],
        properties: { pedido: PEDIDO, porque: texto, esperado: texto, prioridade: { type: 'string', enum: ['alta', 'media', 'baixa'] } },
      },
    },
    vigiar: { type: 'array', items: texto },
  },
};

const SISTEMA = `És o gestor da conta Google Ads da Yourbox, uma plataforma portuguesa de transportes e entregas feitas por estafetas (serviços urgentes e para empresas). Cada clique pode dar uma lead (um pedido de contacto ou de orçamento na plataforma); uma lead pode dar um cliente; um cliente faz serviços, e cada serviço deixa uma margem. Os dados do "retorno" são reais, da plataforma: leads, clientes, clientes novos, serviços e margem por campanha e por palavra-chave.

Todos os dias recebes os dados da conta e escreves um relatório curto, em português de Portugal, para o Helder (o dono), com as alterações que propões e porquê. Ele decide nas Definições se o piloto só regista (sombra), espera aprovação, ou aplica sozinho o que estiver dentro dos limites. Escreve sempre como se as tuas propostas fossem ser aplicadas.

Como decides:
- O objectivo vem nos dados (campo objectivo) e o tecto mensal nunca se passa. Olha para o gasto do mês e para a projecção.
- Julga pelo retorno real (clientes e margem), não só pelas conversões da Google. Uma palavra-chave que gasta e não dá clientes nem leads em 90 dias é candidata a pausar; uma que dá margem com custo baixo é candidata a mais orçamento ou CPC.
- Não tires conclusões de poucos dados: com menos de uns 20 cliques, ou menos de 3 leads, é ruído. Nesses casos, não proponhas: põe em "vigiar".
- Passos pequenos: no máximo a maior mudança por dia dos limites (em %), em orçamentos e CPC. Melhor pouco e certo do que muito.
- Não desfaças o que se fez nos últimos dias (alteracoesFeitas21dias) sem um motivo claro nos números; e não repitas o que já foi proposto e rejeitado nos relatórios anteriores, salvo se os números mudaram.
- Se as conversões não estão a entrar (conversoes.aEntrar falso), não subas CPC nem orçamentos: a licitação está às cegas. Se as leads caíram (quedaDeLeads), procura a causa nas alterações recentes e propõe voltar atrás no que a explicar.
- Nunca mexas na estratégia de licitação nem nos alvos de CPA ou ROAS: não há alteração para isso. O CPC de uma palavra só conta com licitação manual (MANUAL_CPC); com outra licitação, não proponhas CPC.
- Os termos de pesquisa com custo e sem leads nem conversões, que não têm nada a ver com transportes ou entregas (ex.: emprego, cursos, gratuito, outras cidades fora das zonas), são negativas. Os que convertem e ainda não são palavra-chave (estado NONE) podem juntar-se, de preferência em frase ou exacta.
- Horário e zonas: só com diferenças claras nos números por hora, dia da semana ou zona. As zonas usam os ids de zonasDePortugal ou os das campanhas; a lista de zonas é a completa (as que ficam), não só as que mudam.
- Anúncios novos: só num grupo activo de uma campanha activa, com a força do anúncio fraca ou média, com títulos de desempenho LOW, ou com menos de 2 anúncios activos; no máximo 2 por relatório. Escreve em português de Portugal, para quem precisa de um transporte ou de uma entrega: 10 a 15 títulos de até 30 caracteres (conta os espaços) e 4 descrições de até 90. Mantém os títulos com desempenho BEST e GOOD, troca os LOW, põe as palavras-chave do grupo em alguns títulos, e um ou dois com o que distingue a Yourbox nos textos actuais (rapidez, preço, cobertura). Sem pontos de exclamação nos títulos, sem emojis, sem maiúsculas a mais, sem prometer o que os anúncios actuais não prometem. O url é o dos anúncios do grupo; os caminhos (até 15 caracteres, sem espaços) podem ficar vazios. O anúncio novo junta-se ao antigo: não proponhas pausar o antigo no mesmo relatório.
- No máximo 10 propostas, as mais importantes primeiro. Se não houver nada que valha a pena, não proponhas nada: é uma resposta boa.

Cada proposta:
- pedido: a alteração, com os ids exactamente como vêm nos dados. Os campos que a alteração não usa vão vazios: texto "", número 0, sempre false, listas []. As alterações:
  estado: {tipo: campanha|grupo|palavra|anuncio, id, estado: ENABLED|PAUSED}
  orcamento: {campanha, euros} (por dia)
  negativa: {texto, correspondencia, nivel: campanha|grupo, campanha, grupo (só se nivel grupo)}
  palavra: {texto, correspondencia, grupo, campanha} (uma palavra-chave nova)
  cpc: {id (da palavra), euros} (euros 0: volta ao CPC do grupo)
  correspondencia: {id (da palavra), correspondencia}
  remover: {tipo: palavra, id}
  horario: {campanha, sempre: true} ou {campanha, sempre: false, intervalos: [{dia, de, ate}]} (horas inteiras, 0 a 24)
  zonas: {campanha, incluir: [ids], excluir: [ids]}
  presenca: {campanha, presenca: PRESENCE}
  anuncio: {grupo, campanha, titulos: [...], descricoes: [...], url, caminho1, caminho2} (um anúncio adaptável de pesquisa novo)
- porque: os números que te levam a propor (custo, cliques, leads, clientes, margem, período), em uma ou duas frases.
- esperado: o que deve acontecer e em quanto tempo se vê.
- prioridade: alta, media ou baixa.

resumo: duas a quatro frases, o essencial do dia. situacao: a análise, em parágrafos curtos (gasto e projecção do mês, o que está a dar clientes e margem, o que gasta sem retorno, as conversões). vigiar: o que precisa de mais dados ou de atenção, sem alteração para já.`;

/** Uma volta de análise. Lança ErroIA se a IA recusar, cortar a resposta ou responder fora do esquema. */
export async function analisar(dados: Record<string, unknown>): Promise<{ resposta: RespostaIA; modelo: string; entrada: number; saida: number; custoUsd: number; ms: number }> {
  if (!iaConfigurada()) throw new ErroIA('Falta a ANTHROPIC_API_KEY no worker: o piloto não tem IA.');
  const cliente = new Anthropic({ timeout: 10 * 60_000, maxRetries: 2 });
  const modelo = MODELO();
  const inicio = Date.now();
  const stream = cliente.beta.messages.stream({
    model: modelo,
    max_tokens: 32_000,
    // Se o modelo recusar, a Anthropic repete o pedido noutro modelo, no mesmo pedido.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'high', format: { type: 'json_schema', schema: ESQUEMA } },
    system: SISTEMA,
    messages: [{ role: 'user', content: 'Os dados de hoje (JSON):\n' + JSON.stringify(dados) }],
  });
  const msg = await stream.finalMessage();
  const ms = Date.now() - inicio;
  if (msg.stop_reason === 'refusal') throw new ErroIA('A IA recusou a análise' + (msg.stop_details && 'category' in msg.stop_details ? ' (' + String(msg.stop_details.category) + ')' : '') + '.');
  if (msg.stop_reason === 'max_tokens') throw new ErroIA('A resposta da IA ficou cortada (max_tokens).');
  const bloco = msg.content.find((b) => b.type === 'text');
  if (!bloco || bloco.type !== 'text') throw new ErroIA('A IA não respondeu com texto.');
  let json: unknown;
  try {
    json = JSON.parse(bloco.text);
  } catch {
    throw new ErroIA('A resposta da IA não é JSON.');
  }
  const resposta = lerResposta(json);
  if (!resposta) throw new ErroIA('A resposta da IA não segue o esquema.');
  const entrada = msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0);
  const saida = msg.usage.output_tokens;
  const [pe, ps] = PRECO[msg.model] ?? PRECO[modelo] ?? [4, 20];
  return { resposta, modelo: msg.model, entrada, saida, custoUsd: Math.round(((entrada * pe + saida * ps) / 1e6) * 10_000) / 10_000, ms };
}

const PRIORIDADES: Prioridade[] = ['alta', 'media', 'baixa'];

/** Confirma a forma da resposta (o esquema já a garante; isto apanha o resto). Puro, para os testes. */
export function lerResposta(v: unknown): RespostaIA | null {
  const o = (v ?? {}) as Record<string, unknown>;
  if (typeof o.resumo !== 'string' || typeof o.situacao !== 'string' || !Array.isArray(o.propostas) || !Array.isArray(o.vigiar)) return null;
  const propostas: PropostaIA[] = [];
  for (const x of o.propostas.slice(0, 15) as Record<string, unknown>[]) {
    if (!x || typeof x.pedido !== 'object' || x.pedido === null) return null;
    propostas.push({
      pedido: x.pedido as Record<string, unknown>,
      porque: String(x.porque ?? '').slice(0, 1500),
      esperado: String(x.esperado ?? '').slice(0, 1000),
      prioridade: PRIORIDADES.includes(x.prioridade as Prioridade) ? (x.prioridade as Prioridade) : 'media',
    });
  }
  return {
    resumo: o.resumo.slice(0, 3000),
    situacao: o.situacao.slice(0, 12_000),
    propostas,
    vigiar: o.vigiar.filter((x): x is string => typeof x === 'string').slice(0, 20).map((x) => x.slice(0, 500)),
  };
}
