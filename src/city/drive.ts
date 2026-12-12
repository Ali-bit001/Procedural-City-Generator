/**
 * Driving: the player takes the wheel of a toy car, bus or truck and drives anywhere in the region.
 *
 *   - handling: arcade style - throttle, brake / reverse, speed-sensitive steering, sideways grip that
 *     the handbrake breaks (drifts), slower off the road, gravity on slopes and over jumps
 *   - the ground and the walls are the scene's own meshes (see driveWorld.ts)
 *   - the traffic system knows the car: other cars brake for it and people jump out of its way, and it
 *     bumps off moving and parked vehicles
 *   - cameras: chase, far and bumper; drag the mouse to look round, scroll for distance
 */
import * as THREE from 'three';
import { LocalFrame, MeshBuilder, col } from '../buildings/mesher/MeshBuilder';
import { TAXI_COLOR, TOY_BUS, TOY_CARS, TOY_COLORS, TOY_TRUCK, drawToyCar, toyWheel } from '../buildings/mesher/toyMesher';
import type { CityMaterials } from '../render/materials';
import { waterAt } from '../terrain/generate';
import { DriveWorld, type DriveWorldOptions } from './driveWorld';
import { toyPlastic } from './toyPeople';
import type { TrafficSystem } from './traffic';

interface Spec {
  name: string;
  type: number;
  color: string;
  /** m/s², m/s, m/s². */
  accel: number;
  top: number;
  brake: number;
  /** How fast sideways speed dies away (1/s), and full lock (rad). */
  grip: number;
  steer: number;
}
const VEHICLES: Spec[] = [
  { name: 'Sedan', type: 0, color: TOY_COLORS[0], accel: 8, top: 52, brake: 15, grip: 9, steer: 0.58 },
  { name: 'Hatchback', type: 1, color: TOY_COLORS[8], accel: 8.5, top: 48, brake: 16, grip: 10, steer: 0.62 },
  { name: 'SUV', type: 2, color: TOY_COLORS[3], accel: 8, top: 48, brake: 14, grip: 8, steer: 0.56 },
  { name: 'Pickup', type: 4, color: TOY_COLORS[4], accel: 8.5, top: 50, brake: 14, grip: 7, steer: 0.56 },
  { name: 'Van', type: 3, color: TOY_COLORS[1], accel: 6.5, top: 42, brake: 13, grip: 8, steer: 0.54 },
  { name: 'Taxi', type: 5, color: TAXI_COLOR, accel: 8, top: 50, brake: 15, grip: 9, steer: 0.6 },
  { name: 'Delivery truck', type: TOY_TRUCK, color: TOY_COLORS[5], accel: 5, top: 34, brake: 11, grip: 8, steer: 0.6 },
  { name: 'City bus', type: TOY_BUS, color: TOY_COLORS[0], accel: 4.5, top: 32, brake: 10, grip: 9, steer: 0.66 },
];
const CAMERAS = ['chase', 'far', 'bumper'] as const;
const STEP = 1 / 60;
/** Kerbs and ledges up to this high are driven over; anything higher is a wall. */
const CLIMB = 0.45;

export interface DriveOptions extends DriveWorldOptions {
  mats: CityMaterials;
  traffic: TrafficSystem;
  /** Whether the traffic is running (otherwise there's nothing to bump into). */
  trafficOn: () => boolean;
}

interface Input {
  gas: number;
  turn: number;
  hand: boolean;
}

export class Drive {
  readonly root = new THREE.Group();
  active = false;
  /** Where the car is (for the camera target, shadows and minimap). */
  readonly pos = new THREE.Vector3();
  private o: DriveOptions | null = null;
  private world: DriveWorld | null = null;
  private vehicle = 0;
  private cam = 0;
  private hx = 0;
  private hz = -1;
  private vx = 0;
  private vz = 0;
  private vy = 0;
  private air = false;
  private steer = 0;
  private spin = 0;
  private accum = 0;
  private sink = 0;
  /** Seconds spent below a surface just overhead. */
  private under = 0;
  private paved = true;
  /** Height of the ground under each wheel, eased: front left, front right, rear left, rear right. */
  private wheelY = [0, 0, 0, 0];
  private lean = { p: 0, r: 0 };
  private night = false;
  private focusAt = new THREE.Vector3(1e9, 0, 0);
  private focusT = 0;

