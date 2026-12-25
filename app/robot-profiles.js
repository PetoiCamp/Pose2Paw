// app/robot-profiles.js
// Robot data + pose math. Pure: no DOM. Tested by tests/robot-profiles.test.mjs.
// To add a robot: add an entry here (schema in the README, "Adding a robot").

/** Tracking modes. elbow = Elbow & Knee (stretch), upper = Upper Body (OpenCat-Imitation),
 *  finger = Finger, eye = Body Follow. Keep in step with POSE_CONTROLLERS in app/index.html. */
export const TRACK_MODES = ["elbow", "upper", "finger", "fingerStep", "eye"];

/** OpenCat-Imitation, Nybble (opencat_imitation/control.py). */
const NYBBLE_IMITATION = {
  headTiltOffset: -45, backShoulder: -45, backKneeBase: -30, backKneeSpineDiv: 2, // control.py:116-127
  // control.py:61-68 `prepare`: K skill, 5 frames, stand → sit → sit up on the back legs, front legs free.
  // Header (-5 frames = behavior, 0, 0, 1), loop (0, 0, 0), then 16 angles + speed 8, 0, 0, 0 per frame.
  prepare: [
    -5, 0, 0, 1,
    0, 0, 0,
    -30, -80, -45, 0, -3, -3, 3, 3, 60, 60, -60, -60, -45, -45, 45, 45, 8, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 30, 30, -30, -30, 30, 30, -30, -30, 8, 0, 0, 0,
    10, -20, 75, 0, -5, -5, 20, 20, 30, 30, -90, -90, 60, 60, -35, -35, 8, 0, 0, 0,
    10, -20, 80, 0, -5, -5, 20, 20, 42, 42, -90, -90, 78, 78, -35, -35, 8, 0, 0, 0,
    0, -54, 100, 0, -5, -5, 20, 20, -47, -47, -45, -45, 78, 78, -30, -30, 8, 0, 0, 0,
  ],
  // Angles whose imitationValues() equal prepare's last frame: the stream starts where the sit-up ends.
  seed: { neckH: 0, neckV: -9, shoulderL: -47, shoulderR: -47, elbowL: 78, elbowR: 78, spine: 0 },
  sitUpJointIds: [0, 1, 2, 8, 9, 10, 11, 12, 13, 14, 15], // head, tail, legs: the joints prepare moves on Nybble
  visMin: 0.5, // imitation.py --threshold default
  deadband: 2, // control.py smallAngleThreshold
  sendNorm: 3, // control.py control_loop: send when |Δangles| > 3
};

