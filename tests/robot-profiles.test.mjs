// tests/robot-profiles.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ROBOT_PROFILES,
  clampToProfile,
  gaitValues,
  fingerMovedFrom,
  fingerEaseWeight,
  fingerLiftValues,
  FINGER_BEND_RANGES,
  FINGER_LIFT_HYSTERESIS,
  fingerLiftThresholds,
  fingerLiftDesired,
  confirmFingerLiftState,
  stepFingerLift,
  FINGER_DIRECTION_HYSTERESIS,
  fingerTiltDeg,
  fingerLiftDesiredFromDirection,
  stepFingerDirectionLift,
  jointPairs,
  encodeCommand,
  robotLineAction,
  splitIFrame,
  profileIdFromReply,
  robotMismatch,
  neckAngles,
  shoulderAngle,
  elbowAngle,
  spineAngle,
  imitationValues,
  fallbackMode,
  TRACK_MODES,
  isFingerMode,
  mirrorHeadTail,
  headTailFollow,
  deadbandUpdate,
  changedEnough,
  flipLikeOriginal,
  sitUpFrames,
  headFollowAngles,
  applyFingerHead,
  thumbSpreadDeg,
  tailFromThumb,
  validThumbRange,
} from "../app/robot-profiles.js";

const Q = ROBOT_PROFILES.quaddle;

/** Decode the way the firmware does (reaction.h:1078-1081): int8 pairs between 'I' and '~'. */
export function decodeI(command) {
  const bytes = JSON.parse(command.slice("bytes:".length));
  assert.equal(bytes[0], "I".charCodeAt(0));
  assert.equal(bytes[bytes.length - 1], 126);
  return bytes.slice(1, -1).map((b) => (b > 127 ? b - 256 : b));
}

test("every profile is self-consistent", () => {
  for (const p of Object.values(ROBOT_PROFILES)) {
    const n = p.jointIds.length;
    assert.equal(ROBOT_PROFILES[p.id], p, `${p.id}: id matches key`);
    assert.equal(p.neutral.length, n, `${p.id}: neutral length`);
    if (p.limits) assert.equal(p.limits.length, n, `${p.id}: limits length`);
    assert.equal(p.gaitJoints.length, 4, `${p.id}: 4 gait joints`);
    for (const id of p.gaitJoints) assert.ok(p.jointIds.includes(id), `${p.id}: gait joint ${id} in jointIds`);
    assert.ok(p.models.length > 0, `${p.id}: models`);
    assert.ok(p.modes.length > 0, `${p.id}: modes`);
    for (const m of p.modes) assert.ok(TRACK_MODES.includes(m), `${p.id}: mode ${m}`);
    if (p.modes.includes("upper")) {
      assert.ok(p.imitation, `${p.id}: imitation constants`);
      // imitationValues() and the neutral seed in updateImitationPoseControl() use this order.
      assert.deepEqual(p.jointIds, [0, 1, 8, 9, 10, 11, 12, 13, 14, 15], `${p.id}: imitation joint order`);
    }
    assert.ok(p.standCmd && typeof p.standCmd.token === "string", `${p.id}: standCmd`);
    assert.equal(p.gaitSigns.length, 4, `${p.id}: 4 gait signs`);
    for (const s of p.gaitSigns) assert.ok(s === 1 || s === -1, `${p.id}: gait sign ±1`);
    assert.deepEqual(clampToProfile(p, p.neutral), p.neutral, `${p.id}: neutral within limits`);
    assert.ok(Array.isArray(p.fingerLift) && p.fingerLift.length === 4, `${p.id}: fingerLift for 4 legs`);
    for (const [leg, targets] of p.fingerLift.entries()) {
      assert.ok(Object.keys(targets).length > 0, `${p.id}: leg ${leg} has a target`);
      for (const [idText, target] of Object.entries(targets)) {
        const id = Number(idText);
        assert.ok(p.jointIds.includes(id), `${p.id}: fingerLift joint ${id} in jointIds`);
        assert.ok(Number.isFinite(target), `${p.id}: fingerLift target finite`);
      }
    }
    if (p.fingerHead) {
      const hc = p.fingerHead;
      assert.ok(p.jointIds.includes(hc.panJoint), `${p.id}: fingerHead pan joint in jointIds`);
      if (hc.tiltJoint != null) assert.ok(p.jointIds.includes(hc.tiltJoint), `${p.id}: fingerHead tilt joint in jointIds`);
    }
  }
});

test("Quaddle neutral round-trips in today's wire format", () => {
  const pairs = decodeI(encodeCommand("I", jointPairs(Q, gaitValues(Q, [0, 0, 0, 0]))));
  assert.deepEqual(pairs, [2, 5, 3, 5, 4, 25, 5, 25]);
});

test("Quaddle gait deltas add to the base, joint for joint", () => {
  assert.deepEqual(gaitValues(Q, [10, -10, 5, -5]), [15, -5, 30, 20]);
});

test("Quaddle negative angle round-trips as the firmware reads it", () => {
  const pairs = decodeI(encodeCommand("I", jointPairs(Q, gaitValues(Q, [10, -10, 5, -5]))));
  assert.deepEqual(pairs, [2, 15, 3, -5, 4, 30, 5, 20]);
});

test("clamp with no limits is int8", () => {
  assert.deepEqual(clampToProfile(Q, [200, -200, 0, 0]), [125, -125, 0, 0]);
});

test("encodeCommand: lowercase stays ASCII", () => {
  assert.equal(encodeCommand("z", ["1"]), "z1");
  assert.equal(encodeCommand("?", []), "?");
});

test("profileIdFromReply reads the ? reply", () => {
  assert.equal(profileIdFromReply("Quaddle\r\nS3_261212\r\n"), "quaddle");
  assert.equal(profileIdFromReply("Bittle\nB_260806\n"), "bittle");
  assert.equal(profileIdFromReply("Bittle X\r\nB_261206\r\n"), "bittleX");
  assert.equal(profileIdFromReply(""), null);
});

test("profileIdFromReply ignores a line that has not ended yet", () => {
  // A reply can arrive in chunks: "Quaddle" before its newline may be the start of a longer MODEL.
  assert.equal(profileIdFromReply("Quaddle"), null);
  assert.equal(profileIdFromReply("noise\r\nQuaddle"), null);
  assert.equal(profileIdFromReply("Quaddle\r"), "quaddle");
});

