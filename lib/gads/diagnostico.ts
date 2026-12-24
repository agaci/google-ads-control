// O estado da ligação à Google Ads, passo a passo, para a página "Ligação" (e para acertar a fase 0 sem adivinhar).
// Gasta UMA operação da quota (a consulta à conta), e só quando alguém abre a página.

import { ErroGoogleAds, pesquisar, VERSAO_API } from './api';
import { clienteId, estadoConta, tokenDeAcesso } from './conta';

export type Passo = { nome: string; ok: boolean; detalhe: string; ajuda?: string };

export type Diagnostico = {
  versao: string;
  passos: Passo[];
  conta?: { nome: string; moeda: string; fuso: string; estado: string; teste: boolean };
};

/** O que fazer, em português, para os erros mais comuns da fase 0 (exportado para os testes). */
export function ajudaPara(e: unknown): string | undefined {
  const texto = e instanceof Error ? e.message : String(e);
  const codigos = e instanceof ErroGoogleAds ? e.codigos.join(' ') : '';
  const tudo = texto + ' ' + codigos;
  if (/SERVICE_DISABLED|has not been used in project|is disabled/i.test(tudo))
    return 'A Google Ads API não está activada no projecto Google Cloud (passo 3 de docs/fase0-acessos.md).';
  if (/DEVELOPER_TOKEN_NOT_APPROVED|test accounts|TEST_ACCOUNT/i.test(tudo))
    return 'O projecto Google Cloud ainda tem só acesso de teste: pedir o nível Explorer (passo 4 de docs/fase0-acessos.md).';
  if (/USER_PERMISSION_DENIED|PERMISSION_DENIED/i.test(tudo))
    return 'A conta de serviço não tem acesso à conta Google Ads: juntá-la como utilizador (passo 6 de docs/fase0-acessos.md). Se pedir aprovação de outro administrador, aprovar.';
  if (/CUSTOMER_NOT_FOUND|INVALID_CUSTOMER_ID/i.test(tudo)) return 'O GADS_CLIENTE_ID não corresponde a nenhuma conta: confirmar os 10 algarismos.';
  if (/invalid_grant|invalid_signature|Invalid JWT/i.test(tudo))
    return 'A Google recusou a chave da conta de serviço: a chave pode ter sido apagada, ou o relógio do servidor está errado. Criar uma chave nova.';
  if (/RESOURCE_EXHAUSTED|QuotaError/i.test(tudo)) return 'Quota diária esgotada: espera-se que a janela de 24 h liberte operações.';
  if (/TimeoutError|aborted|fetch failed|ENOTFOUND|ECONNRESET/i.test(tudo)) return 'Sem resposta da Google a tempo: rede do servidor ou Google em baixo. Tentar de novo.';
  return undefined;
}

type LinhaConta = {
  customer?: { descriptiveName?: string; currencyCode?: string; timeZone?: string; status?: string; testAccount?: boolean };
};

export async function diagnosticar(): Promise<Diagnostico> {
  const passos: Passo[] = [];
  const d: Diagnostico = { versao: VERSAO_API, passos };

  const c = estadoConta();
  passos.push(c.ok ? { nome: 'Conta de serviço', ok: true, detalhe: c.email + ' (projecto ' + c.projecto + ')' } : { nome: 'Conta de serviço', ok: false, detalhe: c.motivo, ajuda: 'Passos 5 e 7 de docs/fase0-acessos.md.' });

  const id = clienteId();
  passos.push(id ? { nome: 'Conta Google Ads', ok: true, detalhe: id.replace(/(\d{3})(\d{3})(\d{4})/, '$1-$2-$3') } : { nome: 'Conta Google Ads', ok: false, detalhe: 'Falta GADS_CLIENTE_ID (10 algarismos, com ou sem hífenes).' });
  if (!c.ok || !id) return d;

  try {
    await tokenDeAcesso();
    passos.push({ nome: 'Token de acesso', ok: true, detalhe: 'A Google aceitou a conta de serviço.' });
  } catch (e) {
    passos.push({ nome: 'Token de acesso', ok: false, detalhe: (e as Error).message, ajuda: ajudaPara(e) });
    return d;
  }

  try {
    const [linha] = await pesquisar<LinhaConta>(
      'SELECT customer.descriptive_name, customer.currency_code, customer.time_zone, customer.status, customer.test_account FROM customer LIMIT 1',
    );
    const cu = linha?.customer ?? {};
    d.conta = { nome: cu.descriptiveName ?? '', moeda: cu.currencyCode ?? '', fuso: cu.timeZone ?? '', estado: cu.status ?? '', teste: !!cu.testAccount };
    passos.push({ nome: 'Leitura da conta', ok: true, detalhe: (cu.descriptiveName ?? '(sem nome)') + ' · ' + (cu.currencyCode ?? '') + ' · ' + (cu.timeZone ?? '') });
  } catch (e) {
    const rid = e instanceof ErroGoogleAds && e.requestId ? ' (request-id ' + e.requestId + ')' : '';
    passos.push({ nome: 'Leitura da conta', ok: false, detalhe: (e as Error).message + rid, ajuda: ajudaPara(e) });
  }
  return d;
}