  private camYaw = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private lookT = 0;
  private zoom = 1;
  private clearK = 1;

  private car = new THREE.Group();
  private body = new THREE.Group();
  private wheels: { turn: THREE.Group; spin: THREE.Group; front: boolean }[] = [];
  private brakeLamps: THREE.Mesh[] = [];
  private beam: THREE.SpotLight | null = null;
  private plastic = toyPlastic();
  private shadeMat = shadeMaterial();
  private brakeMat = new THREE.MeshBasicMaterial({ color: '#ff3020' });

  constructor() {
    this.root.add(this.car);
    this.root.visible = false;
  }

  private get spec(): Spec {
    return VEHICLES[this.vehicle];
  }
  get vehicleName(): string {
    return this.spec.name;
  }
  /** Forward speed, m/s (negative in reverse). */
  get speed(): number {
    return this.vx * this.hx + this.vz * this.hz;
  }

  /** Get in: on the street nearest (x, z), facing roughly the way (dx, dz). False if there's no street. */
  start(o: DriveOptions, x: number, z: number, dx: number, dz: number): boolean {
    this.stop();
    const lane = o.traffic.laneNear(x, z, dx, dz, true);
    if (!lane) return false;
    this.o = o;
    this.world = new DriveWorld(o);
    this.active = true;
    this.root.visible = true;
    this.buildCar();
    this.place(lane);
    return true;
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    this.root.visible = false;
    this.o!.traffic.setPlayer(null);
    this.clearCar();
    this.o = null;
    this.world = null;
  }

  setNight(on: boolean): void {
    this.night = on;
    if (this.active) this.headlights();
  }

  /** Back onto the road nearest the car (or a given point), facing the way its lane goes. */
  reset(x = this.pos.x, z = this.pos.z): void {
    const lane = this.o?.traffic.laneNear(x, z, this.hx, this.hz, false);
    if (lane) this.place(lane);
  }

  nextVehicle(): void {
    if (!this.active) return;
    this.vehicle = (this.vehicle + 1) % VEHICLES.length;
    this.buildCar();
    this.settle();
    this.tellTraffic();
  }

  nextCamera(): void {
    this.cam = (this.cam + 1) % CAMERAS.length;
    this.lookYaw = this.lookPitch = 0;
  }

  /** Mouse drag: look round the car (it swings back once driving on). */
  look(dx: number, dy: number): void {
    this.lookYaw -= dx * 0.005;
    this.lookPitch = THREE.MathUtils.clamp(this.lookPitch + dy * 0.004, -0.25, 0.9);
    this.lookT = 2;
  }
  /** Mouse wheel: camera distance. */
  wheel(delta: number): void {
    this.zoom = THREE.MathUtils.clamp(this.zoom * Math.exp(delta * 0.001), 0.6, 3);
  }

  private place(l: { x: number; y: number; z: number; dx: number; dz: number }): void {
    this.pos.set(l.x, l.y, l.z);
    this.hx = l.dx;
    this.hz = l.dz;
    this.vx = this.vz = this.vy = this.steer = this.sink = this.accum = 0;
    this.air = false;
    this.camYaw = Math.atan2(l.dx, l.dz);
    this.lookYaw = this.lookPitch = 0;
    this.clearK = 1;
    this.settle();
    this.tellTraffic();
    this.pose();
  }

  /** Stand the car on the ground where it is. */
  private settle(): void {
    this.refocus(true);
    for (let k = 0; k < 4; k++) this.wheelY[k] = this.pos.y;
    this.wheelY = this.wheelGround();
    this.pos.y = mean(this.wheelY);
  }

  /** Index the meshes round the car, now and then as it moves. */
  private refocus(force = false): void {
    if (!force && this.focusT > 0 && Math.hypot(this.focusAt.x - this.pos.x, this.focusAt.z - this.pos.z) < 9) return;
    this.focusT = 0.5;
    this.focusAt.copy(this.pos);
    this.world!.focus(this.pos.x, this.pos.z);
  }