const P = (x, y) => [x, y, 0];
const NQ = ROBOT_PROFILES.nybbleQ;
// Pose A: square shoulders, arms straight down, nose 1 unit above shoulder mid (camera pixels, y down).
const A = {
  ls: P(1, 0), rs: P(-1, 0), lh: P(1, 3), rh: P(-1, 3),
  le: P(1, 1.5), re: P(-1, 1.5), lw: P(1, 3), rw: P(-1, 3), nose: P(0, -1),
};
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test("neck: upright head gives pan 0, tilt -30", () => {
  const n = neckAngles(A.ls, A.rs, A.nose);
  near(n.neckH, 0);
  near(n.neckV, -30);
});

test("neck: nose toward the left shoulder gives positive pan", () => {
  near(neckAngles(A.ls, A.rs, P(0.5, -1)).neckH, 26.56505117707799);
});

test("shoulder: arm down = 60, arm horizontal = -30", () => {
  near(shoulderAngle(A.ls, A.lh, A.le), 60);
  near(shoulderAngle(A.ls, A.lh, P(2.5, 0)), -30);
});

test("elbow: straight arm = 105", () => {
  near(elbowAngle(A.ls, A.le, A.lw), 105);
});

test("spine: level shoulders = 0; right shoulder raised 24° = +6", () => {
  near(spineAngle(A.ls, A.rs, A.lh, A.rh), 0);
  near(spineAngle(A.ls, P(-1, -0.890457), A.lh, A.rh), 6, 1e-3);
});

test("Nybble Q pose A round-trips through encodeCommand as the firmware reads it", () => {
  const n = neckAngles(A.ls, A.rs, A.nose);
  const ang = {
    neckH: n.neckH,
    neckV: n.neckV,
    shoulderL: shoulderAngle(A.ls, A.lh, A.le),
    shoulderR: shoulderAngle(A.rs, A.rh, A.re),
    elbowL: elbowAngle(A.ls, A.le, A.lw),
    elbowR: elbowAngle(A.rs, A.re, A.rw),
    spine: spineAngle(A.ls, A.rs, A.lh, A.rh),
  };
  const values = clampToProfile(NQ, imitationValues(NQ, ang));
  // Knees 105 clamp to Nybble Q's 80; head tilt -45 + -30 = -75 (at its limit).
  assert.deepEqual(decodeI(encodeCommand("I", jointPairs(NQ, values))),
    [0, 0, 1, -75, 8, 60, 9, 60, 10, -45, 11, -45, 12, 80, 13, 80, 14, -30, 15, -30]);
});

test("Nybble Q handedness: the person's left arm drives the robot's left shoulder (j8)", () => {
  // Unmirrored camera, person facing it: their left shoulder is at larger image x (A.ls).
  // Unlike OpenCat-Imitation, which flips the frame first, the app maps same-side to same-side.
  assert.equal(shoulderAngle(A.ls, A.lh, P(2.5, 0)), -30); // left arm raised sideways
  const ang = {
    neckH: 0, neckV: 0, elbowL: 0, elbowR: 0, spine: 0,
    shoulderL: shoulderAngle(A.ls, A.lh, P(2.5, 0)),
    shoulderR: shoulderAngle(A.rs, A.rh, A.re),
  };
  const v = imitationValues(NQ, ang);
  assert.equal(Math.round(v[NQ.jointIds.indexOf(8)]), -30);
  assert.equal(Math.round(v[NQ.jointIds.indexOf(9)]), 60);
});

test("imitation math stays finite on degenerate landmarks", () => {
  const same = P(0, 0);
  const n = neckAngles(same, same, same);
  for (const x of [n.neckH, n.neckV, shoulderAngle(same, same, same), elbowAngle(same, same, same),
    spineAngle(same, same, same, same)]) assert.ok(Number.isFinite(x), String(x));
  assert.ok(Number.isFinite(neckAngles(A.ls, A.rs, P(0, 0)).neckV)); // nose on the shoulder line
});

test("Nybble Q spine twist moves the back legs in opposite directions", () => {
  const zero = { neckH: 0, neckV: 0, shoulderL: 0, shoulderR: 0, elbowL: 0, elbowR: 0 };
  // order: [0,1,8,9,10,11,12,13,14,15]
  assert.deepEqual(clampToProfile(NQ, imitationValues(NQ, { ...zero, spine: 6 })),
    [0, -45, 0, 0, -39, -51, 0, 0, -33, -27]);
});

test("Nybble Q clamp respects int8 where the firmware limit is wider", () => {
  assert.deepEqual(clampToProfile(NQ, [0, 0, -200, -200, 200, 200, 0, 0, 0, 0]),
    [0, 0, -125, -125, 125, 125, 0, 0, 0, 0]);
});

test("Nybble Q finger deltas move the four shoulders from balance; knees and head hold", () => {
  // [L-index, R-index, R-middle, L-middle] → shoulders 8, 9, 10, 11
  assert.deepEqual(gaitValues(NQ, [10, -10, 5, -5]), [0, 0, 40, 20, -25, -35, 30, 30, -30, -30]);
});

test("gaitSigns flips one leg's swing", () => {
  const flipped = { ...NQ, gaitSigns: [1, 1, -1, 1] };
  assert.deepEqual(gaitValues(flipped, [10, -10, 5, -5]), [0, 0, 40, 20, -35, -35, 30, 30, -30, -30]);
});

test("profileIdFromReply finds Nybble Q", () => {
  assert.equal(profileIdFromReply("noise\r\nNybble Q\r\nB01_261206\r\n"), "nybbleQ");
});

const bytesOf = (command) => new Uint8Array(JSON.parse(command.slice("bytes:".length)));
const asCommand = (bytes) => "bytes:" + JSON.stringify(Array.from(bytes));

test("Nybble Q turns gyro balance off on connect (gb sets it; it is not a toggle)", () => {
  // Same expression the page sends (index.html initCmds map).
  assert.deepEqual(NQ.initCmds.map((c) => c.text || encodeCommand(c.token, c.params)), ["gb", "Xu", "z"]);
});

test("splitIFrame: a 22-byte Nybble Q frame becomes frames of at most 20 bytes, every joint kept", () => {
  const command = encodeCommand("I", jointPairs(NQ, [10, -20, 60, 60, -45, -45, 80, 80, -30, -125]));
  const whole = bytesOf(command);
  assert.equal(whole.length, 22);
  const frames = splitIFrame(whole, 20);
  assert.equal(frames.length, 2);
  for (const f of frames) assert.ok(f.length <= 20, `frame is ${f.length} bytes`);
  assert.deepEqual(frames.flatMap((f) => decodeI(asCommand(f))), decodeI(command));
});

