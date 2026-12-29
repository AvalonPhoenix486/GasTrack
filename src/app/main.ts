/** Ponto de entrada no navegador: liga repositorio, controlador, preferencias e tela. */
import { listCycles } from '../core/domain/cycles/index.ts';
import type { CycleChanges, Cycle } from '../core/domain/cycles/index.ts';
import { APP_VERSION } from './appInfo.ts';
import { exportBackup, parseBackup } from './backup.ts';
import { BackupArchiveError } from './backup/format.ts';
import type { BackupContent } from './backup/format.ts';
import { LastBackupStore } from './backup/lastBackup.ts';
import type { LastBackup } from './backup/lastBackup.ts';
import { restoreBackup } from './backup/restore.ts';
import { BACKUP_FOLDER, createBackup, inspectBackup, uniqueZipName } from './backup/service.ts';
import type { InspectedBackup } from './backup/service.ts';
import { browserBackupStore, nativeBackupStore } from './backup/store.ts';
import type { BackupStore, NativeBackupPlugin } from './backup/store.ts';
import { GasTrackController } from './controller.ts';
import { messagesFor, resolveLocale } from './i18n/index.ts';
import { backTarget, navDepth } from './navigation.ts';
import { LocalStorageCycleRepository, STORAGE_KEY } from './localStorageRepository.ts';
import { localCivilDate } from './localDate.ts';
import { describeError } from './messages.ts';
import { THEME_KEY, ThemeStore, nextTheme } from './preferences.ts';
import {
  applyAppearance, bind, copyText, downloadBytes, downloadText, focusView, onBecameVisible, render, runSplash, setBusy, showError, showNotice, showToast,
} from './render.ts';
import type { Extras, Sheet, UiState } from './render.ts';
import { buildScreen } from './screen.ts';
import { SETTINGS_KEY, SettingsStore, animationsEnabled } from './settings.ts';
import type { Settings } from './settings.ts';

const controller = new GasTrackController(
  new LocalStorageCycleRepository(() => window.localStorage),
  () => crypto.randomUUID(),
);
const themeStore = new ThemeStore(() => window.localStorage);
const settingsStore = new SettingsStore(() => window.localStorage);
const lastBackupStore = new LastBackupStore(() => window.localStorage);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function currentLocale(settings: Settings) {
  return resolveLocale(settings.language, navigator.language);
}

const initialSettings = settingsStore.load();
let ui: UiState = {
  tab: 'home', settingsPage: null, sheet: null, sort: 'recent', yearFilter: 'all', expandedId: null,
  theme: themeStore.load(), settings: initialSettings, locale: currentLocale(initialSettings), importDraft: '', importError: null, backupError: null,
};
let busy = false;
let pendingImport: readonly Cycle[] = [];
/** Backup ZIP ja validado, aguardando a confirmacao. Nada dos dados atuais foi tocado. */
let pendingBackup: InspectedBackup | null = null;
let lastBackup: LastBackup | null = lastBackupStore.load();
let depth = 0; // entradas de historico empurradas (web) para o botao Voltar
let ignorePop = 0;

const messages = () => messagesFor(ui.locale);

function isNativeApp(): boolean {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return cap?.isNativePlatform?.() === true;
}

/** App nativo com o plugin @capacitor/app: ele entrega o Voltar do Android (botao e gesto) a `onDeviceBack`. */
let nativeBack = false;

/** Botao Voltar do navegador (web): cada nivel acima da home ocupa uma entrada do historico. */
function syncHistory(): void {
  if (nativeBack) return; // no Android o Voltar nao usa o historico do WebView
  const need = navDepth(ui);
  while (depth < need) {
    depth += 1;
    window.history.pushState({ gastrack: depth }, '');
  }
  if (depth > need) {
    const diff = depth - need;
    depth = need;
    ignorePop += 1;
    window.history.go(-diff);
  }
}

/** Sobe um nivel. false = ja esta na raiz (nada foi feito). Ocupado: consome o toque sem agir. */
function goBack(): boolean {
  if (busy) return true;
  const target = backTarget(ui);
  if (target === null) return false;
  const tabChanged = target.tab !== ui.tab;
  ui = { ...ui, ...target };
  refresh();
  if (tabChanged) focusView();
  return true;
}

