/**
 * Onde o ZIP e guardado. No Android: plugin nativo (MediaStore: Documents/GasTrack Backups, sem permissao em
 * Android 10+). No navegador: download. O restante do app so conhece BackupStore.
 */
import { BACKUP_FOLDER } from './service.ts';
import { BackupArchiveError } from './format.ts';

export interface SavedBackup {
  readonly name: string;
  /** Onde o Android gravou, como informado pelo sistema (ex.: "Documents/GasTrack Backups/arquivo.zip"). */
  readonly location: string;
  /** content:// do arquivo (vazio fora do Android moderno). */
  readonly uri: string;
  readonly size: number;
}

export interface BackupStore {
  exists(name: string): Promise<boolean>;
  /** Nunca sobrescreve: se o nome existir, falha. */
  save(name: string, bytes: Uint8Array): Promise<SavedBackup>;
}

/** Contrato do plugin nativo GasTrackBackupStorage (plugins/gastrack-backup-storage). */
export interface NativeBackupPlugin {
  exists(options: { folder: string; name: string }): Promise<{ exists: boolean }>;
  /** Resolve so depois de reler o arquivo no armazenamento e conferir nome, pasta, tamanho e conteudo. */
  save(options: { folder: string; name: string; data: string }): Promise<{ name: string; path: string; uri: string; size: number }>;
  openFolder(options: { folder: string }): Promise<void>;
  openFile(options: { uri: string }): Promise<void>;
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
        return { name: r.name, location: r.path, uri: r.uri, size: r.size };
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
        return Promise.resolve({ name, location: 'Downloads', uri: '', size: bytes.length });
      } catch (error) {
        return Promise.reject(new BackupArchiveError('storage', String(error)));
      }
    },
  };
}
