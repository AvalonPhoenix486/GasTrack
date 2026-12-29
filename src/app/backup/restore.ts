/**
 * Restauracao transacional: guarda o estado anterior, aplica, e se QUALQUER passo falhar devolve o estado
 * anterior. Os dados do backup ja foram validados por inspectBackup antes de chegar aqui.
 */
import { BackupArchiveError } from './format.ts';
import type { BackupContent } from './format.ts';
import type { Settings } from '../settings.ts';
import type { ThemePreference } from '../preferences.ts';

export interface RestorePorts<Snapshot> {
  /** Copia (valores brutos) de tudo o que a restauracao pode mudar. */
  snapshot(): Snapshot;
  replaceCycles(cycles: BackupContent['cycles']): Promise<void>;
  /** false = nao gravou. */
  saveSettings(settings: Settings): boolean;
  saveTheme(theme: ThemePreference): boolean;
  /** Devolve o estado guardado (armazenamento e memoria). */
  rollback(snapshot: Snapshot): Promise<void>;
}

export async function restoreBackup<S>(content: BackupContent, ports: RestorePorts<S>): Promise<void> {
  const before = ports.snapshot();
  try {
    await ports.replaceCycles(content.cycles);
    if (!ports.saveSettings(content.settings)) throw new Error('preferencias nao gravadas');
    if (!ports.saveTheme(content.theme)) throw new Error('tema nao gravado');
  } catch (error) {
    try {
      await ports.rollback(before);
    } catch {
      throw new BackupArchiveError('restore-unrecovered', String(error));
    }
    throw new BackupArchiveError('restore-failed', String(error));
  }
}