export const ROBOT_PROFILES = {
  quaddle: {
    id: "quaddle",
    label: "Quaddle",
    models: ["Quaddle"],
    jointIds: [2, 3, 4, 5], // L-Elbow, R-Elbow, R-Knee, L-Knee
    neutral: [5, 5, 25, 25],
    limits: null,
    gaitJoints: [2, 3, 4, 5],
    gaitSigns: [1, 1, 1, 1],
    modes: ["elbow", "finger", "eye"], // no fingerStep: not tested on Quaddle (lift direction unverified)
    // Finger mode lifts: straight → neutral, full bend → neutral + 25° (per leg, gaitSigns +1).
    fingerLift: [{ 2: 30 }, { 3: 30 }, { 4: 50 }, { 5: 50 }],
    standCmd: { token: "k", params: ["up"], label: "kup" }, // standing pose; kup on Quaddle firmware: unverified
    imitation: null,
    initCmds: [
      { token: "z", params: ["1"], label: "z1" },
      { token: "g", params: ["b"], label: "gb" },
    ],
    gyroOffCmd: { token: "g", params: ["b"], label: "gb" }, // sent again whenever the robot prints G (robotLineAction)
  },
  nybbleQ: {
    id: "nybbleQ",
    label: "Nybble Q",
    models: ["Nybble Q"],
    // OpenCatEsp32-Quadruped-Robot, NYBBLE build.
    jointIds: [0, 1, 8, 9, 10, 11, 12, 13, 14, 15],
    neutral: [0, 0, 30, 30, -30, -30, 30, 30, -30, -30], // balance, InstinctNybbleESP.h
    limits: [ // angleLimit[], src/OpenCat.h Nybble branch
      [-120, 120], [-75, 35], [-200, 80], [-200, 80], [-80, 200],
      [-80, 200], [-80, 80], [-80, 80], [-80, 80], [-80, 80],
    ],
    // finger: L-index → LF shoulder, R-index → RF, R-middle → RB, L-middle → LB. Knees hold.
    gaitJoints: [8, 9, 10, 11],
    gaitSigns: [1, 1, 1, 1], // flip one to -1 if that leg swings the wrong way (unverified on hardware)
    fingerReadyHold: true, // Finger Tracking: stand at READY until a finger moves, then ease in (fingerEaseWeight)
    // Upper Body (OpenCat-Imitation) hidden 2026-12-23: unstable on hardware. Code kept; add "upper" back to show it.
    modes: ["finger", "fingerStep"],
    standCmd: { token: "k", params: ["up"], label: "kup" }, // standing pose (Instinct*.h `up`)
    imitation: NYBBLE_IMITATION,
    // Finger mode: the head (joints 0, 1) follows the player's head (headFollowAngles). Gains unverified;
    // tiltSign -1: Nybble's tilt joint moves opposite to the landmark up/down delta (hardware check).
    fingerHead: { panJoint: 0, tiltJoint: 1, panGain: 60, rollGain: 1, tiltGain: 120, panSign: 1, tiltSign: -1, visMin: 0.5 },
    // Finger mode lifts: forward high-step pose. Knee comes from the highest-foot wkF
    // frame (InstinctNybbleESP.h, 110 frames). Front shoulders (neutral +30) mirror forward
    // to +1; back shoulders have neutral -30 on Nybble (unlike Bittle's +30), so their wkF
    // value -59 is already on the forward side and must NOT be mirrored. Legs [LF, RF, RB, LB].
    fingerLift: [
      { 8: 1, 12: 13 }, // mirror of wkF frame 92 front shoulder
      { 9: 1, 13: 13 }, // frame 37
      { 10: -59, 14: -14 }, // frame 6 (back neutral -30; -59 is forward)
      { 11: -59, 15: -14 }, // frame 61
    ],
    // Finger mode: the left thumb swings the tail (joint 2, firmware ±120°). thumbIn/thumbOut: 3D spread
    // (thumbSpreadDeg) tucked / out, measured on Kai's hand 2026-12-24 (tucked 18–35°, out 61–66°), so every
    // tucked reading is the full swing one way and out the other; ~47° centred. deadband: tail degrees the
    // output must move before it changes (finger nudges). tailSign unverified: flip it if the side is wrong (Mirror on).
    fingerTail: { joint: 2, thumbIn: 35, thumbOut: 60, range: 60, deadband: 4, tailSign: 1 },
    // gb turns the IMU reactions off (pushed → wkF/bkF, knocked → knock); a bare g would toggle.
    // z last: random mode may be on from before this connect (it is not saved; something sent z since boot).
    initCmds: [
      { token: "g", params: ["b"], label: "gb" },
      // Ultrasonic module off only (OpenCatEsp32 moduleManager: lowercase = close that module; saved to flash).
      // Plain text: encodeCommand would send uppercase X as binary, turning "u" into byte 0.
      { token: "X", params: [], text: "Xu", label: "Xu" },
      // Random mode probe: z toggles it and replies z (now off) or Z (now on: the app sends z again, robotLineAction).
      { token: "z", params: [], label: "z" },
    ],
    // Also sent before the Upper Body sit-up, and whenever the robot prints G (gyro back on after a rest).
    gyroOffCmd: { token: "g", params: ["b"], label: "gb" },
    randomOffCmd: { token: "z", params: [], label: "z" }, // sent when the robot prints Z: random mode just came on
  },
  nybble: {
    id: "nybble",
    label: "Nybble",
    models: ["Nybble"],
    // OpenCat-Quadruped-Robot (NyBoard), NYBBLE build. Same joints and balance as Nybble Q.
    jointIds: [0, 1, 8, 9, 10, 11, 12, 13, 14, 15],
    neutral: [0, 0, 30, 30, -30, -30, 30, 30, -30, -30], // balance, InstinctNybble.h
    limits: [ // angleLimit[], src/OpenCat.h Nybble branch
      [-120, 120], [-80, 45], [-100, 80], [-100, 80], [-80, 100],
      [-80, 100], [-60, 120], [-60, 120], [-120, 60], [-120, 60],
    ],
    // finger: L-index → LF shoulder, R-index → RF, R-middle → RB, L-middle → LB. Knees hold.
    gaitJoints: [8, 9, 10, 11],
    gaitSigns: [1, 1, 1, 1], // flip one to -1 if that leg swings the wrong way (unverified on hardware)
    fingerReadyHold: true, // Finger Tracking: stand at READY until a finger moves, then ease in (fingerEaseWeight)
    // Upper Body (OpenCat-Imitation) hidden 2026-12-23: unstable on hardware. Code kept; add "upper" back to show it.
    modes: ["finger", "fingerStep"],
    standCmd: { token: "k", params: ["up"], label: "kup" }, // standing pose (Instinct*.h `up`)
    imitation: NYBBLE_IMITATION,
    initCmds: [], // g, G and z are toggles on this firmware: send nothing
    gyroToggle: "G", // Upper Body sits up with gyro balance off: G toggles, the reply says the new state
    // Finger mode: head (joints 0, 1) and tail (joint 2) as on Nybble Q: same robot, other board and servos.
    fingerHead: { panJoint: 0, tiltJoint: 1, panGain: 60, rollGain: 1, tiltGain: 120, panSign: 1, tiltSign: -1, visMin: 0.5 },
    fingerTail: { joint: 2, thumbIn: 35, thumbOut: 60, range: 60, deadband: 4, tailSign: 1 },
    // Finger mode lifts: forward high-step pose (knee from wkF highest-foot frame).
    // Front shoulders (neutral +30) mirror forward to 0; back shoulders have neutral -30
    // and wkF -59 is already forward, so keep -59. InstinctNybble.h, 44 frames.
    fingerLift: [
      { 8: 0, 12: 17 }, // mirror of frame 36 front shoulder
      { 9: 0, 13: 17 }, // frame 14
      { 10: -59, 14: -11 }, // frame 1 (back neutral -30; -59 is forward)
      { 11: -59, 15: -11 }, // frame 23
    ],
  },
  bittle: {
    id: "bittle",
    label: "Bittle",
    models: ["Bittle"], // NyBoard firmware, OpenCat.h BITTLE branch (Bittle RN is the arm variant)
    // Head pan (joint 0) and legs; Bittle has no head tilt joint.
    jointIds: [0, 8, 9, 10, 11, 12, 13, 14, 15],
    neutral: [0, 30, 30, 30, 30, 30, 30, 30, 30], // balance/up, InstinctBittle.h
    limits: [ // angleLimit[], src/OpenCat.h BITTLE branch
      [-120, 120],
      [-200, 80], [-200, 80], [-80, 200], [-80, 200],
      [-80, 200], [-80, 200], [-80, 200], [-80, 200],
    ],
    gaitJoints: [8, 9, 10, 11],
    gaitSigns: [1, 1, 1, 1], // unverified on hardware
    fingerReadyHold: true, // Finger Tracking: stand at READY until a finger moves, then ease in (fingerEaseWeight)
    modes: ["finger", "fingerStep"],
    standCmd: { token: "k", params: ["up"], label: "kup" },
    imitation: null,
    initCmds: [], // g, G and z are toggles on this firmware: send nothing
    // Finger mode: pan only (left/right); the firmware has no head tilt joint to drive.
    fingerHead: { panJoint: 0, tiltJoint: null, panGain: 60, rollGain: 1, tiltGain: 120, panSign: 1, tiltSign: 1, visMin: 0.5 },
    // Finger mode lifts: forward high-step pose (knee from wkF highest-foot frame,
    // shoulder mirrored forward of neutral). InstinctBittle.h, 39 frames.
    fingerLift: [
      { 8: -6, 12: 4 }, // mirror of frame 31 shoulder
      { 9: -8, 13: 8 }, // frame 11
      { 10: -6, 14: 2 }, // frame 37
      { 11: -6, 15: 2 }, // frame 18
    ],
  },
  bittleX: {
    id: "bittleX",
    label: "Bittle X",
    models: ["Bittle X", "Bittle X+VT"], // OpenCatEsp32-Quadruped-Robot, OpenCat.h BITTLE build (Bittle X+Arm: own profile below)
    // Head pan (joint 0) and legs; no head tilt joint.
    jointIds: [0, 8, 9, 10, 11, 12, 13, 14, 15],
    neutral: [0, 30, 30, 30, 30, 30, 30, 30, 30], // balance/up, InstinctBittleESP.h
    limits: [ // angleLimit[], src/OpenCat.h BITTLE branch (OpenCatEsp32)
      [-120, 120],
      [-200, 80], [-200, 80], [-80, 200], [-80, 200],
      [-80, 200], [-80, 200], [-80, 200], [-80, 200],
    ],
    gaitJoints: [8, 9, 10, 11],
    gaitSigns: [1, 1, 1, 1], // unverified on hardware
    fingerReadyHold: true, // Finger Tracking: stand at READY until a finger moves, then ease in (fingerEaseWeight)
    modes: ["finger", "fingerStep"],
    standCmd: { token: "k", params: ["up"], label: "kup" },
    imitation: null,
    initCmds: [
      { token: "g", params: ["b"], label: "gb" },
      // Random mode probe: z toggles it and replies z (now off) or Z (now on: the app sends z again, robotLineAction).
      { token: "z", params: [], label: "z" },
    ],
    gyroOffCmd: { token: "g", params: ["b"], label: "gb" }, // sent again whenever the robot prints G (robotLineAction)
    randomOffCmd: { token: "z", params: [], label: "z" }, // sent when the robot prints Z: random mode just came on
    // Finger mode: pan only (left/right).
    fingerHead: { panJoint: 0, tiltJoint: null, panGain: 60, rollGain: 1, tiltGain: 120, panSign: 1, tiltSign: 1, visMin: 0.5 },
    // Finger mode lifts: forward high-step pose (knee from wkF highest-foot frame,
    // shoulder mirrored forward of neutral). InstinctBittleESP.h, 116 frames.
    fingerLift: [
      { 8: -10, 12: 3 }, // mirror of frame 91 shoulder
      { 9: -10, 13: 3 }, // frame 33
      { 10: -11, 14: -2 }, // frame 110
      { 11: -11, 15: -2 }, // frame 53
    ],
  },
};

