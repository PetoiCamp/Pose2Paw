// tests/ble-uart.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { NORDIC_UART, JDY23_UART, BLE_OPTIONAL_SERVICES, openBleUart } from "../app/ble-uart.js";

const notFound = () => Object.assign(new Error("No such service"), { name: "NotFoundError" });
/** Fake BluetoothRemoteGATTServer: { [serviceId]: { [charId]: characteristic } }. */
function fakeServer(services) {
  return {
    async getPrimaryService(id) {
      const chars = services[id];
      if (!chars) throw notFound();
      return {
        async getCharacteristic(c) {
          if (!chars[c]) throw notFound();
          return chars[c];
        },
      };
    },
  };
}

test("Nordic UART: separate rx and tx", async () => {
  const rx = { id: "rx" }, tx = { id: "tx" };
  const link = await openBleUart(fakeServer({ [NORDIC_UART.service]: { [NORDIC_UART.rx]: rx, [NORDIC_UART.tx]: tx } }));
  assert.equal(link.kind, "nordic");
  assert.equal(link.rx, rx);
  assert.equal(link.tx, tx);
});

test("NyBoard JDY-23: one characteristic both ways", async () => {
  const ch = { id: "ffe1" };
  const link = await openBleUart(fakeServer({ [JDY23_UART.service]: { [JDY23_UART.char]: ch } }));
  assert.equal(link.kind, "jdy23");
  assert.equal(link.rx, ch);
  assert.equal(link.tx, ch);
});

test("Nordic wins when a device offers both", async () => {
  const link = await openBleUart(fakeServer({
    [NORDIC_UART.service]: { [NORDIC_UART.rx]: {}, [NORDIC_UART.tx]: {} },
    [JDY23_UART.service]: { [JDY23_UART.char]: {} },
  }));
  assert.equal(link.kind, "nordic");
});

test("no UART service rejects with NotFoundError", async () => {
  await assert.rejects(openBleUart(fakeServer({})), { name: "NotFoundError" });
});

test("an error other than NotFoundError is not hidden by the fallback", async () => {
  const server = { async getPrimaryService() { throw Object.assign(new Error("GATT down"), { name: "NetworkError" }); } };
  await assert.rejects(openBleUart(server), { name: "NetworkError" });
});

test("requestDevice may open both services", () => {
  assert.deepEqual(BLE_OPTIONAL_SERVICES, [NORDIC_UART.service, JDY23_UART.service]);
});

// ---- Command delivery (plan 2026-12-23-ble-command-delivery) ----
import { SerialLog, waitForToken, frameToken, createEchoPacedWriter } from "../app/ble-uart.js";
import { splitIFrame } from "../app/robot-profiles.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const enc = (s) => new TextEncoder().encode(s);

/**
 * Behaves like OpenCatEsp32 over BLE: a write that arrives while the previous command is still
 * running is wiped by resetCmd() and logged as "Undefined token!" (bleUart.h onWrite, tools.h:197,
 * reaction.h:1562). Otherwise it runs for moveMs(frame), then echoes the token line.
 */
function fakeFirmware(log, moveMs, { echo = true } = {}) {
  const fw = { executed: [], wiped: 0, busy: false };
  fw.rx = {
    properties: { writeWithoutResponse: true },
    async writeValueWithoutResponse(chunk) {
      const frame = Uint8Array.from(chunk);
      if (fw.busy) {
        fw.wiped++;
        return;
      }
      fw.busy = true;
      setTimeout(() => {
        fw.busy = false;
        fw.executed.push(frame);
        if (echo) log.append(String.fromCharCode(frame[0]) + "\r\n");
      }, moveMs(frame));
    },
  };
  return fw;
}

const iFrame = (pairs) => Uint8Array.of(73, ...pairs.flat().map((v) => v & 0xff), 126);
const tenJoints = iFrame([[0, 10], [1, 10], [8, 20], [9, 20], [10, 20], [11, 20], [12, 20], [13, 20], [14, 20], [15, 20]]);
const writerOpts = { split: (b) => splitIFrame(b, 20), echoMs: (tok) => (tok === "I" ? 200 : 400) };