  private tellTraffic(): void {
    this.o?.traffic.setPlayer({ x: this.pos.x, y: this.pos.y, z: this.pos.z, hx: this.hx, hz: this.hz, v: this.speed, type: this.spec.type });
  }

  // ================================================================ simulation

  update(dt: number, down: (...codes: string[]) => boolean): void {
    if (!this.active) return;
    this.focusT -= dt;
    this.refocus();
    const input: Input = {
      gas: (down('KeyW', 'ArrowUp') ? 1 : 0) - (down('KeyS', 'ArrowDown') ? 1 : 0),
      turn: (down('KeyD', 'ArrowRight') ? 1 : 0) - (down('KeyA', 'ArrowLeft') ? 1 : 0),
      hand: down('Space'),
    };
    const v0 = this.speed;
    for (this.accum += dt; this.accum >= STEP; this.accum -= STEP) this.step(STEP, input);
    // The body leans with the forces on it.
    const a = dt > 0 ? (this.speed - v0) / dt : 0;
    const k = 1 - Math.exp(-7 * dt);
    this.lean.p += (THREE.MathUtils.clamp(a * 0.005, -0.06, 0.06) - this.lean.p) * k;
    this.lean.r += (THREE.MathUtils.clamp(this.steer * this.speed * 0.012, -0.07, 0.07) - this.lean.r) * k;
    this.spin += (this.speed * dt) / TOY_CARS[this.spec.type].wr;
    const braking = input.hand || (input.gas < 0 && this.speed > 0.5) || (input.gas > 0 && this.speed < -0.5);
    for (const m of this.brakeLamps) m.visible = braking;
    this.tellTraffic();
    this.pose();
  }

  private wheelbase(): number {
    const { axles } = TOY_CARS[this.spec.type];
    return axles[axles.length - 1] - axles[0];
  }
  /** Rise per metre towards the nose. */
  private slope(): number {
    const W = this.wheelY;
    return (W[0] + W[1] - W[2] - W[3]) / 2 / this.wheelbase();
  }

