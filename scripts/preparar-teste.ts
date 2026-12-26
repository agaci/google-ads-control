// Prepara a CONTA DE TESTE da Google com uma estrutura parecida com a real, para experimentar as alterações (fase 2 e
// fase 4): duas campanhas de Pesquisa, dois grupos em cada, palavras-chave com as três correspondências, uma negativa
// e um anúncio por grupo. Numa conta de teste nada é publicado e nada se paga.
//
//   npm run teste:preparar
//
// Corre pelo scripts/teste.mjs (o GADS_CLIENTE_ID do .env.teste.local, a BD yb_gads_teste, sem PERMITIR_ESCRITA_REAL).
// Antes de criar o que quer que seja, a guarda pergunta à Google se a conta é de teste (customer.test_account), com a
// escrita real desligada: na conta real, recusa. Se as campanhas "Teste - ..." já existirem, não cria nada.

import { fechar } from '@/lib/db';
import { mutar, pesquisar } from '@/lib/gads/api';
import { estadoEscrita } from '@/lib/escrita/guarda';

const log = (...x: unknown[]) => console.log('[preparar]', ...x);

type Grupo = { nome: string; cpc: number; palavras: [string, 'EXACT' | 'PHRASE' | 'BROAD'][]; titulos: string[]; descricoes: string[] };
type Campanha = { nome: string; orcamento: number; estado: 'ENABLED' | 'PAUSED'; negativas: string[]; grupos: Grupo[] };

const CAMPANHAS: Campanha[] = [
  {
    nome: 'Teste - URGENTE',
    orcamento: 20,
    estado: 'ENABLED',
    negativas: ['emprego'],
    grupos: [
      {
        nome: 'Envio urgente',
        cpc: 1.2,
        palavras: [
          ['empresa envio urgente', 'BROAD'],
          ['entregas urgentes', 'PHRASE'],
          ['envio urgente lisboa', 'EXACT'],
        ],
        titulos: ['Envios Urgentes em 1 Hora', 'Estafeta Já Disponível', 'Yourbox Entregas Rápidas'],
        descricoes: ['Recolha imediata e entrega no mesmo dia em Lisboa e Porto.', 'Peça o preço em segundos. Sem compromisso.'],
      },
      {
        nome: 'Transportadora',
        cpc: 0.9,
        palavras: [
          ['transportadoras', 'BROAD'],
          ['transportadoras portugal', 'PHRASE'],
          ['transportadora', 'EXACT'],
        ],
        titulos: ['Transportadora de Confiança', 'Entregas em Todo o País', 'Preços Claros e Rápidos'],
        descricoes: ['Encomendas, documentos e cargas. Recolhemos onde estiver.', 'Acompanhe a entrega em tempo real.'],
      },
    ],
  },
  {
    nome: 'Teste - EMPRESAS',
    orcamento: 8,
    estado: 'PAUSED',
    negativas: [],
    grupos: [
      {
        nome: 'Empresas de transporte',
        cpc: 1.5,
        palavras: [
          ['empresas de transporte', 'PHRASE'],
          ['transporte de mercadorias', 'BROAD'],
        ],
        titulos: ['Transporte para Empresas', 'Conta Empresa Yourbox', 'Faturação Mensal'],
        descricoes: ['Estafetas para a sua empresa, todos os dias.', 'Uma conta, todas as entregas, uma fatura por mês.'],
      },
      {
        nome: 'Preços',
        cpc: 0.7,
        palavras: [
          ['preços transportadora', 'PHRASE'],
          ['envio de encomendas preços', 'EXACT'],
        ],
        titulos: ['Veja o Preço do Envio', 'Preços de Transporte', 'Orçamento em Segundos'],
        descricoes: ['Simule o preço da sua entrega sem compromisso.', 'Preço fechado antes de enviar.'],
      },
    ],
  },
];

const micros = (euros: number) => String(Math.round(euros * 1_000_000));
const nomeDe = (r: { results?: { resourceName?: string }[] }, i = 0) => {
  const n = r.results?.[i]?.resourceName;
  if (!n) throw new Error('A Google não devolveu o recurso criado.');
  return n;
};

async function principal() {
  const e = await estadoEscrita(true);
  log('conta ' + e.conta + ': ' + e.motivo);
  if (!e.ligada || !e.teste) throw new Error('Parado: esta conta não é de teste. Não se criou nada.');

  const existentes = await pesquisar<{ campaign?: { name?: string } }>(
    "SELECT campaign.name FROM campaign WHERE campaign.name LIKE 'Teste - %' AND campaign.status != 'REMOVED'",
    15_000,
  );
  if (existentes.length) {
    log('já existem: ' + existentes.map((l) => l.campaign?.name).join(', ') + '. Não se criou nada.');
    return;
  }

  for (const c of CAMPANHAS) {
    const orc = nomeDe(
      await mutar('campaignBudgets', [{ create: { name: c.nome + ' (orçamento)', amountMicros: micros(c.orcamento), deliveryMethod: 'STANDARD', explicitlyShared: false } }], false),
    );
    const camp = nomeDe(
      await mutar(
        'campaigns',
        [
          {
            create: {
              name: c.nome,
              status: c.estado,
              advertisingChannelType: 'SEARCH',
              campaignBudget: orc,
              manualCpc: {},
              networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false, targetPartnerSearchNetwork: false },
              containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
            },
          },
        ],
        false,
      ),
    );
    log('campanha ' + c.nome + ' (' + c.orcamento + ' €/dia, ' + c.estado + ')');

    if (c.negativas.length) {
      await mutar('campaignCriteria', c.negativas.map((t) => ({ create: { campaign: camp, negative: true, keyword: { text: t, matchType: 'BROAD' } } })), false);
      log('  negativas: ' + c.negativas.join(', '));
    }

    for (const g of c.grupos) {
      const grupo = nomeDe(
        await mutar('adGroups', [{ create: { name: g.nome, campaign: camp, status: 'ENABLED', type: 'SEARCH_STANDARD', cpcBidMicros: micros(g.cpc) } }], false),
      );
      await mutar(
        'adGroupCriteria',
        g.palavras.map(([text, matchType]) => ({ create: { adGroup: grupo, status: 'ENABLED', keyword: { text, matchType } } })),
        false,
      );
      await mutar(
        'adGroupAds',
        [
          {
            create: {
              adGroup: grupo,
              status: 'ENABLED',
              ad: {
                finalUrls: ['https://yourbox.pt'],
                responsiveSearchAd: { headlines: g.titulos.map((text) => ({ text })), descriptions: g.descricoes.map((text) => ({ text })) },
              },
            },
          },
        ],
        false,
      );
      log('  grupo ' + g.nome + ': ' + g.palavras.length + ' palavras, 1 anúncio');
    }
  }
  log('pronto. Agora: npm run teste:worker (sincroniza para a yb_gads_teste) e npm run teste:dev (http://localhost:3401).');
}

try {
  await principal();
} catch (e) {
  console.error('[preparar] falhou:', e instanceof Error ? e.message : e);
  const d = (e as { codigos?: string[]; requestId?: string | null }) ?? {};
  if (d.codigos?.length) console.error('[preparar] códigos:', d.codigos.join(', '), d.requestId ? '(request-id ' + d.requestId + ')' : '');
  process.exitCode = 1;
} finally {
  await fechar();
}
