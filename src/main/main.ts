import { app, BrowserWindow, ipcMain } from "electron";
import * as path from "path";
import { SerialPort } from "serialport";
import { enterDfu } from "./meshtastic";

function createWindow() {
  const win = new BrowserWindow({
    width: 580,
    height: 680,
    minWidth: 420,
    minHeight: 480,
    autoHideMenuBar: true,
    backgroundColor: "#14161a",
    webPreferences: {
      preload: path.join(__dirname, "../preload/preload.js"),
    },
  });
  win.loadFile(path.join(__dirname, "../../static/index.html"));
}

app.whenReady().then(() => {
  ipcMain.handle("list-ports", async () => {
    const ports = await SerialPort.list();
    return ports.map((p) => ({
      path: p.path,
      manufacturer: p.manufacturer ?? "",
      vendorId: p.vendorId ?? "",
      productId: p.productId ?? "",
      serialNumber: p.serialNumber ?? "",
      friendlyName: (p as { friendlyName?: string }).friendlyName ?? "",
    }));
  });

  ipcMain.handle("enter-dfu", async (event, portPath: string) => {
    const log = (message: string) => {
      if (!event.sender.isDestroyed()) event.sender.send("dfu-log", { port: portPath, message });
    };
    try {
      const result = await enterDfu(portPath, log);
      return { ok: true as const, ...result };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  });

  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