// Bittle X+Arm: same as Bittle X; joint 0 turns the arm, and it follows the player's head left/right.
ROBOT_PROFILES.bittleXArm = {
  ...ROBOT_PROFILES.bittleX,
  id: "bittleXArm",
  label: "Bittle X+Arm",
  models: ["Bittle X+Arm"],
};

/** Clamp to the profile's limits and to ±125 (inside int8 for binary `I`), then round. */
export function clampToProfile(profile, values) {
  return values.map((v, i) => {
    const [lo, hi] = profile.limits ? profile.limits[i] : [-125, 125];
    return Math.round(Math.max(lo, -125, Math.min(hi, 125, v)));
  });
}

/**
 * Gait values with the Finger-mode head pan/tilt written onto the profile's head joints.
 * `head` is { pan, tilt } from headFollowAngles. A profile without fingerHead (Quaddle), or
 * with tiltJoint null (Bittle), leaves those joints alone. Result is clamped/rounded.
 */
export function applyFingerHead(profile, values, head) {
  const out = values.slice();
  const hc = profile.fingerHead;
  if (hc && head) {
    if (hc.panJoint != null && head.pan != null) {
      const i = profile.jointIds.indexOf(hc.panJoint);
      if (i >= 0) out[i] = head.pan;
    }
    if (hc.tiltJoint != null && head.tilt != null) {
      const i = profile.jointIds.indexOf(hc.tiltJoint);
      if (i >= 0) out[i] = head.tilt;
    }
  }
  return clampToProfile(profile, out);
}

