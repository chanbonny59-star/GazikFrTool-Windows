const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { Client, Authenticator } = require('minecraft-launcher-core');
const { Auth } = require('msmc');
const { fabric, forge, neoforge } = require('tomate-loaders');

let win, currentAuthorization = null, currentProfile = null, gameProcess = null, launching = false;
const gameDir = () => path.join(app.getPath('userData'), 'minecraft');
const folders = { mods: 'mods', resourcepacks: 'resourcepacks', shaderpacks: 'shaderpacks' };

function send(channel, payload) { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); }
function log(message) { send('launcher-log', String(message)); }
function ensureGameFolders() {
  fs.mkdirSync(gameDir(), { recursive: true });
  for (const folder of Object.values(folders)) fs.mkdirSync(path.join(gameDir(), folder), { recursive: true });
  fs.mkdirSync(path.join(gameDir(), 'versions'), { recursive: true });
}
function makeWindow() {
  win = new BrowserWindow({
    width: 1180, height: 800, minWidth: 940, minHeight: 650,
    backgroundColor: '#09090d', title: 'GazikClient', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}
app.whenReady().then(() => { ensureGameFolders(); makeWindow(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

ipcMain.handle('open-external', async (_, url) => {
  if (typeof url === 'string' && /^https:\/\/(www\.)?(modrinth\.com|curseforge\.com|fabricmc\.net|minecraft\.net)/i.test(url)) await shell.openExternal(url);
});
ipcMain.handle('open-game-folder', async () => { ensureGameFolders(); await shell.openPath(gameDir()); return gameDir(); });

ipcMain.handle('login-offline', async (_, username) => {
  const name = String(username || '').trim();
  if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) throw new Error('Nick musi mieć 3–16 znaków: litery, cyfry lub _.');
  currentAuthorization = Authenticator.getAuth(name);
  currentProfile = { name, mode: 'offline' };
  send('profile', currentProfile);
  log(`Profil offline ustawiony: ${name}. Serwery premium wymagają konta Microsoft.`);
  return currentProfile;
});

ipcMain.handle('login-microsoft', async () => {
  log('Uruchamiam okno autoryzacji Microsoft...');
  try {
    const authManager = new Auth('select_account');
    const xboxManager = await authManager.launch('electron', { width: 520, height: 720, resizable: true });
    const token = await xboxManager.getMinecraft();
    const mcToken = token.mclc();
    if (!mcToken || !token.profile?.name) throw new Error('Konto nie ma profilu Minecraft Java Edition lub Microsoft nie zwrócił profilu.');
    currentAuthorization = mcToken;
    currentProfile = { name: token.profile.name, mode: 'microsoft' };
    send('profile', currentProfile);
    log(`Zalogowano jako ${token.profile.name}.`);
    return currentProfile;
  } catch (e) {
    const detail = e?.stack || e?.message || String(e);
    log(`BŁĄD MICROSOFT AUTH: ${detail}`);
    throw new Error(e?.message || String(e));
  }
});

ipcMain.handle('list-content', async (_, kind) => {
  if (!folders[kind]) throw new Error('Nieznany typ plików.');
  ensureGameFolders();
  const dir = path.join(gameDir(), folders[kind]);
  return fs.readdirSync(dir, { withFileTypes: true }).filter(x => x.isFile()).map(x => {
    const full = path.join(dir, x.name);
    return { name: x.name, enabled: !x.name.endsWith('.disabled'), size: fs.statSync(full).size };
  });
});
ipcMain.handle('add-content', async (_, kind) => {
  if (!folders[kind]) throw new Error('Nieznany typ plików.');
  const filters = kind === 'mods'
    ? [{ name: 'Mody Minecraft', extensions: ['jar'] }]
    : [{ name: 'Resource packi i shadery', extensions: ['zip'] }, { name: 'Wszystkie pliki', extensions: ['*'] }];
  const picked = await dialog.showOpenDialog(win, { title: 'Wybierz pliki do dodania', properties: ['openFile', 'multiSelections'], filters });
  if (picked.canceled) return [];
  ensureGameFolders();
  const dir = path.join(gameDir(), folders[kind]);
  for (const src of picked.filePaths) {
    const dest = path.join(dir, path.basename(src));
    if (path.resolve(src) !== path.resolve(dest)) fs.copyFileSync(src, dest);
  }
  log(`Dodano ${picked.filePaths.length} plik(ów) do ${folders[kind]}.`);
  return ipcMain.handlers.get('list-content') ? fs.readdirSync(dir) : [];
});
ipcMain.handle('toggle-mod', async (_, filename) => {
  if (typeof filename !== 'string' || path.basename(filename) !== filename) throw new Error('Nieprawidłowa nazwa pliku.');
  const dir = path.join(gameDir(), 'mods');
  const from = path.join(dir, filename);
  const to = filename.endsWith('.disabled') ? path.join(dir, filename.slice(0, -9)) : path.join(dir, filename + '.disabled');
  if (!fs.existsSync(from)) throw new Error('Nie znaleziono moda.');
  fs.renameSync(from, to);
  return true;
});
ipcMain.handle('remove-content', async (_, kind, filename) => {
  if (!folders[kind] || typeof filename !== 'string' || path.basename(filename) !== filename) throw new Error('Nieprawidłowy plik.');
  const target = path.join(gameDir(), folders[kind], filename);
  if (fs.existsSync(target)) fs.unlinkSync(target);
  return true;
});
ipcMain.handle('list-versions', async () => {
  ensureGameFolders();
  const dir = path.join(gameDir(), 'versions');
  return fs.readdirSync(dir, { withFileTypes: true }).filter(x => x.isDirectory()).map(x => x.name).sort().reverse();
});

ipcMain.handle('launch-game', async (_, settings) => {
  if (launching) throw new Error('Minecraft jest już uruchamiany.');
  if (!currentAuthorization || !currentProfile) throw new Error('Najpierw zaloguj się albo wybierz profil offline.');
  const ram = Math.max(2, Math.min(16, Number(settings?.ram) || 4));
  const version = String(settings?.version || '1.21.4').trim();
  if (!/^\d{1,2}\.\d{1,2}(?:\.\d{1,2})?$/.test(version)) throw new Error('Wpisz poprawną wersję, np. 1.21.4.');
  const loaderName = ['vanilla', 'fabric', 'forge', 'neoforge'].includes(settings?.loader) ? settings.loader : 'fabric';
  ensureGameFolders();
  launching = true;
  send('launch-state', { busy: true, text: `Przygotowywanie Minecraft ${version} ${loaderName}...` });
  log(`Przygotowuję Minecraft ${version} / ${loaderName}, RAM: ${ram} GB.`);
  try {
    const launcher = new Client();
    let config = {};
    if (loaderName !== 'vanilla') {
      const loaders = { fabric, forge, neoforge };
      const api = loaders[loaderName];
      config = await api.getMCLCLaunchConfig({ gameVersion: version, rootPath: gameDir() });
    }
    launcher.on('debug', e => log(e));
    launcher.on('data', e => log(e));
    launcher.on('download', e => log(`Pobrano: ${e}`));
    launcher.on('progress', e => { if (e && typeof e === 'object') send('launch-progress', e); });
    launcher.on('close', code => {
      log(`Minecraft zakończył działanie (kod ${code}).`);
      launching = false; gameProcess = null;
      send('launch-state', { busy: false, text: 'Minecraft został zamknięty.' });
    });
    launcher.on('error', e => log(`BŁĄD GRY: ${e?.message || e}`));
    const options = {
      ...config, authorization: currentAuthorization, root: gameDir(),
      ...(loaderName === 'vanilla' ? { version: { number: version, type: 'release' } } : {}),
      memory: { min: '2G', max: `${ram}G` },
      window: { width: 1280, height: 720, fullscreen: false }
    };
    gameProcess = await launcher.launch(options);
    log('Polecenie uruchomienia gry zostało przekazane.');
    return { started: true };
  } catch (e) {
    launching = false;
    send('launch-state', { busy: false, text: 'Nie udało się uruchomić gry.' });
    log(`BŁĄD STARTU: ${e?.stack || e?.message || e}`);
    throw new Error(e?.message || String(e));
  }
});
