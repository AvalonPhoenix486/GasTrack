/**
 * Prepara o Android nativo para o build F-Droid sem Node/npm.
 *
 * A CI usa os pacotes travados no package-lock para copiar os módulos Android
 * de Capacitor para dentro de android/. O build F-Droid usa somente essas
 * cópias versionadas, os assets web versionados em www/ e dependências Gradle.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

const root = process.cwd();
const at = (...parts) => join(root, ...parts);
const fail = (message) => {
  console.error(`ERRO: ${message}`);
  process.exit(1);
};

const lock = JSON.parse(readFileSync(at('package-lock.json'), 'utf8'));
const expected = {
  '@capacitor/android': '8.6.2',
  '@capacitor/app': '8.1.0',
};
for (const [name, version] of Object.entries(expected)) {
  const actual = lock.packages?.[`node_modules/${name}`]?.version;
  if (actual !== version) fail(`${name}: esperado ${version}, encontrado ${actual ?? 'ausente'}`);
}

function copyDirectory(source, destination) {
  if (!existsSync(source)) fail(`origem ausente: ${source}`);
  rmSync(destination, { recursive: true, force: true });
  mkdirSync(dirname(destination), { recursive: true });
  cpSync(source, destination, { recursive: true });
}

function copyPath(source, destination) {
  if (!existsSync(source)) fail(`origem ausente: ${source}`);
  mkdirSync(dirname(destination), { recursive: true });
  cpSync(source, destination, { recursive: true });
}

const capacitorAndroid = at('node_modules/@capacitor/android/capacitor');
const capacitorApp = at('node_modules/@capacitor/app/android');
const nativeAndroid = at('android/capacitor-android');
const nativeApp = at('android/capacitor-app');

copyDirectory(capacitorAndroid, nativeAndroid);
copyPath(at('node_modules/@capacitor/android/LICENSE'), join(nativeAndroid, 'LICENSE'));

rmSync(nativeApp, { recursive: true, force: true });
mkdirSync(nativeApp, { recursive: true });
for (const name of ['build.gradle', 'gradle.properties', 'proguard-rules.pro', 'src']) {
  copyPath(at('node_modules/@capacitor/app/android', name), join(nativeApp, name));
}
copyPath(at('node_modules/@capacitor/app/LICENSE'), join(nativeApp, 'LICENSE'));

writeFileSync(
  at('android/capacitor.settings.gradle'),
  `// Módulos Android de Capacitor versionados no repositório para build sem npm.
include ':capacitor-android'
project(':capacitor-android').projectDir = new File('./capacitor-android')

include ':capacitor-app'
project(':capacitor-app').projectDir = new File('./capacitor-app')

include ':gastrack-backup-storage'
project(':gastrack-backup-storage').projectDir = new File('../plugins/gastrack-backup-storage/android')
`,
  'utf8',
);

const appBuildPath = at('android/app/build.gradle');
let appBuild = readFileSync(appBuildPath, 'utf8');
const marker = '// F-Droid offline web asset staging';
if (appBuild.includes(marker)) appBuild = appBuild.slice(0, appBuild.indexOf(marker)).trimEnd();
appBuild += `

${marker}
def copyWebAssets = tasks.register('copyWebAssets', Copy) {
    from rootProject.file('../www')
    into file('src/main/assets/public')
}
tasks.named('preBuild').configure {
    dependsOn(copyWebAssets)
}
`;
writeFileSync(appBuildPath, appBuild, 'utf8');

// Capacitor CLI copied these during sync. Gradle now recreates them from www/.
rmSync(at('android/app/src/main/assets/public'), { recursive: true, force: true });

const html = readFileSync(at('www/index.html'), 'utf8');
if (!html.includes('js/app/main.js')) fail('www/index.html não referencia js/app/main.js');
if (!existsSync(at('www/js/app/main.js'))) fail('rode npm run build:web antes; www/js/app/main.js ausente');
for (const file of [
  'android/app/src/main/assets/capacitor.config.json',
  'android/app/src/main/assets/capacitor.plugins.json',
]) {
  if (!existsSync(at(file))) fail(`arquivo Capacitor ausente após sync: ${file}`);
}
const registry = readFileSync(at('android/app/src/main/assets/capacitor.plugins.json'), 'utf8');
if (!registry.includes('GasTrackBackupStoragePlugin')) fail('plugin local não aparece no registro Capacitor');

const settings = readFileSync(at('android/capacitor.settings.gradle'), 'utf8');
if (settings.includes('node_modules')) fail('capacitor.settings.gradle ainda depende de node_modules');

console.log('Projeto Android preparado para build sem Node/npm.');
console.log('Capacitor Android 8.6.2 e App 8.1.0 copiados com seus avisos MIT.');
console.log('Assets web serão copiados de www/ pelo Gradle durante preBuild.');