/** The mode to use on this profile: the current one if allowed, else the other pose mode, else Finger. */
/** Both Finger modes share hands, head and tail tracking; they differ in how fingers drive the legs. */
export function isFingerMode(mode) {
  return mode === "finger" || mode === "fingerStep";
}

/** Head/tail follow switch (both Finger modes). Off: head null (joints stay at the gait values, centred), tail 0 if the robot has one. */
export function headTailFollow(head, tail, on, profile) {
  if (on) return { head, tail };
  return { head: null, tail: profile && profile.fingerTail ? 0 : null };
}

/**
 * Head/tail as sent, given the Mirror switch. mirrored = true: unchanged (the robot moves like the
 * player's reflection). false: negate head pan (the whole filtered pan, roll term included) and the
 * tail; tilt is not a left/right mirror. Returns fresh values; null/undefined stay null.
 */
export function mirrorHeadTail(head, tail, mirrored) {
  const s = mirrored ? 1 : -1;
  const outHead = head ? { pan: head.pan == null ? null : s * head.pan, tilt: head.tilt } : null;
  const outTail = tail == null ? null : s * tail;
  return { head: outHead, tail: outTail };
}

export function fallbackMode(profile, mode) {
  if (profile.modes.includes(mode)) return mode;
  const swap = { elbow: "upper", upper: "elbow", finger: "fingerStep", fingerStep: "finger" }[mode];
  if (swap && profile.modes.includes(swap)) return swap;
  return profile.modes.includes("finger") ? "finger" : profile.modes[0];
}

/**
 * Help dialog sections (i18n keys, in order) for this mode on this robot: the shared Connect section,
 * the ultrasonic note if the profile's initCmds turn the sensor off (Xu), the balance note if they
 * turn balancing off (gb), the Modes section, then the
 * mode's own section, then head / tail / Mirror notes only where the profile has them. Rules match
 * refreshMirrorButton() and renderFingers()'s headRequired in app/index.html.
 */
export function helpSectionKeys(mode, profile) {
  const keys = ["helpConnectHtml"];
  if (((profile && profile.initCmds) || []).some((c) => c.label === "Xu")) keys.push("helpUltrasonicOffHtml");
  if (((profile && profile.initCmds) || []).some((c) => c.label === "gb")) keys.push("helpBalanceOffHtml");
  keys.push("helpModesHtml");
  const modeKey = {
    elbow: "helpModeElbowHtml",
    upper: "helpModeUpperHtml",
    finger: "helpModeFingerHtml",
    fingerStep: "helpModeFingerStepHtml",
    eye: "helpModeEyeHtml",
  }[mode];
  if (!modeKey) return keys;
  keys.push(modeKey);
  if (isFingerMode(mode)) {
    const head = profile && profile.fingerHead;
    const tail = profile && profile.fingerTail;
    if (head && mode === "finger") keys.push("helpFingerHeadWaitHtml");
    if (head) keys.push(head.tiltJoint != null ? "helpFingerHeadPanTiltHtml" : "helpFingerHeadPanHtml");
    if (tail) keys.push("helpFingerTailHtml");
    if (head || tail) keys.push("helpHeadTailToggleHtml", "helpMirrorHtml");
  }
  if (mode === "elbow") keys.push("helpMultiPlayerHtml");
  return keys;
}