  private step(dt: number, input: Input): void {
    const S = this.spec;
    const wb = this.wheelbase();
    let vf = this.speed;
    // Steering: full lock when slow, gentle at speed.
    const lock = S.steer / (1 + Math.abs(vf) * 0.075);
    this.steer += (input.turn * lock - this.steer) * Math.min(1, dt * (input.turn ? 7 : 10));
    if (!this.air) {
      let vs = -this.vx * this.hz + this.vz * this.hx;
      const slope = this.slope();
      let a = 0;
      if (input.gas > 0) a = vf < -0.5 ? S.brake : S.accel * Math.max(0, 1 - vf / S.top);
      else if (input.gas < 0) a = vf > 0.5 ? -S.brake : -S.accel * 0.7 * Math.max(0, 1 + vf / 11);
      if (input.hand) a = -Math.sign(vf) * Math.min(7, Math.abs(vf) / dt);
      a -= vf * (this.paved ? 0.05 : 0.22);
      // Off the pedals: roll to a stop, and stay put on a gentle slope.
      if (!input.gas && Math.abs(vf) < 0.6 && Math.abs(slope) < 0.3) a = -vf / dt;
      else a -= 7 * slope + (input.gas ? 0 : Math.sign(vf) * 1.2);
      vf += a * dt;
      // Turn (bicycle model), as tightly as the grip allows.
      let yaw = (vf / wb) * Math.tan(this.steer);
      const maxLat = input.hand ? 20 : this.paved ? 13 : 8;
      if (Math.abs(yaw * vf) > maxLat) yaw = (Math.sign(yaw) * maxLat) / Math.abs(vf);
      this.vx = this.hx * vf - this.hz * vs;
      this.vz = this.hz * vf + this.hx * vs;
      this.turn(yaw * dt);
      vf = this.speed;
      vs = -this.vx * this.hz + this.vz * this.hx;
      // Tyres: sideways speed dies away (much of it into forward speed), slowly on the handbrake.
      const vs2 = vs * Math.exp(-(input.hand ? 1.4 : this.paved ? S.grip : S.grip * 0.5) * dt);
      if (Math.abs(vf) > 1) vf = Math.sign(vf) * Math.sqrt(vf * vf + (vs * vs - vs2 * vs2) * 0.7);
      this.vx = this.hx * vf - this.hz * vs2;
      this.vz = this.hz * vf + this.hx * vs2;
    }
    this.pos.x += this.vx * dt;
    this.pos.z += this.vz * dt;
    this.collide();
    // The edge of the map.
    const lim = this.o!.map.size / 2 - 12;
    if (Math.abs(this.pos.x) > lim) {
      this.pos.x = Math.sign(this.pos.x) * lim;
      this.vx = 0;
    }
    if (Math.abs(this.pos.z) > lim) {
      this.pos.z = Math.sign(this.pos.z) * lim;
      this.vz = 0;
    }
    // Safety net: wedged under a surface (pushed through a ledge, say), up onto it.
    const over = this.world!.ground(this.pos.x, this.pos.z, this.pos.y + 1.5).y;
    this.under = over > this.pos.y + CLIMB + 0.2 ? this.under + dt : 0;
    if (this.under > 0.25) {
      this.pos.y = over;
      this.wheelY = [over, over, over, over];
      this.under = this.vy = 0;
    }
    // Wheels on the ground, or flying.
    const g = this.wheelGround();
    const floor = mean(g);
    if (this.air || this.pos.y - floor > 0.4) {
      this.air = true;
      this.vy -= 18 * dt;
      this.pos.y += this.vy * dt;
      for (let k = 0; k < 4; k++) this.wheelY[k] += this.vy * dt + (this.pos.y - this.wheelY[k]) * Math.min(1, dt * 2);
      if (this.pos.y <= floor) {
        this.pos.y = floor;
        this.wheelY = g;
        this.vy = 0;
        this.air = false;
      }
    } else {
      const k = 1 - Math.exp(-20 * dt);
      const y0 = this.pos.y;
      for (let i = 0; i < 4; i++) this.wheelY[i] += (g[i] - this.wheelY[i]) * k;
      this.pos.y = mean(this.wheelY);
      this.vy = THREE.MathUtils.clamp((this.pos.y - y0) / dt, -12, 9);
    }
    this.sinkIn(dt);
  }

  /** In the sea or a lake the car sinks, and is back on the nearest road a moment later. */
  private sinkIn(dt: number): void {
    const { map } = this.o!;
    const w = waterAt(map, this.pos.x, this.pos.z);
    let level = 0;
    if (w === 'lake') {
      let bd = Infinity;
      for (const l of map.lakes) {
        const d = Math.hypot(l.x - this.pos.x, l.z - this.pos.z) - l.r;
        if (d < bd) {
          bd = d;
          level = l.level;
        }
      }
    }
    if (!w || this.pos.y > level - 0.7) {
      this.sink = 0;
      return;
    }
    this.vx *= Math.exp(-3 * dt);
    this.vz *= Math.exp(-3 * dt);
    this.sink += dt;
    if (this.sink > 1.4) this.reset();
  }

  /** Turn the nose by `a` radians (+ to the right). */
  private turn(a: number): void {
    const c = Math.cos(a);
    const s = Math.sin(a);
    const hx = this.hx * c - this.hz * s;
    const hz = this.hz * c + this.hx * s;
    const l = Math.hypot(hx, hz);
    this.hx = hx / l;
    this.hz = hz / l;
  }

  /** Ground heights under the wheels (in wheelY's order). */
  private wheelGround(): number[] {
    const d = TOY_CARS[this.spec.type];
    const out: number[] = [];
    let paved = 0;
    for (let k = 0; k < 4; k++) {
      const f = -(k < 2 ? d.axles[0] : d.axles[d.axles.length - 1]);
      const s = (k % 2 ? 1 : -1) * (d.hw - 0.15);
      const g = this.world!.ground(this.pos.x + this.hx * f - this.hz * s, this.pos.z + this.hz * f + this.hx * s, this.wheelY[k] + CLIMB + 0.1);
      out.push(g.y);
      if (g.paved) paved++;
    }
    this.paved = paved >= 2;
    return out;
  }

