// Um erro da Google (ou da rede) em texto para o ecrã, com a ajuda quando se conhece a causa.

import { ErroGoogleAds } from '@/lib/gads/api';
import { ajudaPara } from '@/lib/gads/diagnostico';

export function pesquisarErroLegivel(e: unknown): { texto: string; ajuda?: string } {
  console.error('[gads]', e instanceof Error ? e.message : e);
  const rid = e instanceof ErroGoogleAds && e.requestId ? ' (request-id ' + e.requestId + ')' : '';
  return { texto: (e instanceof Error ? e.message : String(e)) + rid, ajuda: ajudaPara(e) };
}
