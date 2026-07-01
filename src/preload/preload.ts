import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("dfu", {
  listPorts: () => ipcRenderer.invoke("list-ports"),
  enterDfu: (portPath: string) => ipcRenderer.invoke("enter-dfu", portPath),
  onLog: (cb: (entry: { port: string; message: string }) => void) => {
    ipcRenderer.on("dfu-log", (_event, entry) => cb(entry));
  },
});
