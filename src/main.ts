import { app, BrowserWindow, net, protocol } from "electron";
import installExtension, {
  VUEJS_DEVTOOLS_BETA,
} from "electron-devtools-installer";
import log from "electron-log/main";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import path from "path";
import { createIPCHandler } from "electron-trpc/main";
import { updateElectronApp } from "update-electron-app";
import { trackExits } from "./exitGuard";
import { handleSquirrelEvent } from "./squirrelStartup";
import { trcpRouter } from "./trcpRouter";
const isDevelopment = !app.isPackaged;

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (handleSquirrelEvent((error) => log.error("Squirrel event failed", error))) {
  app.quit();
} else if (!app.requestSingleInstanceLock()) {
  // One instance per profile (userData): a second one would run a second migration gate on the same
  // files. The running instance comes to the front instead (see "second-instance" below).
  app.quit();
} else {
  // Initialize the logger to be available in renderer process
  log.initialize();

  if (!isDevelopment) {
    updateElectronApp({
      repo: "sebbi08/sheet-music-viewer",
      notifyUser: false,
      updateInterval: "5min",
      logger: log,
    });
  }

  // Scheme must be registered before the app is ready
  protocol.registerSchemesAsPrivileged([
    {
      scheme: "app",
      privileges: {
        secure: true,
        standard: true,
        supportFetchAPI: true,
        corsEnabled: true,
      },
    },
    {
      scheme: "local-resource",
      privileges: {
        secure: true,
        standard: true,
        supportFetchAPI: true,
        corsEnabled: true,
      },
    },
  ]);

  let mainWindow: BrowserWindow | null;

  app.on("second-instance", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  const createWindow = (): void => {
    // Create the browser window.
    mainWindow = new BrowserWindow({
      title: "sheet-music-viewer",
      height: 600,
      width: 800,
      webPreferences: {
        sandbox: false,
        preload: path.join(__dirname, "preload.cjs"),
      },
    });

    trackExits(mainWindow);
    mainWindow.maximize();

    // and load the index.html of the app.
    if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
      mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
    } else {
      mainWindow.loadFile(
        path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
      );
    }

    if (isDevelopment) {
      mainWindow.webContents.openDevTools();
    }
  };

  // This method will be called when Electron has finished
  // initialization and is ready to create browser windows.
  // Some APIs can only be used after this event occurs.
  app.on("ready", async () => {
    registerLocalResourceProtocol();
    registerAppProtocol();
    // One handler serves all windows. The main process is bundled by Vite, so
    // electron-trpc's own preload script isn't available; we expose it from
    // src/preload.ts instead.
    createIPCHandler({ router: trcpRouter, preload: false });
    if (isDevelopment && !process.env.IS_TEST) {
      // Install Vue Devtools
      try {
        await installExtension(VUEJS_DEVTOOLS_BETA);
      } catch (e) {
        if (e instanceof Error) {
          console.error("Vue Devtools failed to install:", e.toString());
        }
      }
    }
    createWindow();
  });

  function registerLocalResourceProtocol() {
    protocol.handle("local-resource", (request) => {
      const fileURl = request.url.split("url=")[1];
      const decodedUrl = decodeURIComponent(
        Buffer.from(fileURl || "", "base64").toString(),
      );
      // pathToFileURL escapes what a URL would misread in a file name (`#` = fragment, `%`, `?`, spaces).
      return net.fetch(pathToFileURL(decodedUrl).href);
    });
  }

  function registerAppProtocol() {
    protocol.handle("app", async (request) => {
      try {
        const { host, pathname } = new URL(request.url);
        if (host !== "bundle") {
          return new Response("Not found", { status: 404 });
        }

        // Only serve files that are inside the packaged renderer directory.
        const rendererRoot = path.normalize(
          path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}`),
        );
        const filePath = path.normalize(
          path.join(rendererRoot, decodeURIComponent(pathname)),
        );
        if (!filePath.startsWith(rendererRoot + path.sep)) {
          return new Response("Not found", { status: 404 });
        }

        const data = await readFile(filePath);
        const contentTypeByExtension: Record<string, string> = {
          ".wasm": "application/wasm",
          ".js": "text/javascript",
          ".mjs": "text/javascript",
        };
        const contentType =
          contentTypeByExtension[path.extname(filePath)] ??
          "application/octet-stream";

        return new Response(new Uint8Array(data), {
          headers: {
            "content-type": contentType,
            "access-control-allow-origin": "*",
          },
        });
      } catch (error) {
        log.error("Failed to serve app:// resource", error);
        return new Response("Not found", { status: 404 });
      }
    });
  }

  // Quit when all windows are closed, except on macOS. There, it's common
  // for applications and their menu bar to stay active until the user quits
  // explicitly with Cmd + Q.
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  app.on("activate", () => {
    // On OS X it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });

  // In this file you can include the rest of your app's specific main process
  // code. You can also put them in separate files and import them here.
}
