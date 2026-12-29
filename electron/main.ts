import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { app, BrowserWindow, dialog, shell } from 'electron';
import { closeDb } from '../server/db/connection.js';
import { bootstrapDatabase, startNodeServer } from '../server/nodeServer.js';

const APP_DISPLAY_NAME = 'Empório Muniz';
const APP_TITLE = 'Empório Muniz — Gestão ERP & CRM';
const IS_SMOKE_TEST = process.env.EMPORIO_SMOKE_TEST === '1';

app.setName(APP_DISPLAY_NAME);
if (IS_SMOKE_TEST) {
  app.disableHardwareAcceleration();
}
if (process.platform === 'win32') {
  app.setAppUserModelId('br.com.emporiomuniz.erpcrm');
}

let mainWindow: BrowserWindow | null = null;
let httpServer: ReturnType<typeof startNodeServer> | null = null;
let serverUrl = '';

function resolveIconPath(): string | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(app.getAppPath(), 'build', 'icon.ico'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

async function runSmokeTest(win: BrowserWindow, baseUrl: string): Promise<void> {
  const report: Record<string, unknown> = { baseUrl };

  const healthRes = await fetch(`${baseUrl}/api/health`);
  if (healthRes.status !== 200) throw new Error(`Health check falhou: HTTP ${healthRes.status}`);
  report.health = await healthRes.json();

  const brandRes = await fetch(`${baseUrl}/api/settings/public-branding`);
  if (brandRes.status !== 200) throw new Error(`Branding check falhou: HTTP ${brandRes.status}`);
  const brandJson = (await brandRes.json()) as { branding?: { appName?: string } };
  report.brand = brandJson.branding?.appName;

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@emporiomuniz.com.br', password: 'Admin@123' }),
  });
  if (loginRes.status !== 200) throw new Error(`Login falhou: HTTP ${loginRes.status}`);
  const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] ?? '';
  if (!cookie) throw new Error('Cookie de sessão não retornado no login.');
  report.login = true;

  const dashRes = await fetch(`${baseUrl}/api/dashboard`, { headers: { Cookie: cookie } });
  if (dashRes.status !== 200) throw new Error(`Dashboard falhou: HTTP ${dashRes.status}`);
  const dashJson = (await dashRes.json()) as { kpis?: { totalProducts?: number; monthSalesCount?: number } };
  report.dashboard = dashJson.kpis;

  const xlsxRes = await fetch(`${baseUrl}/api/reports/vendas_periodo/excel`, {
    headers: { Cookie: cookie },
  });
  if (xlsxRes.status !== 200) throw new Error(`Excel export falhou: HTTP ${xlsxRes.status}`);
  const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
  if (xlsxBuf.subarray(0, 2).toString() !== 'PK') {
    throw new Error('Arquivo Excel exportado não possui cabeçalho ZIP/OOXML válido.');
  }
  report.excelBytes = xlsxBuf.length;

  // Give React a moment to mount inside BrowserWindow
  let rootLength = 0;
  for (let i = 0; i < 20; i++) {
    rootLength = await win.webContents.executeJavaScript(
      "document.getElementById('root')?.innerHTML.length ?? 0",
    );
    if (rootLength > 0) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  if (rootLength === 0) {
    throw new Error('Interface React não montou no elemento #root.');
  }
  report.reactRootBytes = rootLength;
  report.dbPath = process.env.EMPORIO_DB_PATH;

  console.log(`SMOKE_TEST_OK ${JSON.stringify(report)}`);
}

async function startDesktopApp(): Promise<void> {
  // Persist SQLite database under %APPDATA%\Empório Muniz\data\ so updates never wipe user data
  if (!process.env.EMPORIO_DB_PATH) {
    const dbDir = path.join(app.getPath('userData'), 'data');
    fs.mkdirSync(dbDir, { recursive: true });
    process.env.EMPORIO_DB_PATH = path.join(dbDir, 'emporio-muniz.sqlite');
  }

  const spaDir = path.join(app.getAppPath(), 'dist');
  await bootstrapDatabase({ seedDemo: true });

  httpServer = startNodeServer(0, '127.0.0.1', { spaDir });
  await new Promise<void>((resolve, reject) => {
    httpServer!.once('listening', () => resolve());
    httpServer!.once('error', (err) => reject(err));
  });

  const addr = httpServer.address() as AddressInfo;
  serverUrl = `http://127.0.0.1:${addr.port}`;

  const icon = resolveIconPath();
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: APP_TITLE,
    autoHideMenuBar: true,
    show: false,
    ...(icon ? { icon } : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const consoleErrors: string[] = [];
  mainWindow.webContents.on('console-message', (details) => {
    if (
      details.level === 'error' &&
      !details.message.includes('/api/auth/me') &&
      !details.message.includes('401')
    ) {
      consoleErrors.push(details.message);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`${serverUrl}/api/reports/`)) {
      mainWindow?.webContents.downloadURL(url);
      return { action: 'deny' };
    }
    if (url.startsWith('https://')) {
      void shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'deny' };
  });

  if (!IS_SMOKE_TEST) {
    mainWindow.once('ready-to-show', () => {
      mainWindow?.show();
    });
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(serverUrl);

  if (IS_SMOKE_TEST) {
    await runSmokeTest(mainWindow, serverUrl);
    if (consoleErrors.length > 0) {
      console.error('SMOKE_TEST_CONSOLE_ERRORS', consoleErrors);
    }
    cleanupAndExit(0);
  }
}

function cleanup(): void {
  if (httpServer) {
    try {
      httpServer.close();
    } catch {
      // ignore close errors
    }
    httpServer = null;
  }
  closeDb();
}

function cleanupAndExit(code: number): void {
  cleanup();
  app.exit(code);
}

const gotSingleInstanceLock = IS_SMOKE_TEST ? true : app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('before-quit', () => {
    cleanup();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app
    .whenReady()
    .then(() => startDesktopApp())
    .catch((err) => {
      const message = err instanceof Error ? err.stack || err.message : String(err);
      console.error('[Empório Muniz Desktop] Falha ao iniciar:', message);
      if (IS_SMOKE_TEST) {
        cleanupAndExit(1);
        return;
      }
      dialog.showErrorBox(
        'Erro ao iniciar o Empório Muniz',
        `Não foi possível inicializar o aplicativo:\n\n${err instanceof Error ? err.message : String(err)}`,
      );
      cleanupAndExit(1);
    });
}
