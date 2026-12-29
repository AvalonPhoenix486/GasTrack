/**
 * Hierarquia de navegacao (pura, sem DOM): home < aba < sub-tela de Configuracoes < painel.
 * O botao Voltar da tela, o do Android e o do navegador usam `backTarget`: um unico mecanismo.
 */
import type { SettingsPage, Sheet, Tab } from './view/types.ts';

export interface NavState {
  readonly tab: Tab;
  readonly settingsPage: SettingsPage | null;
  readonly sheet: Sheet;
}

/** Nivel anterior, ou null quando ja esta na raiz (home sem nada aberto): so ai o app pode sair. */
export function backTarget(s: NavState): NavState | null {
  if (s.sheet !== null) return { ...s, sheet: null };
  if (s.settingsPage !== null) return { ...s, settingsPage: null };
  if (s.tab !== 'home') return { ...s, tab: 'home' };
  return null;
}

/** Quantos Voltar faltam ate a raiz. */
export function navDepth(s: NavState): number {
  return (s.tab === 'home' ? 0 : 1) + (s.settingsPage === null ? 0 : 1) + (s.sheet === null ? 0 : 1);
}
