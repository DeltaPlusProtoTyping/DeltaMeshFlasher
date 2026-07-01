/**
 * Minimal native implementation of the Meshtastic serial client protocol —
 * just enough to identify a radio and ask it to enter DFU mode.
 * No Python / meshtastic CLI required.
 *
 * Serial framing: 0x94 0xC3 <len_hi> <len_lo> <ToRadio protobuf>
 *
 * Protobuf field numbers verified against meshtastic/protobufs (master):
 *   ToRadio:      packet = 1, want_config_id = 3
 *   FromRadio:    my_info = 3, config_complete_id = 7
 *   MyNodeInfo:   my_node_num = 1
 *   MeshPacket:   to = 2 (fixed32), decoded = 4, id = 6 (fixed32)
 *   Data:         portnum = 1, payload = 2
 *   PortNum:      ADMIN_APP = 6
 *   AdminMessage: enter_dfu_mode_request = 21 (bool) — nRF52/RP2040 only
 */
import { SerialPort } from "serialport";

const START1 = 0x94;
const START2 = 0xc3;
const MAX_FRAME_LEN = 512;
const OVERALL_TIMEOUT_MS = 15000;
const REBOOT_GRACE_MS = 4000;

// ---------- protobuf wire-format helpers ----------

function varint(value: number): number[] {
  const out: number[] = [];
  let v = value >>> 0;
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

const tag = (field: number, wire: number) => varint((field << 3) | wire);
const encVarint = (field: number, value: number) => [...tag(field, 0), ...varint(value)];
const encBool = (field: number, value: boolean) => encVarint(field, value ? 1 : 0);

function encFixed32(field: number, value: number): number[] {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(value >>> 0);
  return [...tag(field, 5), ...b];
}

const encBytes = (field: number, payload: number[] | Uint8Array) => [
  ...tag(field, 2),
  ...varint(payload.length),
  ...payload,
];

function readVarint(buf: Buffer, pos: number): [value: number, next: number] {
  let result = 0;
  let shift = 0;
  for (;;) {
    const b = buf[pos++];
    if (b === undefined) throw new Error("truncated varint");
    result += (b & 0x7f) * 2 ** shift; // multiply, not <<, to survive >32-bit varints
    if (!(b & 0x80)) return [result, pos];
    shift += 7;
  }
}

interface Field {
  field: number;
  wire: number;
  value: number;
  bytes?: Buffer;
}

function decodeFields(buf: Buffer): Field[] {
  const fields: Field[] = [];
  let pos = 0;
  while (pos < buf.length) {
    let key: number;
    [key, pos] = readVarint(buf, pos);
    const field = key >>> 3;
    const wire = key & 7;
    if (wire === 0) {
      let value: number;
      [value, pos] = readVarint(buf, pos);
      fields.push({ field, wire, value });
    } else if (wire === 2) {
      let len: number;
      [len, pos] = readVarint(buf, pos);
      if (pos + len > buf.length) throw new Error("truncated bytes field");
      fields.push({ field, wire, value: len, bytes: buf.subarray(pos, pos + len) });
      pos += len;
    } else if (wire === 5) {
      if (pos + 4 > buf.length) throw new Error("truncated fixed32");
      fields.push({ field, wire, value: buf.readUInt32LE(pos) });
      pos += 4;
    } else if (wire === 1) {
      if (pos + 8 > buf.length) throw new Error("truncated fixed64");
      fields.push({ field, wire, value: Number(buf.readBigUInt64LE(pos)) });
      pos += 8;
    } else {
      throw new Error(`unsupported wire type ${wire}`);
    }
  }
  return fields;
}

// ---------- protocol ----------

const frame = (payload: number[]) =>
  Buffer.from([START1, START2, payload.length >> 8, payload.length & 0xff, ...payload]);

export interface DfuResult {
  nodeNum: number;
  /** true if the port dropped after the command — the radio rebooted into DFU */
  disconnected: boolean;
}

/**
 * Open `path`, perform the config handshake to learn the local node number,
 * then send AdminMessage{enter_dfu_mode_request: true} addressed to that node.
 *
 * Resolves once the radio reboots (port drops) or shortly after the command
 * is sent. Rejects if the device never identifies itself as Meshtastic.
 */
export function enterDfu(path: string, log: (message: string) => void): Promise<DfuResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let adminSent = false;
    let myNodeNum: number | undefined;
    let rx = Buffer.alloc(0);
    let graceTimer: NodeJS.Timeout | undefined;

    const port = new SerialPort({ path, baudRate: 115200 }, (err) => {
      if (err) finish(err);
    });

    const timeout = setTimeout(
      () => finish(new Error("Timed out waiting for a Meshtastic response — is this the right port?")),
      OVERALL_TIMEOUT_MS,
    );

    function finish(err?: Error, result?: DfuResult) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (graceTimer) clearTimeout(graceTimer);
      if (port.isOpen) port.close(() => undefined);
      if (err) reject(err);
      else resolve(result!);
    }

    port.on("open", () => {
      log("Port opened, waking radio…");
      // A run of START2 bytes flushes any partial frame the radio-side parser holds.
      port.write(Buffer.alloc(32, START2));
      setTimeout(() => {
        if (settled) return;
        log("Requesting radio info…");
        const wantConfig = encVarint(3 /* want_config_id */, Math.floor(Math.random() * 0xffffffff));
        port.write(frame(wantConfig));
      }, 200);
    });

    port.on("data", (chunk: Buffer) => {
      rx = Buffer.concat([rx, chunk]);
      for (;;) {
        const start = rx.indexOf(START1);
        if (start < 0) {
          rx = Buffer.alloc(0);
          return;
        }
        if (rx.length < start + 4) {
          rx = rx.subarray(start);
          return;
        }
        if (rx[start + 1] !== START2) {
          rx = rx.subarray(start + 1);
          continue;
        }
        const len = (rx[start + 2] << 8) | rx[start + 3];
        if (len > MAX_FRAME_LEN) {
          rx = rx.subarray(start + 1);
          continue;
        }
        if (rx.length < start + 4 + len) {
          rx = rx.subarray(start);
          return;
        }
        const payload = rx.subarray(start + 4, start + 4 + len);
        rx = rx.subarray(start + 4 + len);
        try {
          handleFromRadio(Buffer.from(payload));
        } catch {
          // Malformed / unrelated frame — ignore.
        }
      }
    });

    function handleFromRadio(payload: Buffer) {
      if (adminSent || myNodeNum !== undefined) return;
      for (const f of decodeFields(payload)) {
        if (f.field === 3 /* my_info */ && f.wire === 2 && f.bytes) {
          for (const mf of decodeFields(f.bytes)) {
            if (mf.field === 1 /* my_node_num */ && mf.wire === 0) myNodeNum = mf.value;
          }
        }
      }
      if (myNodeNum !== undefined) sendEnterDfu();
    }

    function sendEnterDfu() {
      if (adminSent || myNodeNum === undefined) return;
      adminSent = true;
      const num = myNodeNum;
      log(`Found Meshtastic node !${num.toString(16).padStart(8, "0")} — sending enter-DFU command…`);

      const admin = encBool(21 /* enter_dfu_mode_request */, true);
      const data = [
        ...encVarint(1 /* portnum */, 6 /* ADMIN_APP */),
        ...encBytes(2 /* payload */, admin),
      ];
      const packet = [
        ...encFixed32(2 /* to */, num),
        ...encBytes(4 /* decoded */, data),
        ...encFixed32(6 /* id */, Math.floor(Math.random() * 0xffffffff)),
      ];
      port.write(frame(encBytes(1 /* packet */, packet)));
      port.drain(() => {
        if (settled) return;
        log("DFU command sent. Waiting for the radio to reboot…");
        // If the port survives the grace period, report success without a
        // confirmed reboot (some boards keep the CDC port alive briefly).
        graceTimer = setTimeout(() => finish(undefined, { nodeNum: num, disconnected: false }), REBOOT_GRACE_MS);
      });
    }

    // After the admin message is sent, a port error/close means the radio
    // rebooted out of the serial app — that's success.
    port.on("error", (err) => {
      if (adminSent) finish(undefined, { nodeNum: myNodeNum ?? 0, disconnected: true });
      else finish(err instanceof Error ? err : new Error(String(err)));
    });
    port.on("close", () => {
      if (adminSent) finish(undefined, { nodeNum: myNodeNum ?? 0, disconnected: true });
      else finish(new Error("Port closed unexpectedly"));
    });
  });
}