/**
 * Gait output → joint values. deltas = [L-Elbow, R-Elbow, R-Knee, L-Knee], each
 * (a − B_BASE) within ±ANGLE_RANGE, times profile.gaitSigns, added to neutral at profile.gaitJoints.
 * For Quaddle this returns exactly today's angles.
 */
export function gaitValues(profile, deltas) {
  const v = profile.neutral.slice();
  profile.gaitJoints.forEach((id, k) => {
    v[profile.jointIds.indexOf(id)] += profile.gaitSigns[k] * deltas[k];
  });
  return clampToProfile(profile, v);
}

/** Finger Tracking start: true once any leg angle is at least deg away from the READY angles (ref). */
export function fingerMovedFrom(ref, angles, deg) {
  return !!ref && angles.some((a, i) => Math.abs(a - ref[i]) >= deg);
}

/** Finger Tracking start: 0 before the first finger move (startAt null), then linear 0 → 1 over ms. */
export function fingerEaseWeight(startAt, now, ms) {
  if (startAt == null) return 0;
  return Math.min(1, Math.max(0, (now - startAt) / ms));
}

/**
 * Finger-mode leg states: lifts = [LF, RF, RB, LB], each 0/false = ground (neutral)
 * or 1/true = walking max-lift pose. Each leg's profile.fingerLift entry maps joint id →
 * target angle; joints not listed stay at neutral. Clamped/rounded (no interpolation).
 */
export function fingerLiftValues(profile, lifts) {
  const v = profile.neutral.slice();
  (profile.fingerLift || []).forEach((targets, leg) => {
    const on = !!(lifts && lifts[leg]);
    if (!on) return;
    for (const [idText, target] of Object.entries(targets)) {
      const i = profile.jointIds.indexOf(Number(idText));
      if (i >= 0) v[i] = target;
    }
  });
  return clampToProfile(profile, v);
}

/** values (profile.jointIds order) → flat [id, angle, id, angle, ...]. */
export function jointPairs(profile, values, extraPairs = []) {
  const out = [];
  profile.jointIds.forEach((id, i) => out.push(id, values[i]));
  for (const [id, v] of extraPairs) out.push(id, v); // e.g. Finger mode tail [2, angle]
  return out;
}

/**
 * Petoi command encoder (from WebCoding), moved here from index.html unchanged.
 * - lowercase (e.g. 'i'): ASCII text  "i2 25 3 25..."
 * - UPPERCASE (e.g. 'I' = T_INDEXED_SIMULTANEOUS_BIN): binary
 *   bytes [token..., param0&0xff, ..., 126('~')] as "bytes:[...]"
 */
export function encodeCommand(token, params) {
  if (token.charCodeAt(0) >= 65 && token.charCodeAt(0) <= 90) {
    const byteArray = [];
    for (let i = 0; i < token.length; i++) byteArray.push(token.charCodeAt(i));
    for (let i = 0; i < params.length; i++) byteArray.push(params[i] & 0xff);
    byteArray.push(126); // '~' terminator for binary tokens
    return "bytes:" + JSON.stringify(byteArray);
  }
  return params.length > 0 ? `${token}${params.join(" ")}` : token;
}

/**
 * Bytes of one binary `I` frame → `I` frames of at most maxLen bytes, pairs split evenly.
 * Over BLE each frame then fits one write: the ESP32 runs a command once 10 ms pass
 * without a new write (bleUart.h readBle), so a 22-byte frame sent as 20 + 2 can be cut.
 * Anything else comes back unchanged as [bytes].
 */
export function splitIFrame(bytes, maxLen) {
  const isI = bytes.length > 2 && bytes[0] === 73 && bytes[bytes.length - 1] === 126; // 'I' … '~'
  if (!isI || bytes.length <= maxLen) return [bytes];
  const nPairs = (bytes.length - 2) / 2;
  const frames = Math.ceil(nPairs / Math.floor((maxLen - 2) / 2));
  const perFrame = Math.ceil(nPairs / frames);
  const out = [];
  for (let p = 0; p < nPairs; p += perFrame) {
    const pairs = bytes.slice(1 + 2 * p, 1 + 2 * Math.min(p + perFrame, nPairs));
    out.push(Uint8Array.of(73, ...pairs, 126));
  }
  return out;
}

/**
 * Serial text after `?` → id of the profile whose `models` has an exact line, else null.
 * Only complete lines count: an unterminated "Bittle X" may still become "Bittle X+Arm".
 */
export function profileIdFromReply(text) {
  const lines = String(text).split(/\r?\n|\r/);
  lines.pop(); // the text after the last line break is not a complete line
  for (const line of lines) {
    const model = line.trim();
    for (const p of Object.values(ROBOT_PROFILES)) {
      if (p.models.includes(model)) return p.id;
    }
  }
  return null;
}

