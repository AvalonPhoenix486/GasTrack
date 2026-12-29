package com.avalonphoenix486.gastrack.backupstorage;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.Manifest;
import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;

import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import androidx.test.rule.GrantPermissionRule;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Random;

/**
 * Teste no aparelho/emulador: grava de verdade no MediaStore (ou em arquivo, no Android 9) e confere o que o sistema registrou.
 * O arquivo "GasTrack_Backup_ci_check.zip" fica na pasta de proposito: o workflow o confere depois pelo shell (adb),
 * que enxerga o armazenamento como um gerenciador de arquivos.
 */
@RunWith(AndroidJUnit4.class)
public class BackupFilesInstrumentedTest {
    static final String FOLDER = "GasTrack Backups";
    static final String KEEP = "GasTrack_Backup_ci_check.zip";

    /** Android 9 e anterior: o app pede esta permissao em tempo de execucao; o teste ja a recebe. */
    @Rule
    public GrantPermissionRule permission = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
        ? GrantPermissionRule.grant(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        : GrantPermissionRule.grant();

    private Context context;
    private BackupFiles files;

    @Before
    public void setUp() {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        files = new BackupFiles(context);
    }

    private static byte[] zipLikeBytes(int n, long seed) {
        byte[] b = new byte[n];
        new Random(seed).nextBytes(b);
        b[0] = 'P'; b[1] = 'K'; b[2] = 3; b[3] = 4;
        return b;
    }

    private String queryString(Uri item, String column) {
        try (Cursor c = context.getContentResolver().query(item, new String[] { column }, null, null, null)) {
            assertNotNull(c);
            assertTrue(c.moveToFirst());
            return c.getString(0);
        }
    }

    private byte[] read(Uri item) throws IOException {
        try (InputStream in = context.getContentResolver().openInputStream(item)) {
            assertNotNull(in);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    @Test
    public void savesIntoPublicDocumentsFolderAndReportsTheRealLocation() throws Exception {
        files.delete(FOLDER, KEEP);
        byte[] data = zipLikeBytes(300_000, 1);
        BackupFiles.Saved saved = files.save(FOLDER, KEEP, data);

        assertEquals(KEEP, saved.name);
        assertEquals("Documents/GasTrack Backups", saved.folderPath);
        assertEquals("Documents/GasTrack Backups/" + KEEP, saved.path);
        assertEquals(data.length, saved.size);
        assertTrue(files.exists(FOLDER, KEEP));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            Uri item = Uri.parse(saved.uri);
            assertEquals("Documents/GasTrack Backups/", queryString(item, MediaStore.MediaColumns.RELATIVE_PATH));
            assertEquals(KEEP, queryString(item, MediaStore.MediaColumns.DISPLAY_NAME));
            assertEquals("0", queryString(item, MediaStore.MediaColumns.IS_PENDING));
            assertEquals("application/zip", queryString(item, MediaStore.MediaColumns.MIME_TYPE));
            // caminho real no armazenamento compartilhado (o que um gerenciador de arquivos mostra)
            String dataPath = queryString(item, MediaStore.MediaColumns.DATA);
            assertTrue(dataPath, dataPath.endsWith("/Documents/GasTrack Backups/" + KEEP));
            assertArrayEquals(data, read(item));
        }
    }

    @Test
    public void neverOverwritesAnExistingFile() throws Exception {
        String name = "GasTrack_Backup_ci_overwrite.zip";
        files.delete(FOLDER, name);
        byte[] first = zipLikeBytes(1000, 2);
        BackupFiles.Saved saved = files.save(FOLDER, name, first);
        try {
            files.save(FOLDER, name, zipLikeBytes(1000, 3));
            fail("segunda gravacao com o mesmo nome deveria falhar");
        } catch (IOException expected) {
            // esperado
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) assertArrayEquals(first, read(Uri.parse(saved.uri)));
        files.delete(FOLDER, name);
        assertFalse(files.exists(FOLDER, name));
    }

    @Test
    public void twoBackupsOnTheSameDayCoexist() throws Exception {
        String a = "GasTrack_Backup_ci_day.zip";
        String b = "GasTrack_Backup_ci_day_074605.zip";
        files.delete(FOLDER, a);
        files.delete(FOLDER, b);
        files.save(FOLDER, a, zipLikeBytes(500, 4));
        assertFalse(files.exists(FOLDER, b));
        files.save(FOLDER, b, zipLikeBytes(600, 5));
        assertTrue(files.exists(FOLDER, a));
        assertTrue(files.exists(FOLDER, b));
        files.delete(FOLDER, a);
        files.delete(FOLDER, b);
    }
}
