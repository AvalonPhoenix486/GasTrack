package com.avalonphoenix486.gastrack.backupstorage;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Arrays;

/**
 * Grava arquivos em Documents/{pasta}/ e confere o resultado. Sem dependencia do Capacitor (testavel em aparelho).
 * Android 10+ (API 29): MediaStore, sem permissao. Android 9 e anterior: arquivo direto (precisa de WRITE_EXTERNAL_STORAGE).
 * So devolve sucesso depois de reler o arquivo e comparar com o que foi gravado.
 */
public final class BackupFiles {

    /** Resultado verificado: tudo vem do que o Android registrou, nao do que foi pedido. */
    public static final class Saved {
        public final String name;
        /** Ex.: "Documents/GasTrack Backups/GasTrack_Backup_2026-12-27.zip" (RELATIVE_PATH real + nome real). */
        public final String path;
        /** Ex.: "Documents/GasTrack Backups". */
        public final String folderPath;
        /** content:// do item (vazio no Android 9 e anterior). */
        public final String uri;
        public final long size;

        Saved(String name, String folderPath, String uri, long size) {
            this.name = name;
            this.folderPath = folderPath;
            this.path = folderPath + "/" + name;
            this.uri = uri;
            this.size = size;
        }
    }

    private final Context context;

    public BackupFiles(Context context) {
        this.context = context;
    }

    public static String relativePath(String folder) {
        return Environment.DIRECTORY_DOCUMENTS + "/" + folder + "/";
    }

    static File legacyFile(String folder, String name) {
        return new File(new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), folder), name);
    }

    private static Uri collection() {
        return MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
    }

    public boolean exists(String folder, String name) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return legacyFile(folder, name).exists();
        return find(folder, name) != null;
    }

    /** Item do MediaStore (ja concluido, nao pendente) com esse nome na pasta, ou null. */
    public Uri find(String folder, String name) {
        String[] projection = { MediaStore.MediaColumns._ID };
        String selection = MediaStore.MediaColumns.RELATIVE_PATH + "=? AND " + MediaStore.MediaColumns.DISPLAY_NAME + "=?";
        try (Cursor c = context.getContentResolver().query(collection(), projection, selection, new String[] { relativePath(folder), name }, null)) {
            if (c == null || !c.moveToFirst()) return null;
            return android.content.ContentUris.withAppendedId(collection(), c.getLong(0));
        }
    }

    public Saved save(String folder, String name, byte[] bytes) throws IOException {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? saveMediaStore(folder, name, bytes) : saveLegacy(folder, name, bytes);
    }

    private Saved saveMediaStore(String folder, String name, byte[] bytes) throws IOException {
        if (exists(folder, name)) throw new IOException("ja existe um arquivo com esse nome");
        ContentResolver resolver = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, "application/zip");
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath(folder));
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri item = resolver.insert(collection(), values);
        if (item == null) throw new IOException("o Android recusou criar o arquivo");
        try {
            try (OutputStream out = resolver.openOutputStream(item, "w")) {
                if (out == null) throw new IOException("nao foi possivel abrir o arquivo para escrita");
                out.write(bytes);
                out.flush();
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            if (resolver.update(item, done, null, null) != 1) throw new IOException("o Android nao concluiu o arquivo");
            return verify(resolver, item, folder, name, bytes);
        } catch (IOException | RuntimeException e) {
            resolver.delete(item, null, null); // nunca deixa arquivo pela metade nem nao conferido
            throw e;
        }
    }

    /** Le de volta do MediaStore: nome, pasta, tamanho, "nao pendente" e o conteudo byte a byte. */
    private Saved verify(ContentResolver resolver, Uri item, String folder, String name, byte[] bytes) throws IOException {
        String[] projection = { MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.RELATIVE_PATH, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.IS_PENDING };
        String realName;
        String realFolder;
        long size;
        try (Cursor c = resolver.query(item, projection, null, null, null)) {
            if (c == null || !c.moveToFirst()) throw new IOException("o arquivo nao aparece no MediaStore");
            realName = c.getString(0);
            realFolder = c.getString(1);
            size = c.getLong(2);
            if (c.getInt(3) != 0) throw new IOException("o arquivo continua pendente");
        }
        if (!name.equals(realName)) throw new IOException("o Android mudou o nome para " + realName);
        if (realFolder == null || !realFolder.equals(relativePath(folder))) throw new IOException("pasta inesperada: " + realFolder);
        if (size != bytes.length) throw new IOException("tamanho gravado " + size + " difere de " + bytes.length);
        if (!Arrays.equals(readAll(resolver, item), bytes)) throw new IOException("conteudo gravado difere do original");
        return new Saved(realName, realFolder.substring(0, realFolder.length() - 1), item.toString(), size);
    }

    private static byte[] readAll(ContentResolver resolver, Uri item) throws IOException {
        try (InputStream in = resolver.openInputStream(item)) {
            if (in == null) throw new IOException("nao foi possivel reler o arquivo");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    private Saved saveLegacy(String folder, String name, byte[] bytes) throws IOException {
        File file = legacyFile(folder, name);
        File dir = file.getParentFile();
        if (dir == null || (!dir.isDirectory() && !dir.mkdirs())) throw new IOException("nao foi possivel criar a pasta " + dir + " (armazenamento: " + Environment.getExternalStorageState() + ")");
        if (file.exists()) throw new IOException("ja existe um arquivo com esse nome");
        try {
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(bytes);
                out.getFD().sync();
            }
            if (file.length() != bytes.length) throw new IOException("tamanho gravado difere do original");
        } catch (IOException e) {
            file.delete();
            throw e;
        }
        return new Saved(name, Environment.DIRECTORY_DOCUMENTS + "/" + folder, "", file.length());
    }

    /** So para testes de aparelho: remove o arquivo gravado. */
    public void delete(String folder, String name) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) { legacyFile(folder, name).delete(); return; }
        Uri item = find(folder, name);
        if (item != null) context.getContentResolver().delete(item, null, null);
    }
}
