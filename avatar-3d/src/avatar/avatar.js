import * as THREE from 'three';
import { buildAvatar, MOUTH_TARGETS } from './build.js';
import { clamp, lerp, smoothstep } from './geometry.js';
import { idlePose, walkPose, jumpPose, talkAdd, GESTURES, JUMP, EXPORT_CLIPS, over, mix, add } from './animations.js';

const WALK_SPEED = 0.62;
const RUN_SPEED = 1.55;
const STAGE_RADIUS = 5.2;
const LID_OPEN = -0.88;
const LID_CLOSED = 1.5;

// brow lift, brow tilt (inner end down when positive), smile, eye squint, mouth open / round
const EXPRESSIONS = {
  neutral: { browY: 0, browRot: 0, smile: 0.3, squint: 0, open: 0, round: 0 },
  happy: { browY: 0.005, browRot: -0.05, smile: 1, squint: 0.3, open: 0.22, round: 0 },
  surprised: { browY: 0.016, browRot: -0.1, smile: 0, squint: -0.25, open: 0.6, round: 0.7 },
  angry: { browY: -0.007, browRot: 0.34, smile: -0.7, squint: 0.22, open: 0, round: 0 },
  sad: { browY: 0.003, browRot: -0.3, smile: -0.9, squint: 0.15, open: 0, round: 0 },
};