function extras(today: string): Extras {
  const cycles = listCycles(controller.history);
  return {
    exportText: exportBackup(cycles, today),
    canDownload: !isNativeApp(),
    pendingImportCount: pendingImport.length,
    storedCount: cycles.length,
    version: APP_VERSION,
    lastBackup,
    canOpenBackup: isNativeApp(),
    pendingRestore: pendingBackup === null ? null : {
      createdAt: pendingBackup.info.createdAt, appVersion: pendingBackup.info.appVersion,
      formatVersion: pendingBackup.info.formatVersion, summary: pendingBackup.summary,
    },
  };
}

function refresh(): void {
  if (ui.sheet?.kind !== 'restore') pendingBackup = null;
  syncHistory();
  const today = localCivilDate();
  applyAppearance({ theme: ui.theme, animations: animationsEnabled(ui.settings.motion, reducedMotion.matches), locale: ui.locale });
  const screen = buildScreen(controller.history, today, { locale: ui.locale, reminderEnabled: ui.settings.reminderEnabled, noticeDays: ui.settings.noticeDays });
  render(screen, ui, extras(today));
  if (screen.forecast.kind === 'unavailable') console.error('Falha na previsão:', screen.forecast.cause);
}

/** Erro conhecido -> mensagem; desconhecido -> mensagem generica E registro no console (nunca silencioso). */
function fail(error: unknown): void {
  const message = describeError(error, ui.locale);
  if (message === null) {
    console.error(error);
    showError(messages().common.unexpected);
  } else {
    showError(message);
  }
}

/**
 * Executa uma acao que muda dados. Sucesso: fecha o painel e mostra um aviso curto.
 * Falha: o painel continua aberto, com o erro e o que o usuario digitou.
 */
async function act(run: () => Promise<unknown>, success: string): Promise<void> {
  if (busy) return;
  busy = true;
  showError(null);
  setBusy(true);
  let done = false;
  try {
    await run();
    ui = { ...ui, sheet: null };
    done = true;
  } catch (error) {
    fail(error);
  } finally {
    busy = false;
    refresh();
    setBusy(false);
  }
  if (done) showToast(success);
}

function openSheet(sheet: Exclude<Sheet, null>): void {
  if (busy) return;
  ui = { ...ui, sheet };
  refresh();
}

/** Guarda uma preferencia nova, aplica na hora e avisa se nao foi possivel grava-la. */
function updateSettings(patch: Partial<Settings>): void {
  const settings: Settings = { ...ui.settings, ...patch };
  ui = { ...ui, settings, locale: currentLocale(settings) };
  refresh();
  if (!settingsStore.save(settings)) showToast(messages().notices.settingsSaveFailed, 'error');
}

function setTheme(theme: UiState['theme'], announce: boolean): void {
  ui = { ...ui, theme };
  refresh();
  const m = messages();
  if (!themeStore.save(theme)) showToast(m.theme.saveFailed, 'error');
  else if (announce) showToast(m.theme.changed(m.theme[theme]));
}

/** Android: plugin local GasTrackBackupStorage (Documents/GasTrack Backups). Navegador: download. */
function backupStore(): BackupStore {
  if (!isNativeApp()) return browserBackupStore((name, bytes) => downloadBytes(name, bytes, 'application/zip'));
  const cap = (window as unknown as { Capacitor?: { Plugins?: { GasTrackBackupStorage?: NativeBackupPlugin } } }).Capacitor;
  const plugin = cap?.Plugins?.GasTrackBackupStorage;
  if (plugin === undefined) throw new BackupArchiveError('storage', 'plugin GasTrackBackupStorage ausente');
  return nativeBackupStore(plugin);
}

/** Mostra o erro na area de backup. Erro desconhecido tambem vai ao console. */
function backupFail(error: unknown): void {
  const message = describeError(error, ui.locale);
  if (message === null) console.error(error);
  ui = { ...ui, backupError: message ?? messages().common.unexpected };
}

/** Copia consistente: lida de uma vez, com a interface travada (busy), antes de qualquer await. */
function backupContent(): BackupContent {
  return { cycles: listCycles(controller.history), settings: ui.settings, theme: ui.theme };
}

async function createBackupNow(): Promise<void> {
  if (busy) return;
  busy = true;
  setBusy(true);
  ui = { ...ui, backupError: null };
  let done = false;
  try {
    const now = new Date();
    const m = messages();
    const created = createBackup(backupContent(), { now, appVersion: APP_VERSION, messages: m, locale: ui.locale });
    const store = backupStore();
    const name = await uniqueZipName(created.zipName, now, (n) => store.exists(n));
    const saved = await store.save(name, created.zip);
    lastBackup = { name: saved.name, location: saved.location, createdAt: created.createdAt, cycles: created.summary.total, uri: saved.uri, size: saved.size };
    lastBackupStore.save(lastBackup);
    done = true;
  } catch (error) {
    backupFail(error);
  } finally {
    busy = false;
    if (done) ui = { ...ui, sheet: { kind: 'backupDone' } };
    refresh();
    setBusy(false);
  }
}

