package com.avalonphoenix486.gastrack.backupstorage;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/**
 * Grava o ZIP de backup em Documents/{pasta}/ onde o usuario o encontra no gerenciador de arquivos.
 * Android 10+ (API 29): MediaStore, sem permissao. Android 9 e anterior: arquivo direto + WRITE_EXTERNAL_STORAGE.
 * Nunca sobrescreve: se o nome ja existir, falha.
 */
@CapacitorPlugin(
    name = "GasTrackBackupStorage",
    permissions = { @Permission(alias = "legacyStorage", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }) }
)
public class GasTrackBackupStoragePlugin extends Plugin {

    private static final String ZIP_MIME = "application/zip";

    @PluginMethod
    public void exists(PluginCall call) {
        String folder = safeSegment(call.getString("folder"));
        String name = safeSegment(call.getString("name"));
        if (folder == null || name == null) {
            call.reject("Nome ou pasta invalido");
            return;
        }
        try {
            JSObject out = new JSObject();
            out.put("exists", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? existsMediaStore(folder, name) : legacyFile(folder, name).exists());
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Falha ao consultar a pasta de backups: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void save(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && getPermissionState("legacyStorage") != PermissionState.GRANTED) {
            requestPermissionForAlias("legacyStorage", call, "afterPermission");
            return;
        }
        doSave(call);
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        if (getPermissionState("legacyStorage") == PermissionState.GRANTED) doSave(call);
        else call.reject("Permissao de armazenamento negada");
    }

    private void doSave(PluginCall call) {
        String folder = safeSegment(call.getString("folder"));
        String name = safeSegment(call.getString("name"));
        String data = call.getString("data");
        if (folder == null || name == null || data == null) {
            call.reject("Nome, pasta ou dados invalidos");
            return;
        }
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            String path = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? saveMediaStore(folder, name, bytes) : saveLegacy(folder, name, bytes);
            JSObject out = new JSObject();
            out.put("name", name);
            out.put("path", path);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Falha ao gravar o backup: " + e.getMessage(), e);
        }
    }

    /** Aceita um nome simples de arquivo ou pasta: sem separadores, sem "..". */
    private static String safeSegment(String s) {
        if (s == null || s.isEmpty() || s.equals(".") || s.equals("..") || s.indexOf('/') >= 0 || s.indexOf('\\') >= 0 || s.indexOf('\0') >= 0) return null;
        return s;
    }

    private static String relativePath(String folder) {
        return Environment.DIRECTORY_DOCUMENTS + "/" + folder + "/";
    }

    private static File legacyFile(String folder, String name) {
        return new File(new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), folder), name);
    }

    private boolean existsMediaStore(String folder, String name) {
        ContentResolver resolver = getContext().getContentResolver();
        Uri collection = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
        String[] projection = { MediaStore.MediaColumns._ID };
        String selection = MediaStore.MediaColumns.RELATIVE_PATH + "=? AND " + MediaStore.MediaColumns.DISPLAY_NAME + "=?";
        try (Cursor c = resolver.query(collection, projection, selection, new String[] { relativePath(folder), name }, null)) {
            return c != null && c.moveToFirst();
        }
    }

    private String saveMediaStore(String folder, String name, byte[] bytes) throws IOException {
        if (existsMediaStore(folder, name)) throw new IOException("ja existe um arquivo com esse nome");
        ContentResolver resolver = getContext().getContentResolver();
        Uri collection = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, ZIP_MIME);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath(folder));
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri item = resolver.insert(collection, values);
        if (item == null) throw new IOException("o Android recusou criar o arquivo");
        try (OutputStream out = resolver.openOutputStream(item, "w")) {
            if (out == null) throw new IOException("nao foi possivel abrir o arquivo para escrita");
            out.write(bytes);
            out.flush();
        } catch (IOException | RuntimeException e) {
            resolver.delete(item, null, null); // nao deixa arquivo pela metade
            throw e;
        }
        ContentValues done = new ContentValues();
        done.put(MediaStore.MediaColumns.IS_PENDING, 0);
        resolver.update(item, done, null, null);
        return "Documents/" + folder + "/" + name;
    }

    private String saveLegacy(String folder, String name, byte[] bytes) throws IOException {
        File file = legacyFile(folder, name);
        File dir = file.getParentFile();
        if (dir == null || (!dir.isDirectory() && !dir.mkdirs())) throw new IOException("nao foi possivel criar a pasta");
        if (file.exists()) throw new IOException("ja existe um arquivo com esse nome");
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
            out.getFD().sync();
        } catch (IOException e) {
            file.delete();
            throw e;
        }
        return "Documents/" + folder + "/" + name;
    }
}