  private collide(): void {
    const d = TOY_CARS[this.spec.type];
    const hl = (d.zr - d.zf) / 2;
    const hw = d.hw;
    // Walls, posts, trees.
    for (let pass = 0; pass < 2; pass++) {
      let hit = false;
      this.world!.walls(this.pos.x, this.pos.z, hl + 1, this.pos.y + CLIMB, this.pos.y + 1.6, (ax, az, bx, bz) => {
        const p = wallPush(ax - this.pos.x, az - this.pos.z, bx - this.pos.x, bz - this.pos.z, this.hx, this.hz, hl, hw);
        if (!p) return;
        hit = true;
        this.bounce(p, 0, 0, 0.25);
      });
      if (!hit) break;
    }
    // Other vehicles, moving or parked.
    if (!this.o!.trafficOn()) return;
    this.o!.traffic.vehiclesNear(this.pos.x, this.pos.z, hl + 7, (c, hitIt) => {
      if (Math.abs(c.y - this.pos.y) > 2.5) return;
      const o = TOY_CARS[c.type];
      const p = carPush(c.x - this.pos.x, c.z - this.pos.z, this.hx, this.hz, hl, hw, c.hx, c.hz, (o.zr - o.zf) / 2, o.hw);
      if (!p) return;
      this.bounce(p, c.hx * c.v, c.hz * c.v, 0.35);
      hitIt();
    });
  }

  /** Push out of something (moving at (ovx, ovz)) and lose the speed going into it. */
  private bounce(p: Push, ovx: number, ovz: number, rest: number): void {
    this.pos.x += p.nx * p.pen;
    this.pos.z += p.nz * p.pen;
    const vn = (this.vx - ovx) * p.nx + (this.vz - ovz) * p.nz;
    if (vn >= 0) return;
    this.vx -= p.nx * vn * (1 + rest);
    this.vz -= p.nz * vn * (1 + rest);
    // Scraping along: a little friction, and the nose swings off the wall.
    this.vx *= 0.985;
    this.vz *= 0.985;
    const torque = p.rx * p.nz - p.rz * p.nx;
    this.turn(THREE.MathUtils.clamp(torque * -vn * 0.006, -0.06, 0.06));
  }

  // ================================================================ model

  private clearCar(): void {
    this.car.traverse((m) => m instanceof THREE.Mesh && m.geometry.dispose());
    this.car.clear();
    this.body = new THREE.Group();
    this.wheels = [];
    this.brakeLamps = [];
    this.beam?.dispose();
    this.beam = null;
  }