test("splitIFrame leaves short frames and text commands alone", () => {
  const quaddle = bytesOf(encodeCommand("I", jointPairs(Q, gaitValues(Q, [0, 0, 0, 0]))));
  assert.deepEqual(splitIFrame(quaddle, 20), [quaddle]);
  const text = new TextEncoder().encode("gb\n");
  assert.deepEqual(splitIFrame(text, 20), [text]);
});

const NC = ROBOT_PROFILES.nybble;

test("Nybble pose A round-trips through encodeCommand as the firmware reads it", () => {
  const n = neckAngles(A.ls, A.rs, A.nose);
  const ang = {
    neckH: n.neckH,
    neckV: n.neckV,
    shoulderL: shoulderAngle(A.ls, A.lh, A.le),
    shoulderR: shoulderAngle(A.rs, A.rh, A.re),
    elbowL: elbowAngle(A.ls, A.le, A.lw),
    elbowR: elbowAngle(A.rs, A.re, A.rw),
    spine: spineAngle(A.ls, A.rs, A.lh, A.rh),
  };
  const values = clampToProfile(NC, imitationValues(NC, ang));
  // Knees 105 fit classic Nybble's -60..120 (Nybble Q clamps them to 80).
  assert.deepEqual(decodeI(encodeCommand("I", jointPairs(NC, values))),
    [0, 0, 1, -75, 8, 60, 9, 60, 10, -45, 11, -45, 12, 105, 13, 105, 14, -30, 15, -30]);
});

test("Nybble clamps to its own firmware limits", () => {
  assert.deepEqual(clampToProfile(NC, [0, 90, -200, -200, 200, 200, 200, 200, -200, -200]),
    [0, 45, -100, -100, 100, 100, 120, 120, -120, -120]);
});

test("Nybble finger deltas move the four shoulders from balance; knees and head hold", () => {
  assert.deepEqual(gaitValues(NC, [10, -10, 5, -5]), [0, 0, 40, 20, -25, -35, 30, 30, -30, -30]);
});

const BT = ROBOT_PROFILES.bittle;
const BX = ROBOT_PROFILES.bittleX;

test("Quaddle keeps its modes; the Nybble and Bittle families have both Finger modes (Upper Body hidden)", () => {
  assert.deepEqual(Q.modes, ["elbow", "finger", "eye"]); // Finger Step not tested on Quaddle
  assert.deepEqual(NQ.modes, ["finger", "fingerStep"]);
  assert.deepEqual(NC.modes, ["finger", "fingerStep"]);
  assert.deepEqual(BT.modes, ["finger", "fingerStep"]);
  assert.deepEqual(BX.modes, ["finger", "fingerStep"]);
});

test("fingerStep is a track mode, offered wherever finger is except Quaddle (not tested there)", () => {
  assert.ok(TRACK_MODES.includes("fingerStep"));
  for (const p of Object.values(ROBOT_PROFILES)) {
    const expected = p.id === "quaddle" ? false : p.modes.includes("finger");
    assert.equal(p.modes.includes("fingerStep"), expected, p.id);
  }
  assert.equal(fallbackMode(ROBOT_PROFILES.quaddle, "fingerStep"), "finger"); // switching to Quaddle in Finger Step
});

test("isFingerMode: finger and fingerStep only", () => {
  assert.equal(isFingerMode("finger"), true);
  assert.equal(isFingerMode("fingerStep"), true);
  for (const m of ["elbow", "upper", "eye", undefined]) assert.equal(isFingerMode(m), false);
});

test("fallbackMode keeps fingerStep and swaps the two finger modes when one is missing", () => {
  assert.equal(fallbackMode(ROBOT_PROFILES.nybbleQ, "fingerStep"), "fingerStep");
  assert.equal(fallbackMode({ modes: ["finger"] }, "fingerStep"), "finger");
  assert.equal(fallbackMode({ modes: ["fingerStep"] }, "finger"), "fingerStep");
});

test("mirrorHeadTail: on → unchanged; off → pan and tail negated once, tilt kept, nulls kept, input not mutated", () => {
  const head = { pan: 12, tilt: -7 };
  assert.deepEqual(mirrorHeadTail(head, 20, true), { head: { pan: 12, tilt: -7 }, tail: 20 });
  const off = mirrorHeadTail(head, 20, false);
  assert.deepEqual(off, { head: { pan: -12, tilt: -7 }, tail: -20 });
  assert.deepEqual(head, { pan: 12, tilt: -7 }); // cached value untouched
  assert.notEqual(off.head, head); // fresh object
  assert.deepEqual(mirrorHeadTail(null, null, false), { head: null, tail: null });
  assert.deepEqual(mirrorHeadTail({ pan: null, tilt: 3 }, undefined, false), { head: { pan: null, tilt: 3 }, tail: null });
});

test("Bittle and Bittle X: pan-only head follow, legs on shoulders 8-11", () => {
  for (const p of [BT, BX]) {
    assert.equal(p.fingerHead.panJoint, 0, `${p.id}: pan joint`);
    assert.equal(p.fingerHead.tiltJoint, null, `${p.id}: no tilt joint`);
    assert.ok(!p.jointIds.includes(1), `${p.id}: no tilt joint in jointIds`);
    assert.deepEqual(p.gaitJoints, [8, 9, 10, 11], `${p.id}: gait joints`);
    assert.equal(p.fingerTail, undefined, `${p.id}: no tail`);
  }
  assert.equal(profileIdFromReply("Bittle X+VT\n"), "bittleX");
  assert.equal(profileIdFromReply("Bittle RN\n"), null);
});

test("FINGER_BEND_RANGES: four valid per-leg ranges measured from finger-map.mov", () => {
  assert.equal(FINGER_BEND_RANGES.length, 4);
  for (const [i, r] of FINGER_BEND_RANGES.entries()) {
    assert.ok(r.max > r.min, `range ${i}: max > min`);
  }
  assert.deepEqual(FINGER_BEND_RANGES.map((r) => [r.min, r.max]), [[15, 63], [6, 73], [14, 75], [22, 72]]);
});