/**
 * OpenCatEsp32's BLE connect banner is "Petoi " + MODEL with no line break, often followed at
 * once by other output ("p", ...). Returns the profile whose model the banner starts with
 * (longest model wins, so "Nybble Q" beats "Nybble"), else null.
 */
export function profileFromBanner(text) {
  const i = String(text).lastIndexOf("Petoi ");
  if (i < 0) return null;
  const rest = String(text).slice(i + 6);
  let best = null;
  for (const p of Object.values(ROBOT_PROFILES)) {
    for (const m of p.models) {
      if (rest.startsWith(m) && (!best || m.length > best.len)) best = { id: p.id, len: m.length };
    }
  }
  return best ? best.id : null;
}

/** Throttle per action (lastAt: { action: time }): true, and records now, unless that action ran within ms. */
export function lineActionDue(lastAt, action, now, ms) {
  if (lastAt[action] != null && now - lastAt[action] < ms) return false;
  lastAt[action] = now;
  return true;
}

/**
 * One received serial line → what the app should send back (OpenCatEsp32 robots).
 * "G": gyro balance came back on (the firmware does this after rest/calibration) → "gyroOff" (profile.gyroOffCmd).
 * "Z": random mode is now on → "randomOff" (profile.randomOffCmd; z toggles it off). Else null.
 */
export function robotLineAction(profile, line) {
  const s = String(line).trim();
  if (s === "G" && profile.gyroOffCmd) return "gyroOff";
  if (s === "Z" && profile.randomOffCmd) return "randomOff";
  return null;
}

/** The robot's own answer (detectedId) vs the Robot menu (selectedId): the detected id when they differ, else null. */
export function robotMismatch(selectedId, detectedId) {
  if (!detectedId || !ROBOT_PROFILES[detectedId] || detectedId === selectedId) return null;
  return detectedId;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);

/** control.py _vec_angle: degrees between a and b (0 if either is zero-length). */
export function vecAngleDeg(a, b) {
  const n = norm(a) * norm(b);
  if (!n) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, dot(a, b) / n))) * 180) / Math.PI;
}

/** control.py _get_neck_angle → { neckH, neckV }. */
export function neckAngles(ls, rs, nose) {
  const mid = [(ls[0] + rs[0]) / 2, (ls[1] + rs[1]) / 2, (ls[2] + rs[2]) / 2];
  const midNose = sub(nose, mid);
  const leftMid = sub(mid, ls);
  const planeNormal = cross(leftMid, midNose);
  const frontDir = cross(planeNormal, leftMid);
  const pan = vecAngleDeg(frontDir, midNose);
  const axis = dot(cross(midNose, frontDir), planeNormal) > 0 ? -1 : 1;
  const tiltRad = (vecAngleDeg(midNose, leftMid) * Math.PI) / 180;
  const sl = norm(leftMid);
  const tilt = sl ? (norm(midNose) * Math.sin(tiltRad) - (sl * 2) / 3) / (sl / 3) : 0;
  return { neckH: axis * pan, neckV: (Math.atan(tilt) * 180) / Math.PI - 75 };
}

/** control_cat shoulder: 60 − angle(hip−shoulder, elbow−shoulder). */
export function shoulderAngle(shoulder, hip, elbow) {
  return 60 - vecAngleDeg(sub(hip, shoulder), sub(elbow, shoulder));
}

/** control_cat elbow: angle(shoulder−elbow, wrist−elbow) − 75. */
export function elbowAngle(shoulder, elbow, wrist) {
  return vecAngleDeg(sub(shoulder, elbow), sub(wrist, elbow)) - 75;
}

/** control_cat spine: shoulder-line vs hip-line angle / 4, signed by which side is longer. */
export function spineAngle(ls, rs, lh, rh) {
  const s = vecAngleDeg(sub(rs, ls), sub(rh, lh)) / 4;
  return s * Math.sign(norm(sub(rs, rh)) - norm(sub(ls, lh)));
}

/**
 * control_loop, generic over profile.imitation constants.
 * Output order is [0,1,8,9,10,11,12,13,14,15]: the profile's jointIds must use that order.
 */
export function imitationValues(profile, a) {
  const c = profile.imitation;
  return [
    a.neckH,
    c.headTiltOffset + a.neckV,
    a.shoulderL, // 8 sFL
    a.shoulderR, // 9 sFR
    c.backShoulder + a.spine, // 10 sBR
    c.backShoulder - a.spine, // 11 sBL
    a.elbowL, // 12 kFL
    a.elbowR, // 13 kFR
    c.backKneeBase - a.spine / c.backKneeSpineDiv, // 14 kBR
    c.backKneeBase + a.spine / c.backKneeSpineDiv, // 15 kBL
  ];
}

/** control.py: an angle only takes a new value when it moved by more than `deg`. */
export function deadbandUpdate(prev, next, deg) {
  return Math.abs(next - prev) > deg ? next : prev;
}