  private buildCar(): void {
    this.clearCar();
    const S = this.spec;
    const d = TOY_CARS[S.type];
    const make = (draw: (L: LocalFrame) => void): THREE.Group => {
      const b = new MeshBuilder();
      draw(new LocalFrame(b, 0, 0, 0, 0));
      const g = b.build({ ...this.o!.mats.materials, solid: this.plastic });
      // (The shadow map is only redrawn now and then: the car has a soft patch of shade instead.)
      g.traverse((m) => (m.castShadow = false));
      return g;
    };
    this.body.add(make((L) => drawToyCar(L, S.type, col(S.color), { body: true, trim: true })));
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.22, 0.06), this.brakeMat);
      m.position.set(s * (d.hw - 0.3), 0.77, d.zr + 0.02);
      m.visible = false;
      this.body.add(m);
      this.brakeLamps.push(m);
    }
    this.car.add(this.body);
    d.axles.forEach((z, i) => {
      for (const s of [-1, 1]) {
        const turn = new THREE.Group();
        turn.position.set(s * (d.hw - 0.05), d.wr, z);
        const spin = new THREE.Group();
        spin.add(make((L) => toyWheel(L, s * 0.001, 0, 0, d.wr)));
        turn.add(spin);
        this.car.add(turn);
        this.wheels.push({ turn, spin, front: i === 0 });
      }
    });
    const shade = new THREE.Mesh(new THREE.PlaneGeometry(d.hw * 2 + 1, d.zr - d.zf + 1).rotateX(-Math.PI / 2), this.shadeMat);
    shade.position.y = 0.1;
    shade.renderOrder = 2;
    this.car.add(shade);
    this.headlights();
  }

  private headlights(): void {
    if (this.night && !this.beam) {
      const { zf } = TOY_CARS[this.spec.type];
      this.beam = new THREE.SpotLight('#fff1cf', 26, 80, 0.42, 1, 0.6);
      this.beam.position.set(0, 1.3, zf - 0.1);
      this.beam.target.position.set(0, 0.1, zf - 18);
      this.car.add(this.beam, this.beam.target);
    } else if (!this.night && this.beam) {
      this.car.remove(this.beam, this.beam.target);
      this.beam.dispose();
      this.beam = null;
    }
  }

  private readonly tmp = { f: new THREE.Vector3(), r: new THREE.Vector3(), u: new THREE.Vector3(), b: new THREE.Vector3(), m: new THREE.Matrix4() };

  /** Put the model where the car is, tilted with the ground. */
  private pose(): void {
    const { f, r, u, b, m } = this.tmp;
    const W = this.wheelY;
    f.set(this.hx, this.slope(), this.hz).normalize();
    r.set(-this.hz, (W[1] + W[3] - W[0] - W[2]) / 2 / (2 * TOY_CARS[this.spec.type].hw - 0.3), this.hx);
    u.crossVectors(r, f).normalize();
    r.crossVectors(f, u);
    this.car.quaternion.setFromRotationMatrix(m.makeBasis(r, u, b.copy(f).negate()));
    this.car.position.copy(this.pos);
    this.body.rotation.set(this.lean.p, 0, this.lean.r);
    for (const w of this.wheels) {
      w.turn.rotation.y = w.front ? -this.steer : 0;
      w.spin.rotation.x = -this.spin;
    }
  }

  // ================================================================ camera

  /** Place the camera behind (or on) the car; `target` gets the point it looks at. */
  camera(cam: THREE.PerspectiveCamera, target: THREE.Vector3, dt: number): void {
    const d = TOY_CARS[this.spec.type];
    const mode = CAMERAS[this.cam];
    const big = this.spec.type >= TOY_BUS ? 1.5 : 0;
    const off = Math.atan2(this.hx, this.hz) - this.camYaw;
    this.camYaw += Math.atan2(Math.sin(off), Math.cos(off)) * (1 - Math.exp(-(mode === 'bumper' ? 14 : 4.5) * dt));
    // Looking round eases back once the mouse is let go and the car is moving.
    this.lookT -= dt;
    if (this.lookT < 0 && Math.abs(this.speed) > 2) {
      const k = Math.exp(-2.5 * dt);
      this.lookYaw *= k;
      this.lookPitch *= k;
    }
    const yaw = this.camYaw + this.lookYaw;
    const dx = Math.sin(yaw);
    const dz = Math.cos(yaw);
    // A wider view at speed.
    cam.fov += (52 + Math.min(14, Math.abs(this.speed) * 0.32) - cam.fov) * (1 - Math.exp(-4 * dt));
    cam.updateProjectionMatrix();
    if (mode === 'bumper') {
      const f = 0.15 - d.zf;
      const slope = this.slope();
      cam.position.set(this.pos.x + this.hx * f, this.pos.y + 1.25 + big * 0.7 + slope * f, this.pos.z + this.hz * f);
      target.set(cam.position.x + dx * 20, cam.position.y + (slope - this.lookPitch) * 20 - 0.8, cam.position.z + dz * 20);
      cam.lookAt(target);
      return;
    }
    const far = mode === 'far';
    const back = ((d.zr - d.zf) / 2 + (far ? 14 : 7) + big * 2) * this.zoom;
    const pitch = THREE.MathUtils.clamp((far ? 0.42 : 0.26) + this.lookPitch, 0.04, 1.3);
    target.set(this.pos.x, this.pos.y + 1.5 + big, this.pos.z);
    const at = cam.position.set(target.x - dx * back * Math.cos(pitch), target.y + back * Math.sin(pitch), target.z - dz * back * Math.cos(pitch));
    // Never behind a wall: closer at once, further away again gradually.
    const free = Math.max(0.25, this.world!.clear(target, at) * 0.92);
    this.clearK = free < this.clearK ? free : Math.min(free, this.clearK + dt * 0.8);
    at.lerpVectors(target, this.tmp.b.copy(at), this.clearK);
    at.y = Math.max(at.y, this.world!.ground(at.x, at.z, at.y + 0.6).y + 0.7);
    cam.lookAt(target.x + dx * 2, target.y + 0.4, target.z + dz * 2);
  }
}

