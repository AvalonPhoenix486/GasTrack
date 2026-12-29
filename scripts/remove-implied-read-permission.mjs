import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Capacitor gera este manifesto a cada "cap add". O plugin pede WRITE_EXTERNAL_STORAGE
// somente ate API 28. O manifest merger implica READ_EXTERNAL_STORAGE a partir desse pedido.
// O GasTrack nao usa leitura ampla: a selecao de arquivos e feita pelo Storage Access Framework.
const path = join(process.cwd(), 'android/app/src/main/AndroidManifest.xml');
let xml = readFileSync(path, 'utf8');

if (!/<manifest\b/.test(xml)) throw new Error('AndroidManifest.xml invalido');
if (xml.includes('android.permission.READ_EXTERNAL_STORAGE') && xml.includes('tools:node="remove"')) {
  console.log('OK: remocao de READ_EXTERNAL_STORAGE ja configurada.');
  process.exit(0);
}

xml = xml.replace(/<manifest\b([^>]*)>/, (tag) => {
  if (!tag.includes('xmlns:tools=')) {
    tag = tag.replace(/>$/, ' xmlns:tools="http://schemas.android.com/tools">');
  }
  return tag;
});

const removal = '    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" tools:node="remove" />\n';
xml = xml.replace(/(<uses-permission\b)/, removal + '$1');

if (!xml.includes('tools:node="remove"')) throw new Error('Falha ao inserir regra de remocao');
writeFileSync(path, xml);
console.log('OK: READ_EXTERNAL_STORAGE implicita sera removida no merge do manifesto.');