test("fingerLiftDesired: straight → ground, bent → lifted, middle holds previous", () => {
  for (const r of FINGER_BEND_RANGES) {
    const th = fingerLiftThresholds(r);
    assert.ok(th.landAt < th.liftAt, "land threshold below lift threshold");
    assert.equal(fingerLiftDesired(r.min, r, 1), 0);
    assert.equal(fingerLiftDesired(th.landAt, r, 1), 0);
    assert.equal(fingerLiftDesired(r.max, r, 0), 1);
    assert.equal(fingerLiftDesired(th.liftAt, r, 0), 1);
    const mid = (th.landAt + th.liftAt) / 2;
    assert.equal(fingerLiftDesired(mid, r, 0), 0, "middle holds ground");
    assert.equal(fingerLiftDesired(mid, r, 1), 1, "middle holds lifted");
    assert.equal(fingerLiftDesired(null, r, 1), 1, "missing bend holds");
    assert.equal(fingerLiftDesired(NaN, r, 0), 0, "NaN bend holds");
  }
  const LF = FINGER_BEND_RANGES[0];
  assert.deepEqual(
    Object.fromEntries(Object.entries(fingerLiftThresholds(LF)).map(([k, v]) => [k, Math.round(v)])),
    { liftAt: 34, landAt: 32 }
  );
});

test("confirmFingerLiftState / stepFingerLift: 3 consecutive frames switch, interruptions reset", () => {
  const r = FINGER_BEND_RANGES[0];
  const n = FINGER_LIFT_HYSTERESIS.confirmFrames;
  // Bent frames lift after n consecutive frames
  let state = 0, count = 0;
  for (let k = 1; k <= n; k++) {
    const out = stepFingerLift(state, count, r.max, r);
    state = out.state; count = out.count;
    assert.equal(state, k === n ? 1 : 0, `frame ${k}`);
  }
  // Middle band holds lifted
  for (let k = 0; k < 5; k++) {
    const out = stepFingerLift(state, count, (r.min + r.max) / 2, r);
    state = out.state; count = out.count;
    assert.equal(state, 1);
    assert.equal(count, 0);
  }
  // Straight frames lower after n; interruption with middle resets count
  count = 0;
  for (let k = 1; k < n; k++) {
    const out = stepFingerLift(state, count, r.min, r);
    state = out.state; count = out.count;
    assert.equal(state, 1);
  }
  const reset = stepFingerLift(state, count, (r.min + r.max) / 2, r);
  assert.equal(reset.state, 1);
  assert.equal(reset.count, 0);
  state = reset.state; count = reset.count;
  for (let k = 1; k <= n; k++) {
    const out = stepFingerLift(state, count, r.min, r);
    state = out.state; count = out.count;
    assert.equal(state, k === n ? 0 : 1, `lower frame ${k}`);
  }
  assert.deepEqual(confirmFingerLiftState(1, 1, 2), { state: 1, count: 0 });
});

test("fingerTiltDeg: up=0°, horizontal=90°, down=180°; short segment = null", () => {
  const w = { x: 100, y: 100 };
  assert.ok(Math.abs(fingerTiltDeg(w, { x: 100, y: 50 }) - 0) < 1e-9);
  assert.ok(Math.abs(fingerTiltDeg(w, { x: 150, y: 100 }) - 90) < 1e-9);
  assert.ok(Math.abs(fingerTiltDeg(w, { x: 100, y: 150 }) - 180) < 1e-9);
  assert.equal(fingerTiltDeg(w, { x: 104, y: 104 }), null);
  assert.equal(fingerTiltDeg(null, { x: 0, y: 0 }), null);
});

test("finger direction: pointing up → ground, bent/pointing down → lift, middle holds", () => {
  const cfg = FINGER_DIRECTION_HYSTERESIS;
  assert.equal(fingerLiftDesiredFromDirection(0, 1), 0);
  assert.equal(fingerLiftDesiredFromDirection(cfg.upMaxDeg, 1), 0);
  assert.equal(fingerLiftDesiredFromDirection(180, 0), 1);
  assert.equal(fingerLiftDesiredFromDirection(cfg.downMinDeg, 0), 1);
  const mid = (cfg.upMaxDeg + cfg.downMinDeg) / 2;
  assert.equal(fingerLiftDesiredFromDirection(mid, 0), 0);
  assert.equal(fingerLiftDesiredFromDirection(mid, 1), 1);
  assert.equal(fingerLiftDesiredFromDirection(null, 1), 1);
  assert.equal(fingerLiftDesiredFromDirection(NaN, 0), 0);
  // 3 consecutive down frames lift; 3 up frames ground
  let state = 0, count = 0;
  for (let k = 1; k <= cfg.confirmFrames; k++) {
    const out = stepFingerDirectionLift(state, count, 150);
    state = out.state; count = out.count;
    assert.equal(state, k === cfg.confirmFrames ? 1 : 0);
  }
  for (let k = 1; k <= cfg.confirmFrames; k++) {
    const out = stepFingerDirectionLift(state, count, 20);
    state = out.state; count = out.count;
    assert.equal(state, k === cfg.confirmFrames ? 0 : 1);
  }
});

test("fingerLiftValues: state 0 = neutral, state 1 = walk max-lift target (no interpolation)", () => {
  for (const p of Object.values(ROBOT_PROFILES)) {
    assert.deepEqual(fingerLiftValues(p, [0, 0, 0, 0]), p.neutral, `${p.id}: ground = neutral`);
    const full = fingerLiftValues(p, [1, 1, 1, 1]);
    for (const [leg, targets] of p.fingerLift.entries()) {
      for (const [idText, target] of Object.entries(targets)) {
        const i = p.jointIds.indexOf(Number(idText));
        assert.equal(full[i], Math.round(target), `${p.id}: ${idText} lifted`);
      }
    }
    assert.deepEqual(fingerLiftValues(p, [0.5, 0, 0, 0]), fingerLiftValues(p, [1, 0, 0, 0]), `${p.id}: binary state`);
  }
});