const damp = (cur, target, rate, dt) => lerp(cur, target, 1 - Math.exp(-rate * dt));
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Avatar {
  constructor() {
    Object.assign(this, buildAvatar());
    // face and accessory nodes are driven by updateFace(), not by body poses
    for (const n in this.joints) if (/^(Eye|Brow|Glasses)/.test(n)) this.joints[n].userData.noPose = true;
    this.time = 0;
    this.velocity = new THREE.Vector3();
    this.heading = 0;
    this.phase = 0;
    this.moveW = 0;
    this.runW = 0;
    this.jumpT = -1;
    this.jumpW = 0;
    this.gesture = null;
    this.gestureT = 0;
    this.gestureW = 0;
    this.talking = false;
    this.talkW = 0;
    this.speechMouth = { open: 0, wide: 0, round: 0 };
    this.expressionName = 'neutral';
    this.moodOverride = null;
    this.expr = { ...EXPRESSIONS.neutral };
    this.look = { yaw: 0, pitch: 0 };
    this.gaze = { x: 0, y: 0, tx: 0, ty: 0, next: 1 };
    this.blink = { t: -1, next: 2 };
    this.browBase = { L: this.face.browL.position.y, R: this.face.browR.position.y };
    this.onGestureEnd = null;
    this._v = new THREE.Vector3();
    this.applyPose(idlePose(0));
  }

  get expressions() { return Object.keys(EXPRESSIONS); }
  get grounded() { return this.jumpT < 0; }

  setExpression(name) {
    if (EXPRESSIONS[name]) this.expressionName = name;
  }

  /** Start a named gesture, or stop it if it is a loop that is already playing. */
  play(name) {
    if (name === 'jump') { this.jump(); return true; }
    const g = GESTURES[name];
    if (!g) return false;
    if (this.gesture === g && g.duration === Infinity) { this.stopGesture(); return false; }
    this.gesture = g;
    this.gestureName = name;
    this.gestureT = 0;
    this.gestureStopping = false;
    this.moodOverride = g.mood || null;
    return true;
  }

  stopGesture() {
    if (this.gesture) this.gestureStopping = true;
  }

  jump() {
    if (this.grounded) this.jumpT = 0;
  }

  /** Write a pose onto the skeleton. R joints mirror the left-hand convention. */
  applyPose(p) {
    for (const name in this.joints) {
      const j = this.joints[name];
      if (j.userData.noPose) continue;
      const r = p[name];
      if (!r) { j.rotation.set(0, 0, 0); continue; }
      if (name.endsWith('R')) j.rotation.set(r[0], -r[1], -r[2]);
      else j.rotation.set(r[0], r[1], r[2]);
    }
    const h = p.hipsPos;
    this.joints.Hips.position.set(this.hipsRest.x + (h ? h[0] : 0), this.hipsRest.y + (h ? h[1] : 0), this.hipsRest.z + (h ? h[2] : 0));
  }

  /**
   * @param dt seconds
   * @param input { x, z } desired ground direction in world space (length 0..1), run: boolean
   * @param camera used so the head and eyes can follow the viewer
   */
  update(dt, input = { x: 0, z: 0, run: false }, camera = null) {
    dt = Math.min(dt, 0.05);
    this.time += dt;
    const t = this.time;

    // ---- locomotion ----
    const mag = Math.min(1, Math.hypot(input.x, input.z));
    const moving = mag > 0.08;
    if (moving && this.gesture && this.gesture.fullBody) this.stopGesture();
    const maxSpeed = input.run ? RUN_SPEED : WALK_SPEED;
    const tv = this._v.set(input.x, 0, input.z);
    if (moving) tv.multiplyScalar((maxSpeed * Math.max(mag, 0.45)) / mag); else tv.set(0, 0, 0);
    const accel = this.grounded ? 9 : 3;
    this.velocity.x = damp(this.velocity.x, tv.x, accel, dt);
    this.velocity.z = damp(this.velocity.z, tv.z, accel, dt);
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    if (moving) {
      const target = Math.atan2(input.x, input.z);
      this.heading += wrapAngle(target - this.heading) * (1 - Math.exp(-10 * dt));
    }
    this.root.rotation.y = this.heading;
    this.root.position.x += this.velocity.x * dt;
    this.root.position.z += this.velocity.z * dt;
    const d = Math.hypot(this.root.position.x, this.root.position.z);
    if (d > STAGE_RADIUS) {
      this.root.position.x *= STAGE_RADIUS / d;
      this.root.position.z *= STAGE_RADIUS / d;
    }
    this.moveW = damp(this.moveW, smoothstep(0.03, 0.3, speed), 12, dt);
    this.runW = damp(this.runW, smoothstep(WALK_SPEED * 1.1, RUN_SPEED * 0.9, speed), 8, dt);
    this.phase += (dt * Math.PI * 2 * speed) / lerp(0.6, 0.9, this.runW);

    let pose = mix(idlePose(t), walkPose(this.phase, this.runW), this.moveW);

    // ---- jump ----
    if (this.jumpT >= 0) {
      this.jumpT += dt;
      if (this.jumpT >= JUMP.total) this.jumpT = -1;
    }
    this.jumpW = damp(this.jumpW, this.jumpT >= 0 ? 1 : 0, 18, dt);
    if (this.jumpW > 0.001) {
      const jp = jumpPose(this.jumpT >= 0 ? this.jumpT : JUMP.total);
      const height = jp.hipsPos ? jp.hipsPos[1] : 0;
      pose = mix(pose, jp, this.jumpW);
      if (this.jumpT >= 0 && height > 0) pose.hipsPos[1] = height; // never blend away airtime
    }

    // ---- gesture ----
    if (this.gesture) {
      const g = this.gesture;
      this.gestureT += dt;
      const ending = this.gestureStopping || this.gestureT > g.duration - 0.3;
      this.gestureW = damp(this.gestureW, ending ? 0 : 1, ending ? 9 : 7, dt);
      pose = g.fullBody ? mix(pose, g.fn(this.gestureT, g.duration), this.gestureW) : over(pose, g.fn(this.gestureT, g.duration), this.gestureW);
      if (ending && (this.gestureW < 0.02 || this.gestureT > g.duration + 0.4)) {
        const name = this.gestureName;
        this.gesture = null;
        this.gestureW = 0;
        this.moodOverride = null;
        if (this.onGestureEnd) this.onGestureEnd(name);
      }
    }

    // ---- talking body language ----
    const freeHands = !this.gesture && this.grounded;
    this.talkW = damp(this.talkW, this.talking && freeHands ? 1 - this.moveW : 0, 5, dt);
    if (this.talkW > 0.01) pose = add(pose, talkAdd(t, this.talkW, this.speechMouth.open));

    // ---- look at the viewer ----
    let yaw = 0, pitch = 0;
    if (camera) {
      const local = this.root.worldToLocal(this._v.copy(camera.position));
      const y = Math.atan2(local.x, local.z);
      if (Math.abs(y) < 1.7) {
        yaw = clamp(y, -0.75, 0.75);
        pitch = clamp(-Math.atan2(local.y - 0.95, Math.hypot(local.x, local.z)), -0.3, 0.35);
      }
    }
    const lookW = (1 - 0.7 * this.moveW) * (1 - this.gestureW * (this.gesture && this.gesture.fullBody ? 0.6 : 0));
    this.look.yaw = damp(this.look.yaw, yaw * lookW, 5, dt);
    this.look.pitch = damp(this.look.pitch, pitch * lookW, 5, dt);
    pose = add(pose, { Head: [this.look.pitch * 0.75, this.look.yaw * 0.7, 0], Torso: [0, this.look.yaw * 0.18, 0] });

    this.applyPose(pose);
    this.updateFace(dt, yaw, pitch);
  }

  updateFace(dt, yaw = 0, pitch = 0) {
    const f = this.face;
    const target = EXPRESSIONS[this.expressionName !== 'neutral' ? this.expressionName : this.moodOverride || 'neutral'];
    for (const k in this.expr) this.expr[k] = damp(this.expr[k], target[k], 9, dt);
    const e = this.expr;

    // blinking
    const b = this.blink;
    b.next -= dt;
    if (b.next <= 0 && b.t < 0) { b.t = 0; b.next = 1.6 + Math.random() * 3.6; if (Math.random() < 0.18) b.next = 0.28; }
    let closed = 0;
    if (b.t >= 0) {
      b.t += dt;
      closed = Math.sin(Math.PI * clamp(b.t / 0.16));
      if (b.t > 0.16) b.t = -1;
    }
    this.setLids(Math.max(closed, e.squint * 0.55), e.squint < 0 ? e.squint : 0);

    // eyes: follow the viewer, with small random saccades
    const g = this.gaze;
    g.next -= dt;
    if (g.next <= 0) {
      g.next = 0.8 + Math.random() * 2.2;
      g.tx = (Math.random() - 0.5) * 0.006;
      g.ty = (Math.random() - 0.5) * 0.003;
    }
    const gx = clamp(yaw - this.look.yaw * 0.7, -0.5, 0.5) * 0.022 + g.tx;
    const gy = clamp(-(pitch - this.look.pitch * 0.75), -0.3, 0.3) * 0.016 + g.ty;
    g.x = damp(g.x, gx, 22, dt);
    g.y = damp(g.y, gy, 22, dt);
    for (const s of ['L', 'R']) f['iris' + s].position.set(g.x, g.y, f.eyeSurfaceZ(g.x, g.y));

    // brows
    f.browL.position.y = this.browBase.L + e.browY;
    f.browR.position.y = this.browBase.R + e.browY;
    f.browL.rotation.z = e.browRot;
    f.browR.rotation.z = -e.browRot;

    // mouth
    const m = this.speechMouth;
    const talkAmt = clamp(this.talking ? 1 : 0);
    this.setMouth(
      Math.max(e.open * (1 - talkAmt), m.open),
      m.wide,
      Math.max(e.round * (1 - talkAmt), m.round),
      e.smile * (1 - 0.45 * m.open),
    );
  }

  setLids(closed, widen = 0) {
    const a = lerp(LID_OPEN + widen * 0.5, LID_CLOSED, clamp(closed));
    this.face.lidL.rotation.x = a;
    this.face.lidR.rotation.x = a;
  }

  setMouth(open, wide, round, smile) {
    const inf = this.face.mouth.morphTargetInfluences;
    const dict = this.face.mouth.morphTargetDictionary;
    inf[dict.open] = open;
    inf[dict.wide] = wide;
    inf[dict.round] = round;
    inf[dict.smile] = smile;
  }

  /** World position a little above the head, for UI bubbles. */
  headTop(out) {
    return this.joints.Head.localToWorld(out.set(0, 0.88, 0));
  }

  /**
   * Sample the procedural animations into keyframed clips (for GLB export).
   * Leaves the skeleton in the T-pose; the next update() restores the live pose.
   */
  bakeClips(fps = 30) {
    const jointNames = Object.keys(this.joints).filter((n) => !this.joints[n].userData.noPose);
    const lids = [this.face.lidL, this.face.lidR];
    const clips = [];
    for (const def of EXPORT_CLIPS) {
      const frames = Math.max(2, Math.round(def.duration * fps) + 1);
      const times = new Float32Array(frames);
      const rot = Object.fromEntries(jointNames.map((n) => [n, new Float32Array(frames * 4)]));
      const lidRot = lids.map(() => new Float32Array(frames * 4));
      const hipPos = new Float32Array(frames * 3);
      const mouth = new Float32Array(frames * MOUTH_TARGETS.length);
      for (let i = 0; i < frames; i++) {
        const t = (i / (frames - 1)) * def.duration;
        times[i] = t;
        this.applyPose(def.pose(t));
        for (const n of jointNames) this.joints[n].quaternion.toArray(rot[n], i * 4);
        this.joints.Hips.position.toArray(hipPos, i * 3);
        const blinkAt = def.duration * 0.6;
        this.setLids(def.name === 'Idle' || def.talk ? Math.sin(Math.PI * clamp((t - blinkAt) / 0.16)) : 0);
        lids.forEach((l, k) => l.quaternion.toArray(lidRot[k], i * 4));
        if (def.talk) {
          const w = smoothstep(0, 0.2, t) * (1 - smoothstep(def.duration - 0.3, def.duration, t));
          this.setMouth(w * (0.5 + 0.5 * Math.sin(t * 17)) * (0.6 + 0.4 * Math.sin(t * 5.3)), w * Math.max(0, Math.sin(t * 7.1)) * 0.7, w * Math.max(0, Math.sin(t * 4.3 + 2)) * 0.7, 0.3);
        } else {
          this.setMouth(0, 0, 0, 0.3);
        }
        this.face.mouth.morphTargetInfluences.forEach((v, k) => { mouth[i * MOUTH_TARGETS.length + k] = v; });
      }
      const tracks = jointNames.map((n) => new THREE.QuaternionKeyframeTrack(`${n}.quaternion`, times, rot[n]));
      tracks.push(new THREE.VectorKeyframeTrack('Hips.position', times, hipPos));
      lids.forEach((l, k) => tracks.push(new THREE.QuaternionKeyframeTrack(`${l.name}.quaternion`, times, lidRot[k])));
      tracks.push(new THREE.NumberKeyframeTrack('Mouth.morphTargetInfluences', times, mouth));
      clips.push(new THREE.AnimationClip(def.name, def.duration, tracks));
    }
    this.applyPose({});
    this.setLids(0);
    this.setMouth(0, 0, 0, 0.3);
    return clips;
  }
}
