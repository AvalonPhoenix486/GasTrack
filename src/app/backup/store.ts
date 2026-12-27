/**
 * Onde o ZIP e guardado. No Android: plugin nativo (MediaStore: Documents/GasTrack Backups, sem permissao em
 * Android 10+). No navegador: download. O restante do app so conhece BackupStore.
 */
import { BACKUP_FOLDER } from './service.ts';
import { BackupArchiveError } from './format.ts';

export interface SavedBackup {
  readonly name: string;
  /** Texto para mostrar ao usuario: onde encontrar o arquivo. */
  readonly location: string;
}

export interface BackupStore {
  exists(name: string): Promise<boolean>;
  /** Nunca sobrescreve: se o nome existir, falha. */
  save(name: string, bytes: Uint8Array): Promise<SavedBackup>;
}

/** Contrato do plugin nativo GasTrackBackupStorage (plugins/gastrack-backup-storage). */
export interface NativeBackupPlugin {
  exists(options: { folder: string; name: string }): Promise<{ exists: boolean }>;
  save(options: { folder: string; name: string; data: string }): Promise<{ name: string; path: string }>;
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function nativeBackupStore(plugin: NativeBackupPlugin): BackupStore {
  return {
    async exists(name) {
      return (await plugin.exists({ folder: BACKUP_FOLDER, name })).exists;
    },
    async save(name, bytes) {
      try {
        const r = await plugin.save({ folder: BACKUP_FOLDER, name, data: toBase64(bytes) });
        return { name: r.name, location: r.path };
      } catch (error) {
        throw new BackupArchiveError('storage', String(error));
      }
    },
  };
}

export function browserBackupStore(download: (name: string, bytes: Uint8Array) => void): BackupStore {
  return {
    exists: () => Promise.resolve(false),
    save(name, bytes) {
      try {
        download(name, bytes);
        return Promise.resolve({ name, location: 'Downloads' });
      } catch (error) {
        return Promise.reject(new BackupArchiveError('storage', String(error)));
      }
    },
  };
}