test("fingerLiftValues: each leg only moves its own joints; clamps to profile limits", () => {
  for (const p of Object.values(ROBOT_PROFILES)) {
    const base = fingerLiftValues(p, [0, 0, 0, 0]);
    for (let leg = 0; leg < 4; leg++) {
      const lifts = [0, 0, 0, 0];
      lifts[leg] = 1;
      const v = fingerLiftValues(p, lifts);
      const moved = Object.keys(p.fingerLift[leg]).map((id) => p.jointIds.indexOf(Number(id)));
      for (let i = 0; i < v.length; i++) {
        if (!moved.includes(i)) assert.equal(v[i], base[i], `${p.id}: leg ${leg} leaves joint ${p.jointIds[i]} alone`);
      }
      const targets = p.fingerLift[leg];
      for (const idText of Object.keys(targets)) {
        const i = p.jointIds.indexOf(Number(idText));
        assert.notEqual(v[i], base[i], `${p.id}: leg ${leg} moves joint ${idText}`);
      }
    }
    assert.deepEqual(fingerLiftValues(p, [true, 0, 0, 1]), fingerLiftValues(p, [1, 0, 0, 1]), `${p.id}: boolean states`);
  }
  // out-of-range profile target is clamped by limits
  const tiny = { ...ROBOT_PROFILES.quaddle, limits: [[-10, 10], [-10, 10], [-10, 10], [-10, 10]] };
  assert.deepEqual(fingerLiftValues(tiny, [1, 1, 1, 1]), [10, 10, 10, 10]);
});

test("Bittle friends neutral within limits and finger deltas move shoulders from balance", () => {
  assert.deepEqual(gaitValues(BT, [10, -10, 5, -5]), [0, 40, 20, 35, 25, 30, 30, 30, 30]);
  assert.deepEqual(gaitValues(BX, [10, -10, 5, -5]), [0, 40, 20, 35, 25, 30, 30, 30, 30]);
});

test("Nybble back-leg lift shoulders stay on the forward (-59) side of their -30 neutral", () => {
  for (const id of ["nybble", "nybbleQ"]) {
    const p = ROBOT_PROFILES[id];
    assert.equal(p.fingerLift[2][10], -59, `${id}: RB shoulder`);
    assert.equal(p.fingerLift[3][11], -59, `${id}: LB shoulder`);
    assert.ok(p.fingerLift[0][8] > -10 && p.fingerLift[1][9] > -10, `${id}: front shoulders mirrored forward`);
  }
});

test("only Nybble profiles tilt the head; Quaddle has no fingerHead", () => {
  assert.equal(NQ.fingerHead.tiltJoint, 1);
  assert.equal(NC.fingerHead.tiltJoint, 1);
  assert.equal(NQ.fingerHead.tiltSign, -1);
  assert.equal(NC.fingerHead.tiltSign, -1);
  assert.equal(Q.fingerHead, undefined);
});

test("applyFingerHead: Nybble writes pan+tilt; Bittle pan only; Quaddle untouched", () => {
  const nq = gaitValues(NQ, [0, 0, 0, 0]);
  const withHead = applyFingerHead(NQ, nq, { pan: 25, tilt: -12 });
  assert.equal(withHead[0], 25);
  assert.equal(withHead[1], -12);
  assert.equal(nq[0], 0, "input not mutated");

  const b = gaitValues(BT, [0, 0, 0, 0]);
  const bHead = applyFingerHead(BT, b, { pan: 25, tilt: -12 });
  assert.equal(bHead[0], 25);
  assert.ok(!bHead.includes(-12), "tilt ignored on Bittle");
  assert.equal(bHead.length, BT.jointIds.length);

  const q = gaitValues(Q, [10, -10, 5, -5]);
  assert.deepEqual(applyFingerHead(Q, q, { pan: 25, tilt: -12 }), q);

  // clamped to the profile limits
  assert.equal(applyFingerHead(NQ, nq, { pan: 999, tilt: -999 })[0], 120);
  assert.equal(applyFingerHead(BT, b, { pan: -999, tilt: 0 })[0], -120);
});

test("fallbackMode keeps an allowed mode and swaps the pose modes", () => {
  assert.equal(fallbackMode(NQ, "finger"), "finger");
  assert.equal(fallbackMode(NQ, "elbow"), "finger");
  assert.equal(fallbackMode(NQ, "upper"), "finger");
  assert.equal(fallbackMode(NQ, "eye"), "finger");
  assert.equal(fallbackMode(Q, "upper"), "elbow");
  assert.equal(fallbackMode(Q, "eye"), "eye");
});

test("profileIdFromReply tells Nybble from Nybble Q", () => {
  assert.equal(profileIdFromReply("noise\r\nNybble\r\nN_260806\r\n"), "nybble");
  assert.equal(profileIdFromReply("Nybble Q\r\n"), "nybbleQ");
});

test("Stand sends the firmware's up skill", () => {
  for (const p of Object.values(ROBOT_PROFILES)) {
    assert.equal(encodeCommand(p.standCmd.token, p.standCmd.params), "kup", p.id);
  }
});

// ——— Upper Body: the rest of OpenCat-Imitation (control.py, imitation.py) ———
const PREPARE_NYBBLE = [ // control.py:61-68
  -5, 0, 0, 1,
  0, 0, 0,
  -30, -80, -45, 0, -3, -3, 3, 3, 60, 60, -60, -60, -45, -45, 45, 45, 8, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 30, 30, -30, -30, 30, 30, -30, -30, 8, 0, 0, 0,
  10, -20, 75, 0, -5, -5, 20, 20, 30, 30, -90, -90, 60, 60, -35, -35, 8, 0, 0, 0,
  10, -20, 80, 0, -5, -5, 20, 20, 42, 42, -90, -90, 78, 78, -35, -35, 8, 0, 0, 0,
  0, -54, 100, 0, -5, -5, 20, 20, -47, -47, -45, -45, 78, 78, -30, -30, 8, 0, 0, 0,
];

test("Upper Body prepare skill goes out as the original's K bytes", () => {
  for (const p of [NQ, NC]) {
    const cmd = encodeCommand("K", p.imitation.prepare);
    const bytes = JSON.parse(cmd.slice("bytes:".length));
    assert.equal(bytes[0], "K".charCodeAt(0));
    assert.equal(bytes[bytes.length - 1], 126);
    assert.deepEqual(bytes.slice(1, -1).map((b) => (b > 127 ? b - 256 : b)), PREPARE_NYBBLE, p.id);
  }
});

test("Upper Body seed reproduces prepare's last frame on the profile joints", () => {
  const last = PREPARE_NYBBLE.slice(-20, -4); // 16 joints of frame 5
  for (const p of [NQ, NC]) {
    assert.deepEqual(imitationValues(p, p.imitation.seed), p.jointIds.map((id) => last[id]), p.id);
  }
});

test("deadbandUpdate keeps the old angle for changes of 2° or less", () => {
  assert.equal(deadbandUpdate(10, 12, 2), 10);
  assert.equal(deadbandUpdate(10, 8, 2), 10);
  assert.equal(deadbandUpdate(10, 12.5, 2), 12.5);
});

