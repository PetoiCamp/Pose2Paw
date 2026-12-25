// app/ble-uart.js
// BLE serial links Petoi boards use. Pure: takes a GATT server, no DOM.
// Same order as PetoiWebCoding connectBleSerial: Nordic UART first, then JDY-23.

/** ESP32 boards (Quaddle, Nybble Q, Bittle X). */
export const NORDIC_UART = {
  service: "6e400001-b5a3-f393-e0a9-e50e24dcca9e",
  rx: "6e400002-b5a3-f393-e0a9-e50e24dcca9e", // app → robot
  tx: "6e400003-b5a3-f393-e0a9-e50e24dcca9e", // robot → app (notify)
};

/** NyBoard Bluetooth dongle (JDY-23, HM-10 style): one characteristic both ways. */
export const JDY23_UART = { service: 0xffe0, char: 0xffe1 };

export const BLE_OPTIONAL_SERVICES = [NORDIC_UART.service, JDY23_UART.service];

/** Connected GATT server → { kind: "nordic" | "jdy23", rx, tx }. */
export async function openBleUart(server) {
  const nordic = await server.getPrimaryService(NORDIC_UART.service).catch((e) => {
    if (e && e.name === "NotFoundError") return null;
    throw e;
  });
  if (nordic) {
    return {
      kind: "nordic",
      rx: await nordic.getCharacteristic(NORDIC_UART.rx),
      tx: await nordic.getCharacteristic(NORDIC_UART.tx),
    };
  }
  const jdy = await server.getPrimaryService(JDY23_UART.service);
  const ch = await jdy.getCharacteristic(JDY23_UART.char);
  return { kind: "jdy23", rx: ch, tx: ch };
}

/**
 * Text received from the robot. pos() is an absolute position that trimming does not change,
 * so a position saved before a send still works after the buffer is trimmed.
 */
export class SerialLog {
  constructor({ max = 16000, keep = 8000 } = {}) {
    this.max = max;
    this.keep = keep;
    this.text = "";
    this.dropped = 0;
  }
  append(s) {
    this.text += s;
    if (this.text.length > this.max) {
      const cut = this.text.length - this.keep;
      this.text = this.text.slice(cut);
      this.dropped += cut;
    }
  }
  /** Forget the text; positions keep increasing. */
  clear() {
    this.dropped += this.text.length;
    this.text = "";
  }
  pos() {
    return this.dropped + this.text.length;
  }
  /** Text after absolute position p (what is still kept of it). */
  since(p) {
    return this.text.slice(Math.max(0, p - this.dropped));
  }
}

/** Lines that count as a command's echo: "z" toggles random mode and answers z (off) or Z (on). */
export function echoTokens(token) {
  return token === "z" ? ["z", "Z"] : [token];
}

/** Resolve when a complete line equal to token (or one of a list) arrives after fromPos; reject after timeoutMs. */
export async function waitForToken(log, token, timeoutMs, fromPos = log.pos()) {
  const want = Array.isArray(token) ? token : [token];
  const start = Date.now();
  let seen = fromPos;
  let carry = "";
  while (Date.now() - start < timeoutMs) {
    const now = log.pos();
    if (now > seen) {
      const parts = (carry + log.since(seen)).replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
      carry = parts.pop() || "";
      seen = now;
      if (parts.some((l) => want.includes(l.trim()))) return true;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("Token timeout: " + want[0]);
}

/** The command token of a frame: its first byte ("I" for joint frames, "k" for "kup\n"). */
export function frameToken(frame) {
  return String.fromCharCode(frame[0]);
}

/**
 * BLE writer for OpenCatEsp32. The firmware keeps one command buffer and wipes any write that
 * arrives while it is still running the previous command, so each frame waits for its own echo
 * before the next write, including the last frame of a command.
 * A missing echo on a middle frame calls onTimeout and goes on; on the last frame the write
 * rejects ("Token timeout: X"). The queue moves on either way.
 */
export function createEchoPacedWriter(rx, log, { split = (b) => [b], chunkLen = 20, echoMs = () => 1000, onTimeout = () => {} } = {}) {
  let queue = Promise.resolve();
  const send = (chunk) =>
    rx.properties && rx.properties.writeWithoutResponse && typeof rx.writeValueWithoutResponse === "function"
      ? rx.writeValueWithoutResponse(chunk)
      : rx.writeValue(chunk);
  return {
    write(data) {
      const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
      const run = queue.catch(() => {}).then(async () => {
        const frames = split(bytes);
        for (let fi = 0; fi < frames.length; fi++) {
          const frame = frames[fi];
          const tok = frameToken(frame);
          const from = log.pos();
          for (let off = 0; off < frame.length; off += chunkLen) await send(frame.slice(off, off + chunkLen));
          try {
            await waitForToken(log, echoTokens(tok), echoMs(tok), from);
          } catch (e) {
            if (fi === frames.length - 1) throw e;
            onTimeout(tok, fi);
          }
        }
      });
      queue = run;
      return run;
    },
  };
}
