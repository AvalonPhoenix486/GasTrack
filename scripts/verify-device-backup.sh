#!/bin/sh
# Roda no emulador depois do teste instrumentado: confere, pelo shell (como um gerenciador de arquivos),
# que o backup gravado pelo plugin esta de fato em /sdcard/Documents/GasTrack Backups/.
set -eu
DIR="/sdcard/Documents/GasTrack Backups"
NAME="GasTrack_Backup_ci_check.zip"
SDK=$(adb shell getprop ro.build.version.sdk | tr -d '\r')
echo "API $SDK"
adb shell ls -l "$DIR/"
adb shell ls "$DIR/" | tr -d '\r' | grep -qx "$NAME"
adb pull "$DIR/$NAME" /tmp/ci_check.zip
SIZE=$(wc -c < /tmp/ci_check.zip)
echo "tamanho puxado: $SIZE"
[ "$SIZE" -eq 300000 ]
[ "$(head -c 4 /tmp/ci_check.zip | od -An -tx1 | tr -d ' \n')" = "504b0304" ]
if [ "$SDK" -ge 29 ]; then
  adb shell content query --uri content://media/external_primary/file \
    --projection _display_name:relative_path:_size:is_pending:mime_type \
    --where "_display_name='$NAME'" | tee /tmp/ci_mediastore.txt
  grep -q "relative_path=Documents/GasTrack Backups/" /tmp/ci_mediastore.txt
  grep -q "is_pending=0" /tmp/ci_mediastore.txt
  # o mesmo pedido que o botao "Abrir pasta" faz: precisa existir um app que o trate
  OUT=$(adb shell am start -a android.intent.action.VIEW \
    -d "content://com.android.externalstorage.documents/document/primary%3ADocuments%2FGasTrack%20Backups" \
    -t vnd.android.document/directory 2>&1 || true)
  echo "$OUT"
  ! echo "$OUT" | grep -qi "error\|unable to resolve"
fi
echo "OK: backup visivel em Documents/GasTrack Backups"