/** control.py control_loop: send only when the angle vector moved by an L2 norm over `min`. */
export function changedEnough(prev, next, min) {
  if (!prev) return true;
  let s = 0;
  for (let i = 0; i < next.length; i++) s += (next[i] - prev[i]) ** 2;
  return Math.sqrt(s) > min;
}

// MediaPipe / BlazePose pose landmarks: index of the same point on the other side (nose stays).
const POSE_MIRROR = [0, 4, 5, 6, 1, 2, 3, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17,
  20, 19, 22, 21, 24, 23, 26, 25, 28, 27, 30, 29, 32, 31];

/**
 * imitation.py flips the frame (cv2.flip(frame, 1)) before pose detection. Same result on
 * unflipped landmarks: mirror x, and the point labelled left is the one detected as right.
 * The label swap is inferred from how a model labels a flipped front view; check on hardware.
 */
export function flipLikeOriginal(pts) {
  return POSE_MIRROR.map((j) => {
    const p = pts[j];
    return p ? { x: -p.x, y: p.y, z: p.z, vis: p.vis } : p;
  });
}

/**
 * prepare's poses as flat I pairs [id, angle, ...] on imitation.sitUpJointIds, one array per frame.
 * The app sends these one by one instead of the K skill: over Bluetooth, an I after K hung Nybble Q
 * (3 of 3 runs, serial log 2026-12-23 21:00, 21:14, 21:20).
 */
export function sitUpFrames(profile) {
  const c = profile.imitation;
  const frames = Math.abs(c.prepare[0]);
  const start = c.prepare[0] < 0 ? 7 : 4; // a behavior (negative frame count) has 3 loop values
  const cols = 16 + 4; // 16 angles, then speed, delay, trigger axis, trigger angle
  const out = [];
  for (let f = 0; f < frames; f++) {
    const pose = c.prepare.slice(start + f * cols, start + f * cols + 16);
    out.push(c.sitUpJointIds.flatMap((id) => [id, pose[id]]));
  }
  return out;
}

/**
 * Finger mode head follow, measured in the frame of the ear line (left-to-right on the image):
 * - pan: where the nose sits along the ear line (−1 at one ear, +1 at the other) × panGain, plus
 *   the ear line's tilt (head toward a shoulder; Nybble has no roll joint) minus rollBase, × rollGain;
 * - tilt: nose distance below the ear line, in ear distances, minus tiltBase, × tiltGain.
 * tiltBase and rollBase are captured at READY. Points are {x, y} in one pixel space; null if one is missing.
 */
export function headFollowAngles(cfg, nose, lEar, rEar, tiltBase = 0, rollBase = 0) {
  if (!nose || !lEar || !rEar) return null;
  const [a, b] = lEar.x <= rEar.x ? [lEar, rEar] : [rEar, lEar];
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  if (!d) return null;
  const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
  const nx = nose.x - (a.x + b.x) / 2, ny = nose.y - (a.y + b.y) / 2;
  const r = (nx * ux + ny * uy) / (d / 2);
  const rawTilt = (-nx * uy + ny * ux) / d;
  const rawRoll = (Math.atan2(uy, ux) * 180) / Math.PI;
  const pan = cfg.panSign * (r * cfg.panGain + (rawRoll - rollBase) * cfg.rollGain);
  return { pan, tilt: cfg.tiltSign * (rawTilt - tiltBase) * cfg.tiltGain, rawTilt, rawRoll };
}

/**
 * Thumb spread in degrees: angle between thumb (landmark 2 → 4) and index base (0 → 5).
 * Pass the hand's 3D world landmarks (z used when present): a flat image angle shifts whenever the hand tilts.
 */
export function thumbSpreadDeg(pts) {
  const w = pts && pts[0], m = pts && pts[2], tip = pts && pts[4], ib = pts && pts[5];
  if (!w || !m || !tip || !ib) return null;
  const a = [tip.x - m.x, tip.y - m.y, (tip.z ?? 0) - (m.z ?? 0)];
  const b = [ib.x - w.x, ib.y - w.y, (ib.z ?? 0) - (w.z ?? 0)];
  const na = Math.hypot(...a), nb = Math.hypot(...b);
  if (!na || !nb) return null;
  const c = Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (na * nb)));
  return (Math.acos(c) * 180) / Math.PI;
}

/**
 * Finger-mode bend ranges per leg channel [LF, RF, RB, LB], measured from
 * finger-map.mov (both hands visible; MediaPipe 3D finger bend, degrees):
 * left index, right index, right middle, left middle.
 */
export const FINGER_BEND_RANGES = [
  { min: 15, max: 63 }, // LF: left index (measured 15.0–62.7)
  { min: 6, max: 73 }, // RF: right index (measured 6.0–73.0)
  { min: 14, max: 75 }, // RB: right middle (measured 14.6–74.7)
  { min: 22, max: 72 }, // LB: left middle (measured 22.7–71.4)
];