/** Abre a pasta/arquivo do ultimo backup no app de arquivos do Android. Falha: mostra onde procurar. */
async function openBackup(what: 'folder' | 'file'): Promise<void> {
  try {
    const plugin = (window as unknown as { Capacitor?: { Plugins?: { GasTrackBackupStorage?: NativeBackupPlugin } } }).Capacitor?.Plugins?.GasTrackBackupStorage;
    if (plugin === undefined || lastBackup === null) throw new Error('plugin ausente');
    if (what === 'folder') await plugin.openFolder({ folder: BACKUP_FOLDER });
    else await plugin.openFile({ uri: lastBackup.uri });
  } catch (error) {
    console.warn('Nao foi possivel abrir o backup', error);
    showToast(messages().backup.openFailed, 'error');
  }
}

/** Importar, passo 1: valida o ZIP inteiro e mostra o resumo. Os dados atuais nao sao alterados. */
async function inspectBackupFile(bytes: Uint8Array): Promise<void> {
  if (busy) return;
  busy = true;
  setBusy(true);
  try {
    pendingBackup = await inspectBackup(bytes);
    ui = { ...ui, backupError: null, sheet: { kind: 'restore' } };
  } catch (error) {
    pendingBackup = null;
    console.warn('Backup ZIP recusado', error);
    backupFail(error);
  } finally {
    busy = false;
    refresh();
    setBusy(false);
  }
}

/** Importar, passo 2 (apos a confirmacao): troca os dados; se qualquer passo falhar, volta ao estado anterior. */
async function restorePending(): Promise<void> {
  const pending = pendingBackup;
  if (pending === null) return;
  const content = pending.info.content;
  const keys = [STORAGE_KEY, SETTINGS_KEY, THEME_KEY];
  await restoreBackup(content, {
    snapshot: () => keys.map((k) => [k, window.localStorage.getItem(k)] as const),
    replaceCycles: async (cycles) => { await controller.replaceAll(cycles); },
    saveSettings: (s) => settingsStore.save(s),
    saveTheme: (t) => themeStore.save(t),
    rollback: async (before) => {
      for (const [k, v] of before) { if (v === null) window.localStorage.removeItem(k); else window.localStorage.setItem(k, v); }
      await controller.load();
    },
  });
  pendingBackup = null;
  ui = { ...ui, settings: content.settings, theme: content.theme, locale: currentLocale(content.settings), expandedId: null, yearFilter: 'all', backupError: null };
}

type BackPlugin = { addListener(e: 'backButton', cb: () => void): unknown; exitApp(): unknown };

/** Android: o plugin App (sem listener, o Voltar fecha o app). Na raiz, sai; senao sobe um nivel. */
function registerNativeBack(): void {
  const cap = (window as unknown as { Capacitor?: { Plugins?: { App?: BackPlugin } } }).Capacitor;
  const app = isNativeApp() ? cap?.Plugins?.App : undefined;
  if (app === undefined) return;
  app.addListener('backButton', () => { if (!goBack()) void app.exitApp(); });
  nativeBack = true;
}