test("changedEnough is the L2 norm of the change over the threshold", () => {
  assert.equal(changedEnough(null, [0, 0], 3), true);
  assert.equal(changedEnough([0, 0], [2, 2], 3), false); // 2.83
  assert.equal(changedEnough([0, 0], [3, 1], 3), true); // 3.16
});

test("flipLikeOriginal mirrors x and swaps left/right labels, nose stays", () => {
  const pts = Array.from({ length: 33 }, (_, i) => ({ x: i, y: 100 + i, z: 200 + i, vis: 1 }));
  const f = flipLikeOriginal(pts);
  assert.deepEqual(f[0], { x: -0, y: 100, z: 200, vis: 1 });
  assert.deepEqual(f[11], { x: -12, y: 112, z: 212, vis: 1 }); // left shoulder ← right shoulder
  assert.deepEqual(f[12], { x: -11, y: 111, z: 211, vis: 1 });
  assert.deepEqual(f[2], { x: -5, y: 105, z: 205, vis: 1 }); // left eye ← right eye
  assert.equal(f.length, 33);
});

test("sitUpFrames: prepare's 5 poses as I pairs on head, tail and legs; frames fit the BLE writer", () => {
  for (const p of [NQ, NC]) {
    const frames = sitUpFrames(p);
    assert.equal(frames.length, 5, p.id);
    for (let f = 0; f < 5; f++) {
      const pose = PREPARE_NYBBLE.slice(7 + f * 20, 7 + f * 20 + 16);
      const ids = [0, 1, 2, 8, 9, 10, 11, 12, 13, 14, 15];
      assert.deepEqual(frames[f], ids.flatMap((id) => [id, pose[id]]), `${p.id} frame ${f}`);
      // Round trip through the real encoder and the BLE splitter: every pair arrives.
      const bytes = Array.from(JSON.parse(encodeCommand("I", frames[f]).slice(6)));
      const parts = splitIFrame(Uint8Array.from(bytes), 20);
      const pairs = parts.flatMap((part) => Array.from(part.slice(1, -1)).map((b) => (b > 127 ? b - 256 : b)));
      assert.deepEqual(pairs, frames[f]);
    }
  }
});

// ——— Finger mode head follow (Nybble Q) ———
const HC = NQ.fingerHead;
const lEar = { x: 100, y: 200 }, rEar = { x: 200, y: 200 }; // earDist 100, mid (150, 200)

test("headFollowAngles: centered at baseline → 0, 0", () => {
  const h = headFollowAngles(HC, { x: 150, y: 230 }, lEar, rEar, 0.3);
  assert.ok(Math.abs(h.pan) < 1e-9 && Math.abs(h.tilt) < 1e-9);
  assert.ok(Math.abs(h.rawTilt - 0.3) < 1e-9);
});

test("headFollowAngles: nose on an ear → ±panGain", () => {
  assert.equal(headFollowAngles(HC, { x: 100, y: 200 }, lEar, rEar).pan, -HC.panSign * HC.panGain);
  assert.equal(headFollowAngles(HC, { x: 200, y: 200 }, lEar, rEar).pan, HC.panSign * HC.panGain);
});

test("headFollowAngles: nose 0.1 × earDist below baseline → tiltSign × tiltGain / 10", () => {
  const h = headFollowAngles(HC, { x: 150, y: 240 }, lEar, rEar, 0.3);
  assert.ok(Math.abs(h.tilt - (HC.tiltSign * HC.tiltGain) / 10) < 1e-9);
});

test("headFollowAngles: missing point or zero ear distance → null", () => {
  assert.equal(headFollowAngles(HC, null, lEar, rEar), null);
  assert.equal(headFollowAngles(HC, { x: 1, y: 1 }, lEar, null), null);
  assert.equal(headFollowAngles(HC, { x: 1, y: 1 }, lEar, lEar), null);
});

test("finger I command carries head pan/tilt on joints 0 and 1 (round trip through the encoder)", () => {
  const values = gaitValues(NQ, [10, -10, 5, -5]);
  values[0] = 25;
  values[1] = -12;
  const pairs = decodeI(encodeCommand("I", jointPairs(NQ, clampToProfile(NQ, values))));
  assert.deepEqual(pairs.slice(0, 4), [0, 25, 1, -12]);
  assert.deepEqual(pairs.slice(4), [8, 40, 9, 20, 10, -25, 11, -35, 12, 30, 13, 30, 14, -30, 15, -30]);
});

test("headFollowAngles: ear line tilted 20° (head toward a shoulder) adds rollGain × 20° of pan", () => {
  const a = (20 * Math.PI) / 180;
  const l = { x: 150 - 50 * Math.cos(a), y: 200 - 50 * Math.sin(a) };
  const r = { x: 150 + 50 * Math.cos(a), y: 200 + 50 * Math.sin(a) };
  // nose on the perpendicular through the ear midpoint: no turn, only the tilt
  const nose = { x: 150 - 30 * Math.sin(a), y: 200 + 30 * Math.cos(a) };
  const h = headFollowAngles(HC, nose, l, r, 0.3, 0);
  assert.ok(Math.abs(h.rawRoll - 20) < 1e-9, `rawRoll ${h.rawRoll}`);
  assert.ok(Math.abs(h.pan - HC.panSign * HC.rollGain * 20) < 1e-6, `pan ${h.pan}`);
  // same ear line, with the READY baseline at 20° → no pan
  assert.ok(Math.abs(headFollowAngles(HC, nose, l, r, 0.3, 20).pan) < 1e-6);
  // ear labels swapped → same roll (measured left-to-right on the image)
  assert.ok(Math.abs(headFollowAngles(HC, nose, r, l, 0.3, 0).rawRoll - 20) < 1e-9);
});

// ——— Finger mode tail (left thumb, Nybble Q) ———
const TC = NQ.fingerTail;
const handPts = (thumbTip) => {
  const p = [];
  p[0] = { x: 0, y: 0 }; // wrist
  p[2] = { x: 10, y: 0 }; // thumb MCP
  p[4] = thumbTip;
  p[5] = { x: 0, y: -10 }; // index MCP: index base points up (−y)
  return p;
};

test("thumbSpreadDeg: angle between thumb (2→4) and index base (0→5)", () => {
  assert.ok(Math.abs(thumbSpreadDeg(handPts({ x: 10, y: -10 })) - 0) < 1e-9); // thumb parallel to index
  assert.ok(Math.abs(thumbSpreadDeg(handPts({ x: 20, y: 0 })) - 90) < 1e-9); // thumb straight out
  assert.equal(thumbSpreadDeg(handPts(null)), null);
  assert.equal(thumbSpreadDeg(null), null);
});