/** Finger-mode leg state machine: two-position lift/ground with hysteresis + frame confirmation. */
export const FINGER_LIFT_HYSTERESIS = {
  liftFrac: 0.4, // bend ≥ min + 40% of range → lift candidate (finger bent down)
  landFrac: 0.35, // bend ≤ min + 35% of range → ground candidate (finger straight/up)
  confirmFrames: 3, // consecutive frames needed to switch
};

/** Absolute bend thresholds (degrees) derived from a per-leg range. */
export function fingerLiftThresholds(range, cfg = FINGER_LIFT_HYSTERESIS) {
  const span = range.max - range.min;
  return { liftAt: range.min + cfg.liftFrac * span, landAt: range.min + cfg.landFrac * span };
}

/**
 * Desired leg state from one bend sample: 1 = lifted (walking max-lift pose),
 * 0 = on the ground (neutral). Inside the hysteresis band, or when the sample is
 * missing, keep prevState.
 */
export function fingerLiftDesired(bend, range, prevState = 0, cfg = FINGER_LIFT_HYSTERESIS) {
  const prev = prevState ? 1 : 0;
  if (bend == null || Number.isNaN(bend) || !range) return prev;
  const span = range.max - range.min;
  if (!(span > 0)) return prev;
  const t = (bend - range.min) / span;
  if (t >= cfg.liftFrac - 1e-9) return 1;
  if (t <= cfg.landFrac + 1e-9) return 0;
  return prev;
}

/** Require `confirmFrames` consecutive frames of a different desired state before switching. */
export function confirmFingerLiftState(
  prevState,
  desiredState,
  count = 0,
  confirmFrames = FINGER_LIFT_HYSTERESIS.confirmFrames
) {
  const prev = prevState ? 1 : 0;
  const desired = desiredState ? 1 : 0;
  if (desired === prev) return { state: prev, count: 0 };
  const nextCount = (count || 0) + 1;
  if (nextCount >= confirmFrames) return { state: desired, count: 0 };
  return { state: prev, count: nextCount };
}

/** One frame of the per-leg state machine. */
export function stepFingerLift(
  prevState,
  count,
  bend,
  range,
  cfg = FINGER_LIFT_HYSTERESIS
) {
  const desired = fingerLiftDesired(bend, range, prevState, cfg);
  return confirmFingerLiftState(prevState, desired, count, cfg.confirmFrames);
}

/**
 * Finger control by pointing direction (screen/stage pixels): 0° = finger pointing straight up,
 * 90° = horizontal, 180° = straight down. Used in Finger mode: READY requires fingers up;
 * bending/pointing a finger down lifts the matching leg forward; pointing it up again grounds it.
 */
export const FINGER_DIRECTION_HYSTERESIS = {
  upMaxDeg: 60, // tilt ≤ 60° from up → ground candidate
  downMinDeg: 100, // tilt ≥ 100° from up → lift candidate
  confirmFrames: 3,
};

export function fingerTiltDeg(wrist, tip, minPx = 12) {
  if (!wrist || !tip) return null;
  const dx = tip.x - wrist.x;
  const dy = tip.y - wrist.y;
  if (Math.hypot(dx, dy) < minPx) return null;
  // atan2(|dx|, -dy): tip above wrist (dy < 0) → 0..90; below → 90..180.
  return (Math.atan2(Math.abs(dx), -dy) * 180) / Math.PI;
}

export function fingerLiftDesiredFromDirection(tilt, prevState = 0, cfg = FINGER_DIRECTION_HYSTERESIS) {
  const prev = prevState ? 1 : 0;
  if (tilt == null || Number.isNaN(tilt)) return prev;
  if (tilt <= cfg.upMaxDeg) return 0; // pointing up: ground
  if (tilt >= cfg.downMinDeg) return 1; // bent/pointing down: lift forward
  return prev;
}

export function stepFingerDirectionLift(
  prevState,
  count,
  tilt,
  cfg = FINGER_DIRECTION_HYSTERESIS
) {
  const desired = fingerLiftDesiredFromDirection(tilt, prevState, cfg);
  return confirmFingerLiftState(prevState, desired, count, cfg.confirmFrames);
}

/** A usable thumb interval: finite ends at least 10° apart (either order). */
export function validThumbRange(cfg) {
  return !!cfg && Number.isFinite(cfg.thumbIn) && Number.isFinite(cfg.thumbOut)
    && Math.abs(cfg.thumbOut - cfg.thumbIn) >= 10;
}

/** Tail angle from thumb spread: thumbIn (tucked) → −range, thumbOut (out) → +range, linear, clamped; × tailSign. */
export function tailFromThumb(cfg, spread) {
  if (spread == null || Number.isNaN(spread) || !validThumbRange(cfg)) return null;
  const t = Math.max(0, Math.min(1, (spread - cfg.thumbIn) / (cfg.thumbOut - cfg.thumbIn)));
  return cfg.tailSign * (t * 2 - 1) * cfg.range;
}