const mean = (a: number[]) => (a[0] + a[1] + a[2] + a[3]) / 4;

// ================================================================ shapes

interface Push {
  /** Which way to move the car (unit), and how far. */
  nx: number;
  nz: number;
  pen: number;
  /** Where it was touched, from the car's centre. */
  rx: number;
  rz: number;
}

/** The car (centre 0, heading (hx, hz)) against a wall segment: the shortest way out, or null if clear. */
function wallPush(ax: number, az: number, bx: number, bz: number, hx: number, hz: number, hl: number, hw: number): Push | null {
  // Into the car's frame: u forward, v right.
  const au = ax * hx + az * hz;
  const av = -ax * hz + az * hx;
  const bu = bx * hx + bz * hz;
  const bv = -bx * hz + bz * hx;
  const u0 = Math.min(au, bu);
  const u1 = Math.max(au, bu);
  const v0 = Math.min(av, bv);
  const v1 = Math.max(av, bv);
  if (u0 >= hl || u1 <= -hl || v0 >= hw || v1 <= -hw) return null;
  let pen = Math.min(u1 + hl, hl - u0);
  let nu = u1 + hl < hl - u0 ? 1 : -1;
  let nv = 0;
  const pv = Math.min(v1 + hw, hw - v0);
  if (pv < pen) {
    pen = pv;
    nu = 0;
    nv = v1 + hw < hw - v0 ? 1 : -1;
  }
  const l = Math.hypot(bu - au, bv - av);
  if (l > 0.02) {
    const mu = -(bv - av) / l;
    const mv = (bu - au) / l;
    const dist = au * mu + av * mv;
    const out = hl * Math.abs(mu) + hw * Math.abs(mv) - Math.abs(dist);
    if (out <= 0) return null;
    if (out < pen) {
      pen = out;
      const s = dist > 0 ? -1 : 1;
      nu = mu * s;
      nv = mv * s;
    }
  }
  const cu = (Math.max(u0, -hl) + Math.min(u1, hl)) / 2;
  const cv = (Math.max(v0, -hw) + Math.min(v1, hw)) / 2;
  return { nx: hx * nu - hz * nv, nz: hz * nu + hx * nv, pen, rx: hx * cu - hz * cv, rz: hz * cu + hx * cv };
}

/** The car (centre 0) against another centred at (dx, dz), each with its heading and half sizes: the shortest way out, or null. */
function carPush(dx: number, dz: number, ax: number, az: number, al: number, aw: number, bx: number, bz: number, bl: number, bw: number): Push | null {
  let pen = Infinity;
  let nx = 0;
  let nz = 0;
  for (const [ux, uz] of [[ax, az], [-az, ax], [bx, bz], [-bz, bx]]) {
    const ra = al * Math.abs(ax * ux + az * uz) + aw * Math.abs(-az * ux + ax * uz);
    const rb = bl * Math.abs(bx * ux + bz * uz) + bw * Math.abs(-bz * ux + bx * uz);
    const dist = dx * ux + dz * uz;
    const o = ra + rb - Math.abs(dist);
    if (o <= 0) return null;
    if (o < pen) {
      pen = o;
      const s = dist > 0 ? -1 : 1;
      nx = ux * s;
      nz = uz * s;
    }
  }
  return { nx, nz, pen, rx: dx / 2, rz: dz / 2 };
}

/** The soft patch of shade under the car. */
function shadeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 vUv; void main() { vec2 p = min(vUv, 1.0 - vUv); float a = smoothstep(0.0, 0.2, p.x) * smoothstep(0.0, 0.12, p.y); gl_FragColor = vec4(0.0, 0.0, 0.0, a * 0.42); }',
  });
}
