import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backTarget, navDepth } from './navigation.ts';
import type { NavState } from './navigation.ts';

const home: NavState = { tab: 'home', settingsPage: null, sheet: null };
const back = (s: NavState, n: number): NavState | null => { let cur: NavState | null = s; for (let i = 0; i < n && cur !== null; i++) cur = backTarget(cur); return cur; };

test('raiz: home sem nada aberto nao tem para onde voltar (o app pode sair)', () => {
  assert.equal(backTarget(home), null);
  assert.equal(navDepth(home), 0);
});

test('Configuracoes -> Voltar = home', () => {
  assert.deepEqual(backTarget({ ...home, tab: 'settings' }), home);
});

test('Configuracoes > Idioma: Voltar = Configuracoes; Voltar de novo = home; depois, raiz', () => {
  const language: NavState = { tab: 'settings', settingsPage: 'language', sheet: null };
  const settings = backTarget(language);
  assert.deepEqual(settings, { tab: 'settings', settingsPage: null, sheet: null });
  assert.deepEqual(backTarget(settings!), home);
  assert.equal(back(language, 3), null);
});

test('painel aberto fecha antes de sair da tela (inicio e dentro de sub-tela)', () => {
  assert.deepEqual(backTarget({ ...home, sheet: { kind: 'start' } }), home);
  const inData: NavState = { tab: 'settings', settingsPage: 'data', sheet: { kind: 'clear' } };
  assert.deepEqual(backTarget(inData), { tab: 'settings', settingsPage: 'data', sheet: null });
});

test('outras abas voltam para a home (nao ficam presas nem fecham o app)', () => {
  for (const tab of ['history', 'stats', 'forecast'] as const) {
    assert.deepEqual(backTarget({ ...home, tab }), home);
    assert.equal(navDepth({ ...home, tab }), 1);
  }
});

test('profundidade = numero de Voltar ate a raiz, para qualquer combinacao', () => {
  const tabs = ['home', 'history', 'stats', 'forecast', 'settings'] as const;
  for (const tab of tabs) for (const settingsPage of [null, 'language'] as const) for (const sheet of [null, { kind: 'start' }] as const) {
    if (tab !== 'settings' && settingsPage !== null) continue; // estado inalcancavel
    const s: NavState = { tab, settingsPage, sheet };
    let steps = 0; let cur: NavState | null = s;
    while ((cur = backTarget(cur)) !== null) steps += 1;
    assert.equal(steps, navDepth(s), JSON.stringify(s));
  }
});