test("SerialLog: positions survive trimming", () => {
  const log = new SerialLog({ max: 1000, keep: 500 });
  log.append("x".repeat(900));
  const pos = log.pos();
  log.append("y".repeat(300) + "\r\nI\r\n");
  assert.ok(log.text.length <= 1000);
  assert.equal(log.pos(), 900 + 300 + 5);
  assert.match(log.since(pos), /\nI\r\n$/);
  assert.equal(log.since(0).length, log.text.length); // dropped text is gone, the rest is there
});

test("waitForToken: finds the echo after a trim; ignores echoes before fromPos", async () => {
  const log = new SerialLog({ max: 100, keep: 50 });
  log.append("I\r\n");
  const pos = log.pos();
  setTimeout(() => log.append("z".repeat(200) + "\r\nI\r\n"), 20);
  assert.equal(await waitForToken(log, "I", 500, pos), true);
  await assert.rejects(waitForToken(log, "I", 60, log.pos()), /Token timeout: I/);
});

test("frameToken: first byte", () => {
  assert.equal(frameToken(tenJoints), "I");
  assert.equal(frameToken(enc("kup\n")), "k");
});

test("two split I commands back to back: every frame runs, none wiped", async () => {
  const log = new SerialLog();
  const fw = fakeFirmware(log, () => 60); // longer than the old fixed 300 ms ratio (scaled)
  const w = createEchoPacedWriter(fw.rx, log, writerOpts);
  assert.equal(splitIFrame(tenJoints, 20).length, 2);
  await Promise.all([w.write(tenJoints), w.write(tenJoints)]);
  assert.equal(fw.wiped, 0);
  assert.equal(fw.executed.length, 4);
});

test("kup right after a split I runs", async () => {
  const log = new SerialLog();
  const fw = fakeFirmware(log, (f) => (f[0] === 73 ? 50 : 30));
  const w = createEchoPacedWriter(fw.rx, log, writerOpts);
  w.write(tenJoints);
  await w.write(enc("kup\n"));
  assert.equal(fw.wiped, 0);
  assert.equal(String.fromCharCode(fw.executed.at(-1)[0]), "k");
});

test("a write resolves only after its last frame's echo", async () => {
  const log = new SerialLog();
  const fw = fakeFirmware(log, () => 40);
  const w = createEchoPacedWriter(fw.rx, log, writerOpts);
  await w.write(tenJoints);
  assert.equal(fw.executed.length, 2);
  assert.equal(log.text, "I\r\nI\r\n");
});

test("no echo: the write rejects after its timeout and the next write still goes out", async () => {
  const log = new SerialLog();
  const fw = fakeFirmware(log, () => 5, { echo: false });
  const w = createEchoPacedWriter(fw.rx, log, { ...writerOpts, echoMs: () => 50 });
  const t0 = Date.now();
  await assert.rejects(w.write(enc("kup\n")), /Token timeout: k/);
  assert.ok(Date.now() - t0 >= 45);
  await assert.rejects(w.write(enc("kup\n")), /Token timeout/);
  assert.equal(fw.executed.length, 2);
});

import { echoTokens } from "../app/ble-uart.js";

test("echoTokens: z echoes as z or Z (Z = random mode turned on); others only themselves", () => {
  assert.deepEqual(echoTokens("z"), ["z", "Z"]);
  assert.deepEqual(echoTokens("I"), ["I"]);
  assert.deepEqual(echoTokens("k"), ["k"]);
});

test("waitForToken: takes a list; a z frame resolves on the robot's Z", async () => {
  const log = new SerialLog({ max: 100, keep: 50 });
  const pos = log.pos();
  setTimeout(() => log.append("Z\r\n"), 20);
  assert.equal(await waitForToken(log, echoTokens("z"), 500, pos), true);
  await assert.rejects(waitForToken(log, "z", 60, log.pos()), /Token timeout: z/);
});