test("thumbSpreadDeg uses z when given (3D world landmarks)", () => {
  const p = handPts({ x: 10, y: 0, z: 10 }); // thumb points straight out of the image plane
  for (const i of [0, 2, 5]) p[i].z = 0;
  assert.ok(Math.abs(thumbSpreadDeg(p) - 90) < 1e-9);
});

test("tailFromThumb: thumbIn → −range, thumbOut → +range, midpoint → 0, clamped, × tailSign", () => {
  const cfg = { thumbIn: 20, thumbOut: 60, range: 60, tailSign: 1 };
  assert.equal(tailFromThumb(cfg, 40), 0);
  assert.equal(tailFromThumb(cfg, 20), -60);
  assert.equal(tailFromThumb(cfg, 60), 60);
  assert.equal(tailFromThumb(cfg, 0), -60); // past tucked: clamped
  assert.equal(tailFromThumb(cfg, 95), 60); // past out: clamped
  assert.ok(Math.abs(tailFromThumb(cfg, 50) - 30) < 1e-9); // linear
  assert.equal(tailFromThumb({ ...cfg, tailSign: -1 }, 60), -60);
  assert.equal(tailFromThumb(cfg, null), null);
  assert.equal(tailFromThumb(cfg, NaN), null);
});

test("tailFromThumb: a thumb whose spread falls as it opens (thumbIn > thumbOut) still maps tucked → −range", () => {
  const cfg = { thumbIn: 70, thumbOut: 30, range: 60, tailSign: 1 };
  assert.equal(tailFromThumb(cfg, 70), -60);
  assert.equal(tailFromThumb(cfg, 30), 60);
  assert.equal(tailFromThumb(cfg, 50), 0);
});

test("tailFromThumb: Kai's measured holds reach the ends (tucked 18–35°, out 61–66°)", () => {
  for (const s of [18, 21, 32, 35]) assert.equal(tailFromThumb(TC, s), -TC.tailSign * TC.range, `tucked ${s}`);
  for (const s of [61, 62, 64, 66]) assert.equal(tailFromThumb(TC, s), TC.tailSign * TC.range, `out ${s}`);
});

test("validThumbRange: needs a positive width of at least 10° and finite numbers", () => {
  assert.equal(validThumbRange({ thumbIn: 20, thumbOut: 60 }), true);
  assert.equal(validThumbRange({ thumbIn: 60, thumbOut: 20 }), true);
  assert.equal(validThumbRange({ thumbIn: 40, thumbOut: 45 }), false);
  assert.equal(validThumbRange({ thumbIn: 40, thumbOut: 40 }), false);
  assert.equal(validThumbRange({ thumbIn: NaN, thumbOut: 40 }), false);
});

test("Nybble Q fingerTail has a valid thumb range and stays inside the tail joint's ±120°", () => {
  assert.ok(validThumbRange(TC));
  assert.ok(TC.range > 0 && TC.range <= 120);
});

test("finger I command carries the tail as an extra 2, angle pair (round trip through the encoder)", () => {
  const values = clampToProfile(NQ, gaitValues(NQ, [10, -10, 5, -5]));
  const pairs = decodeI(encodeCommand("I", jointPairs(NQ, values, [[TC.joint, 33]])));
  assert.deepEqual(pairs.slice(-2), [2, 33]);
  assert.deepEqual(pairs.slice(0, -2), jointPairs(NQ, values));
});

import { profileFromBanner } from "../app/robot-profiles.js";
test("profileFromBanner: BLE connect banner names the model (longest match wins)", () => {
  assert.equal(profileFromBanner("Petoi Nybble Qpg"), "nybbleQ"); // banner + "p" + rest's "g", seen live
  assert.equal(profileFromBanner("Petoi Nybble Qp"), "nybbleQ");
  assert.equal(profileFromBanner("junk\r\nPetoi Quaddlep"), "quaddle");
  assert.equal(profileFromBanner("Petoi Nybblep"), "nybble");
  assert.equal(profileFromBanner("hello"), null);
  assert.equal(profileFromBanner("Petoi "), null);
});

test("Nybble Q connect turns off only the ultrasonic module with plain-text Xu (binary X would send 'u' as byte 0)", () => {
  const xu = NQ.initCmds.find((c) => c.label === "Xu");
  assert.ok(xu, "Xu in Nybble Q initCmds");
  assert.equal(xu.text, "Xu");
  assert.equal(xu.token, "X"); // the firmware echoes the token X
  assert.notEqual(encodeCommand(xu.token, xu.params || []), "Xu"); // why text is needed
});

test("headTailFollow: on → unchanged; off → head null (gait values, centred) and tail 0 only if the robot has a tail", () => {
  const head = { pan: 30, tilt: -10 };
  assert.deepEqual(headTailFollow(head, 25, true, ROBOT_PROFILES.nybbleQ), { head, tail: 25 });
  assert.deepEqual(headTailFollow(head, 25, false, ROBOT_PROFILES.nybbleQ), { head: null, tail: 0 });
  assert.deepEqual(headTailFollow(head, null, false, ROBOT_PROFILES.bittleX), { head: null, tail: null });
  // Off really centres the head: with head null, applyFingerHead leaves the head joints at the gait values.
  const P = ROBOT_PROFILES.nybbleQ;
  const vals = P.jointIds.map(() => 0);
  assert.deepEqual(applyFingerHead(P, vals, null), applyFingerHead(P, vals, { pan: null, tilt: null }));
});

test("Bittle X+Arm: own profile; the arm (joint 0) follows the head left/right like Bittle X's head", () => {
  const A = ROBOT_PROFILES.bittleXArm;
  const BXp = ROBOT_PROFILES.bittleX;
  assert.ok(A, "bittleXArm profile");
  assert.equal(profileIdFromReply("Bittle X+Arm\n"), "bittleXArm");
  assert.equal(profileFromBanner("Petoi Bittle X+Arm B01_260101"), "bittleXArm");
  assert.equal(profileIdFromReply("Bittle X\n"), "bittleX");
  assert.ok(!BXp.models.includes("Bittle X+Arm"));
  assert.deepEqual(A.jointIds, BXp.jointIds);
  assert.deepEqual(A.fingerHead, BXp.fingerHead);
  assert.deepEqual(A.gaitJoints, BXp.gaitJoints);
  assert.deepEqual(A.modes, BXp.modes);
  // Head pan reaches joint 0 (the arm).
  const out = applyFingerHead(A, A.neutral, { pan: 40, tilt: null });
  assert.equal(out[A.jointIds.indexOf(0)], 40);
});

