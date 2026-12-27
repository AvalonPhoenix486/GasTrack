/** Registro local do ultimo backup criado (nome, local, data). Nao entra nos backups: descreve o aparelho. */
import type { StorageLike } from '../localStorageRepository.ts';

export const LAST_BACKUP_KEY = 'gastrack.lastBackup';

export interface LastBackup {
  readonly name: string;
  readonly location: string;
  /** ISO 8601 com fuso, o mesmo created_at do JSON. */
  readonly createdAt: string;
  readonly cycles: number;
  /** content:// para abrir o arquivo; vazio quando nao ha como abrir. */
  readonly uri: string;
  readonly size: number;
}

export class LastBackupStore {
  private readonly getStorage: () => StorageLike;

  constructor(getStorage: () => StorageLike) {
    this.getStorage = getStorage;
  }

  load(): LastBackup | null {
    try {
      const raw = this.getStorage().getItem(LAST_BACKUP_KEY);
      if (raw === null) return null;
      const v = JSON.parse(raw) as Record<string, unknown>;
      if (typeof v['name'] !== 'string' || typeof v['location'] !== 'string' || typeof v['createdAt'] !== 'string' || typeof v['cycles'] !== 'number') return null;
      return {
        name: v['name'], location: v['location'], createdAt: v['createdAt'], cycles: v['cycles'],
        uri: typeof v['uri'] === 'string' ? v['uri'] : '', size: typeof v['size'] === 'number' ? v['size'] : 0,
      };
    } catch {
      return null;
    }
  }

  /** Falhar aqui nao invalida o backup ja gravado: so some o resumo da tela. */
  save(info: LastBackup): boolean {
    try {
      this.getStorage().setItem(LAST_BACKUP_KEY, JSON.stringify(info));
      return true;
    } catch {
      return false;
    }
  }
}