async function start(): Promise<void> {
  bind({
    onTab: (tab) => { if (busy) return; ui = { ...ui, tab, settingsPage: null, sheet: null }; refresh(); focusView(); },
    onSettingsPage: (page) => {
      if (page === null) { goBack(); return; } // o Voltar da tela e o do Android: um so mecanismo
      if (busy) return;
      ui = { ...ui, settingsPage: page, importError: null, backupError: null }; refresh(); focusView();
    },
    onOpenSheet: openSheet,
    onCloseSheet: () => { goBack(); },
    onStart: (date) => void act(() => controller.startCycle(date), messages().sheets.started),
    onFinish: (date) => void act(() => controller.finishCycle(date), messages().sheets.finished),
    onChange: (date) => void act(() => controller.registerChange(date), messages().sheets.changed),
    onSaveEdit: (id, startDate, endDate) => {
      const changes: CycleChanges = endDate === undefined ? { startDate } : { startDate, endDate };
      void act(() => controller.updateCycle(id, changes), messages().sheets.updated);
    },
    onConfirmDelete: (id) => void act(() => controller.deleteCycle(id), messages().sheets.deleted),
    onSort: (sort) => { ui = { ...ui, sort }; refresh(); },
    onYear: (yearFilter) => { ui = { ...ui, yearFilter }; refresh(); },
    onToggleExpand: (id) => { ui = { ...ui, expandedId: ui.expandedId === id ? null : id }; refresh(); },
    onQuickTheme: () => setTheme(nextTheme(ui.theme), true),
    onSetTheme: (theme) => setTheme(theme, false),
    onSetLanguage: (language) => updateSettings({ language }),
    onSetMotion: (motion) => updateSettings({ motion }),
    onSetReminder: (reminderEnabled) => updateSettings({ reminderEnabled }),
    onSetNotice: (noticeDays) => updateSettings({ noticeDays }),
    onCopyExport: () => {
      const m = messages();
      void copyText(extras(localCivilDate()).exportText).then((ok) => showToast(ok ? m.settings.dataCopied : m.settings.dataCopyFailed, ok ? 'success' : 'error'));
    },
    onDownloadExport: () => {
      const today = localCivilDate();
      downloadText(`gastrack-${today}.json`, extras(today).exportText);
    },
    // Digitando: so guarda o texto (redesenhar tiraria o foco do campo).
    onImportDraft: (text) => { ui = { ...ui, importDraft: text }; },
    onImportFileText: (text) => { ui = { ...ui, importDraft: text, importError: null }; refresh(); },
    onImportFileFailed: () => { ui = { ...ui, importError: messages().settings.dataFileReadFailed }; refresh(); },
    onImportCheck: () => {
      if (busy) return;
      if (ui.importDraft.trim() === '') { ui = { ...ui, importError: messages().settings.dataImportEmpty }; refresh(); return; }
      try {
        pendingImport = parseBackup(ui.importDraft);
        ui = { ...ui, importError: null, sheet: { kind: 'import' } };
      } catch (error) {
        console.warn('Importação recusada', error);
        ui = { ...ui, importError: describeError(error, ui.locale) ?? messages().common.unexpected };
      }
      refresh();
    },
    onConfirmImport: () => {
      const toImport = pendingImport;
      void act(async () => {
        await controller.replaceAll(toImport);
        pendingImport = [];
        ui = { ...ui, importDraft: '', importError: null, expandedId: null, yearFilter: 'all' };
      }, messages().sheets.imported(toImport.length));
    },
    onCreateBackup: () => void createBackupNow(),
    onOpenBackupFolder: () => void openBackup('folder'),
    onOpenBackupFile: () => void openBackup('file'),
    onBackupFile: (bytes) => void inspectBackupFile(bytes),
    onBackupFileFailed: () => { ui = { ...ui, backupError: messages().backup.fileReadFailed }; refresh(); },
    onConfirmRestore: () => {
      const n = pendingBackup?.summary.total ?? 0;
      const language = pendingBackup?.info.content.settings.language ?? ui.settings.language;
      void act(restorePending, messagesFor(currentLocale({ ...ui.settings, language })).backup.restored(n));
    },
    onConfirmClear: () => void act(async () => {
      await controller.clearAll();
      ui = { ...ui, expandedId: null, yearFilter: 'all' };
    }, messages().sheets.cleared),
  });

  window.addEventListener('popstate', () => {
    if (ignorePop > 0) { ignorePop -= 1; return; }
    if (depth === 0) return;
    depth -= 1;
    goBack();
  });
  registerNativeBack();
  // Ao voltar ao app (ex.: WebView retomado no dia seguinte), recalcula "hoje" e os dias.
  onBecameVisible(() => { if (!busy) refresh(); });
  // Mudou o pedido do sistema por menos movimento: reaplica (so importa no modo automatico).
  reducedMotion.addEventListener('change', () => refresh());

  void runSplash(messages(), animationsEnabled(ui.settings.motion, reducedMotion.matches));
  try {
    const problem = await controller.load();
    const n = messages().notices;
    if (problem?.kind === 'corrupt') showNotice(problem.backedUp ? n.corruptBackedUp : n.corrupt);
    else if (problem?.kind === 'unavailable') showNotice(n.unavailable);
  } catch (error) {
    console.error(error);
    showNotice(messages().notices.loadFailed);
  }
  refresh();
}

void start();
