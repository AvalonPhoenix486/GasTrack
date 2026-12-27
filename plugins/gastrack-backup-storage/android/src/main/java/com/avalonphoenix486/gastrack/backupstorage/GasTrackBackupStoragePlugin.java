package com.avalonphoenix486.gastrack.backupstorage;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Ponte Capacitor para BackupFiles (gravar, conferir, abrir pasta/arquivo). Nunca sobrescreve. */
@CapacitorPlugin(
    name = "GasTrackBackupStorage",
    permissions = { @Permission(alias = "legacyStorage", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }) }
)
public class GasTrackBackupStoragePlugin extends Plugin {

    private BackupFiles files() {
        return new BackupFiles(getContext());
    }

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
            out.put("exists", files().exists(folder, name));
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
            BackupFiles.Saved saved = files().save(folder, name, Base64.decode(data, Base64.DEFAULT));
            JSObject out = new JSObject();
            out.put("name", saved.name);
            out.put("path", saved.path);
            out.put("folderPath", saved.folderPath);
            out.put("uri", saved.uri);
            out.put("size", saved.size);
            out.put("verified", true);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Falha ao gravar o backup: " + e.getMessage(), e);
        }
    }

    /** Abre o app de arquivos na pasta de backups. Sem app que trate o pedido, rejeita (a tela mostra o caminho). */
    @PluginMethod
    public void openFolder(PluginCall call) {
        String folder = safeSegment(call.getString("folder"));
        if (folder == null) {
            call.reject("Pasta invalida");
            return;
        }
        Uri dir = DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:Documents/" + folder);
        Intent intent = new Intent(Intent.ACTION_VIEW)
            .setDataAndType(dir, DocumentsContract.Document.MIME_TYPE_DIR)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        start(call, intent);
    }

    /** Abre o ZIP; sem app que abra ZIP, oferece compartilhar. */
    @PluginMethod
    public void openFile(PluginCall call) {
        String uri = call.getString("uri");
        if (uri == null || !uri.startsWith("content://media/")) {
            call.reject("Arquivo invalido");
            return;
        }
        Uri item = Uri.parse(uri);
        Intent view = new Intent(Intent.ACTION_VIEW).setDataAndType(item, "application/zip")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            getContext().startActivity(view);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            Intent send = new Intent(Intent.ACTION_SEND).setType("application/zip").putExtra(Intent.EXTRA_STREAM, item)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            start(call, Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
    }

    private void start(PluginCall call, Intent intent) {
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("Nenhum aplicativo disponivel para abrir");
        } catch (RuntimeException e) {
            call.reject("Falha ao abrir: " + e.getMessage(), e);
        }
    }

    /** Aceita um nome simples de arquivo ou pasta: sem separadores, sem "..". */
    private static String safeSegment(String s) {
        if (s == null || s.isEmpty() || s.equals(".") || s.equals("..") || s.indexOf('/') >= 0 || s.indexOf('\\') >= 0 || s.indexOf('\0') >= 0) return null;
        return s;
    }
}
