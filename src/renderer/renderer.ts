interface PortInfo {
  path: string;
  manufacturer: string;
  vendorId: string;
  productId: string;
  serialNumber: string;
  friendlyName: string;
}

interface DfuOutcome {
  ok: boolean;
  error?: string;
  nodeNum?: number;
  disconnected?: boolean;
}

interface DfuApi {
  listPorts(): Promise<PortInfo[]>;
  enterDfu(portPath: string): Promise<DfuOutcome>;
  onLog(cb: (entry: { port: string; message: string }) => void): void;
}

declare const dfu: DfuApi;

const portListEl = document.getElementById("port-list") as HTMLDivElement;
const logEl = document.getElementById("log") as HTMLDivElement;
const refreshBtn = document.getElementById("refresh") as HTMLButtonElement;

const busyPorts = new Set<string>();

function log(message: string, cls = "") {
  const line = document.createElement("div");
  line.className = `log-line ${cls}`;
  const time = new Date().toLocaleTimeString();
  line.textContent = `[${time}] ${message}`;
  logEl.appendChild(line);
  logEl.scrollTop = logEl.scrollHeight;
}

function portSubtitle(p: PortInfo): string {
  return p.friendlyName || p.manufacturer || "Unknown device";
}

async function refreshPorts() {
  const ports = await dfu.listPorts();
  portListEl.innerHTML = "";

  if (ports.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No serial ports found. Plug in a radio and hit Refresh.";
    portListEl.appendChild(empty);
    return;
  }

  for (const p of ports) {
    const card = document.createElement("div");
    card.className = "port-card";

    const info = document.createElement("div");
    info.className = "port-info";
    const name = document.createElement("div");
    name.className = "port-name";
    name.textContent = p.path;
    const sub = document.createElement("div");
    sub.className = "port-sub";
    sub.textContent = portSubtitle(p);
    info.append(name, sub);

    const btn = document.createElement("button");
    btn.className = "dfu-btn";
    btn.textContent = busyPorts.has(p.path) ? "Working…" : "Enter DFU";
    btn.disabled = busyPorts.has(p.path);
    btn.addEventListener("click", () => triggerDfu(p.path, btn));

    card.append(info, btn);
    portListEl.appendChild(card);
  }
}

async function triggerDfu(portPath: string, btn: HTMLButtonElement) {
  busyPorts.add(portPath);
  btn.disabled = true;
  btn.textContent = "Working…";
  log(`${portPath}: starting DFU sequence…`);

  const result = await dfu.enterDfu(portPath);
  busyPorts.delete(portPath);

  if (result.ok) {
    const node = result.nodeNum ? `!${result.nodeNum.toString(16).padStart(8, "0")}` : "device";
    if (result.disconnected) {
      log(`${portPath}: ${node} rebooted into DFU mode ✔ (nRF52 boards mount a UF2 drive)`, "ok");
    } else {
      log(`${portPath}: DFU command sent to ${node} ✔ — port stayed up; check the device`, "ok");
    }
  } else {
    log(`${portPath}: failed — ${result.error}`, "err");
  }
  await refreshPorts();
}

dfu.onLog(({ port, message }) => log(`${port}: ${message}`));
refreshBtn.addEventListener("click", refreshPorts);
refreshPorts();