test("Classic Nybble: same head and tail follow as Nybble Q (only the board and servos differ)", () => {
  const N = ROBOT_PROFILES.nybble, Q = ROBOT_PROFILES.nybbleQ;
  assert.deepEqual(N.fingerHead, Q.fingerHead);
  assert.deepEqual(N.fingerTail, Q.fingerTail);
  assert.equal(headTailFollow({ pan: 5, tilt: 5 }, 30, false, N).tail, 0);
});

test("robotLineAction: G (gyro back on after a rest) asks for gb again", () => {
  for (const id of ["quaddle", "nybbleQ", "bittleX", "bittleXArm"]) {
    assert.equal(robotLineAction(ROBOT_PROFILES[id], "G"), "gyroOff", id);
    assert.equal(robotLineAction(ROBOT_PROFILES[id], " G\r"), "gyroOff", id);
  }
});

test("robotLineAction: Z (random mode now on) asks for z on the OpenCatEsp32 robots", () => {
  for (const id of ["nybbleQ", "bittleX", "bittleXArm"]) assert.equal(robotLineAction(ROBOT_PROFILES[id], "Z"), "randomOff", id);
  assert.equal(robotLineAction(ROBOT_PROFILES.quaddle, "Z"), null); // Quaddle's z1 is a separate question
});

test("robotLineAction: other lines and NyBoard robots do nothing", () => {
  for (const line of ["g", "z", "Petoi Nybble QpG", "MCU: 7.03 -9.07 30.00 -59.2 0.9 1.6knock", "kup", ""]) {
    assert.equal(robotLineAction(NQ, line), null, line);
  }
  assert.equal(robotLineAction(ROBOT_PROFILES.nybble, "G"), null);
  assert.equal(robotLineAction(ROBOT_PROFILES.bittle, "Z"), null);
});

test("OpenCatEsp32 robots end setup with one z (random mode probe), sent as ASCII", () => {
  for (const id of ["nybbleQ", "bittleX", "bittleXArm"]) {
    const last = ROBOT_PROFILES[id].initCmds.at(-1);
    assert.equal(last.label, "z", id);
    assert.equal(last.text || encodeCommand(last.token, last.params), "z", id);
  }
});

test("robotMismatch: warns only when the robot's answer and the menu differ", () => {
  assert.equal(robotMismatch("bittle", "bittleX"), "bittleX");
  assert.equal(robotMismatch("bittleX", "bittleXArm"), "bittleXArm");
  assert.equal(robotMismatch("bittleX", "bittleX"), null);
  assert.equal(robotMismatch("bittle", null), null); // not asked, or no answer
  assert.equal(robotMismatch("bittle", "nope"), null); // unknown id
});

test("robotMismatch: a real ? reply round-trips to the warning", () => {
  const detected = profileIdFromReply("Bittle X\r\n");
  assert.equal(robotMismatch("quaddle", detected), "bittleX");
});

test("fingerEaseWeight: 0 until the fingers move, then 0 → 1 over ms", () => {
  assert.equal(fingerEaseWeight(null, 5000, 600), 0);
  assert.equal(fingerEaseWeight(1000, 1000, 600), 0);
  assert.equal(fingerEaseWeight(1000, 1300, 600), 0.5);
  assert.equal(fingerEaseWeight(1000, 1600, 600), 1);
  assert.equal(fingerEaseWeight(1000, 9000, 600), 1);
});

test("fingerMovedFrom: any leg past the threshold counts", () => {
  const ref = [-25, -25, -25, -25];
  assert.equal(fingerMovedFrom(ref, [-20, -25, -25, -25], 8), false);
  assert.equal(fingerMovedFrom(ref, [-25, -25, -17, -25], 8), true);
  assert.equal(fingerMovedFrom(null, [0, 0, 0, 0], 8), false);
});

test("Finger Tracking at READY: Bittle X stays standing until a finger moves (round trip)", () => {
  const BX = ROBOT_PROFILES.bittleX;
  const straight = [-25, -25, -25, -25];
  const w = fingerEaseWeight(null, 0, 600);
  const pairs = decodeI(encodeCommand("I", jointPairs(BX, gaitValues(BX, straight.map((d) => d * w)))));
  assert.deepEqual(pairs, [0, 0, 8, 30, 9, 30, 10, 30, 11, 30, 12, 30, 13, 30, 14, 30, 15, 30]);
  const full = gaitValues(BX, straight.map((d) => d * fingerEaseWeight(0, 600, 600)));
  assert.deepEqual(full, [0, 5, 5, 5, 5, 30, 30, 30, 30]); // after the ease: main's mapping
});

test("fingerReadyHold: Nybble and Bittle robots, not Quaddle", () => {
  for (const id of ["nybbleQ", "nybble", "bittle", "bittleX", "bittleXArm"]) assert.equal(ROBOT_PROFILES[id].fingerReadyHold, true, id);
  assert.equal(ROBOT_PROFILES.quaddle.fingerReadyHold, undefined);
});

import { lineActionDue } from "../app/robot-profiles.js";

test("lineActionDue: G then Z at once are both answered; a repeat within ms is not", () => {
  const last = {};
  assert.equal(lineActionDue(last, "gyroOff", 1000, 500), true);
  assert.equal(lineActionDue(last, "randomOff", 1010, 500), true); // the Bittle X connect burst
  assert.equal(lineActionDue(last, "randomOff", 1200, 500), false);
  assert.equal(lineActionDue(last, "gyroOff", 1400, 500), false);
  assert.equal(lineActionDue(last, "randomOff", 1600, 500), true);
});

test("Bittle X connect burst: banner G, then setup z's Z → gb and z both sent (round trip)", () => {
  const BX = ROBOT_PROFILES.bittleX, last = {}, sent = [];
  for (const [t, line] of [[0, "G"], [5, "g"], [10, "g"], [20, "Z"]]) {
    const a = robotLineAction(BX, line);
    if (a && lineActionDue(last, a, t, 500)) sent.push(a === "gyroOff" ? BX.gyroOffCmd.label : BX.randomOffCmd.label);
  }
  assert.deepEqual(sent, ["gb", "z"]);
});
