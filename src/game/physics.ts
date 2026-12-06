export interface CarInput {
  throttle: number; // -1 (brake/reverse) .. 1 (accelerate)
  steer: number; // -1 (left) .. 1 (right)
}

export interface CarTuning {
  maxSpeed: number;
  maxReverseSpeed: number;
  acceleration: number;
  brakeDeceleration: number;
  drag: number;
  turnRate: number; // rad/s at full steer, full speed
  grip: number; // 0..1, how fast velocity direction snaps to heading (lower = more drift)
  radius: number; // collision radius in px
}

export const DEFAULT_TUNING: CarTuning = {
  // 460 world units maps to 46 km/h on the HUD (10 units per km/h).
  maxSpeed: 460,
  maxReverseSpeed: -180,
  acceleration: 700,
  brakeDeceleration: 480,
  drag: 1.4,
  turnRate: 3.1,
  grip: 6.5,
  radius: 16,
};

export const BOOST_DURATION = 2.5; // seconds
export const BOOST_COOLDOWN = 4; // seconds before a pad can retrigger on the same car
const BOOST_SPEED_MULT = 1.65;
const BOOST_ACCEL_MULT = 1.8;
const POTHOLE_SPEED_LOSS = 0.5; // fraction of speed shed on impact
export const POTHOLE_COOLDOWN = 1.2; // seconds before the same pothole can retrigger

export class Car {
  x: number;
  y: number;
  angle: number; // radians, 0 = facing +x
  vx = 0;
  vy = 0;
  speed = 0; // signed scalar along heading, derived each step

  lap = 0;
  // Starts at 1, not 0: the car is already sitting on checkpoint 0 (the
  // start/finish line) at spawn, so checkpoint 0 must not count as
  // "reached" until the car comes back around to it after checkpoint
  // (checkpointCount - 1) — otherwise every lap (including the race
  // finish) completes one checkpoint-width early.
  nextCheckpoint = 1;
  finished = false;
  raceTimeMs = 0;
  tuning: CarTuning;
  /** Last centerline segment index this car was progressing through; keeps
   * lap-progress tracking local instead of a global nearest-point search
   * (which can misfire on hairpins/chicanes where two unrelated parts of
   * the loop pass close to each other in space). */
  segmentHint = 0;
  /** Fractional arc-length position (0..1) around the track, updated
   * alongside segmentHint. AI steering needs this — segmentHint alone
   * only identifies which (potentially very long) hand-authored segment
   * the car is nearest to, not where within it, which isn't precise
   * enough to aim a lookahead point from. */
  progress = 0;

  topSpeed = 0;
  boostTimer = 0;
  boostCooldown = 0;
  potholeCooldown = 0;

  constructor(x: number, y: number, angle: number, tuning: CarTuning = DEFAULT_TUNING) {
    this.x = x;
    this.y = y;
    this.angle = angle;
    this.tuning = tuning;
  }

  reset(x: number, y: number, angle: number) {
    this.x = x;
    this.y = y;
    this.angle = angle;
    this.vx = 0;
    this.vy = 0;
    this.speed = 0;
    this.lap = 0;
    this.nextCheckpoint = 1;
    this.finished = false;
    this.raceTimeMs = 0;
    this.topSpeed = 0;
    this.boostTimer = 0;
    this.boostCooldown = 0;
    this.potholeCooldown = 0;
    this.segmentHint = 0;
    this.progress = 0;
  }

  /** Grants a temporary speed/acceleration boost; safe to call repeatedly (cooldown-gated by the caller). */
  applyBoost() {
    this.boostTimer = BOOST_DURATION;
    this.boostCooldown = BOOST_COOLDOWN;
  }

  get boosting() {
    return this.boostTimer > 0;
  }

  /** Jolts the car for driving over a pothole; safe to call repeatedly (cooldown-gated by the caller). */
  hitPothole() {
    this.vx *= 1 - POTHOLE_SPEED_LOSS;
    this.vy *= 1 - POTHOLE_SPEED_LOSS;
    this.potholeCooldown = POTHOLE_COOLDOWN;
  }

  step(dt: number, input: CarInput) {
    if (this.boostTimer > 0) this.boostTimer = Math.max(0, this.boostTimer - dt);
    if (this.boostCooldown > 0) this.boostCooldown = Math.max(0, this.boostCooldown - dt);
    if (this.potholeCooldown > 0) this.potholeCooldown = Math.max(0, this.potholeCooldown - dt);

    const boosted = this.boosting;
    const t: CarTuning = boosted
      ? {
          ...this.tuning,
          maxSpeed: this.tuning.maxSpeed * BOOST_SPEED_MULT,
          acceleration: this.tuning.acceleration * BOOST_ACCEL_MULT,
        }
      : this.tuning;
    const fx = Math.cos(this.angle);
    const fy = Math.sin(this.angle);

    // Signed forward speed = velocity projected onto heading.
    this.speed = this.vx * fx + this.vy * fy;

    let engineForce = 0;
    if (input.throttle > 0) {
      engineForce = t.acceleration * input.throttle;
    } else if (input.throttle < 0) {
      // Braking is stronger while moving forward, gentle reverse from a stop.
      engineForce = (this.speed > 5 ? t.brakeDeceleration : t.acceleration) * input.throttle;
    }

    this.vx += fx * engineForce * dt;
    this.vy += fy * engineForce * dt;

    // Drag (air/rolling resistance).
    const dragFactor = Math.max(0, 1 - t.drag * dt);
    this.vx *= dragFactor;
    this.vy *= dragFactor;

    this.speed = this.vx * fx + this.vy * fy;
    const clampedSpeed = clamp(this.speed, t.maxReverseSpeed, t.maxSpeed);
    if (clampedSpeed !== this.speed) {
      this.vx += fx * (clampedSpeed - this.speed);
      this.vy += fy * (clampedSpeed - this.speed);
      this.speed = clampedSpeed;
    }

    // Steering: ramps to full turn rate quickly (by ~20% of max speed) so the
    // car feels responsive, but still can't pivot in place when stopped.
    // Sign matches direction of travel so reversing steers the "right" way.
    const speedRatio = clamp(this.speed / t.maxSpeed, -1, 1);
    const turnResponse = Math.sign(speedRatio) * Math.min(1, Math.abs(speedRatio) / 0.2);
    this.angle += input.steer * t.turnRate * turnResponse * dt;

    // Grip: blend velocity vector back toward the heading direction so the
    // car doesn't drift forever, but still slides a bit through corners.
    const nfx = Math.cos(this.angle);
    const nfy = Math.sin(this.angle);
    const targetVx = nfx * this.speed;
    const targetVy = nfy * this.speed;
    const gripBlend = clamp(t.grip * dt, 0, 1);
    this.vx = lerp(this.vx, targetVx, gripBlend);
    this.vy = lerp(this.vy, targetVy, gripBlend);

    this.x += this.vx * dt;
    this.y += this.vy * dt;

    this.topSpeed = Math.max(this.topSpeed, Math.abs(this.speed));
    if (!this.finished) this.raceTimeMs += dt * 1000;
  }
}

/**
 * Both cars are locally simulated here (the local player and AI bots, all
 * stepped by the same peer), so — unlike resolveCarCollision below — both
 * sides can actually be pushed and have their velocity affected. Without
 * this, hitting another car felt like hitting a wall: only the attacker
 * moved, the other car just sat there like a fixed obstacle.
 */
export function resolveMutualCarCollision(a: Car, b: Car): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  const minDist = a.tuning.radius + b.tuning.radius;
  if (dist <= 0 || dist >= minDist) return false;

  const nx = dx / dist;
  const ny = dy / dist;
  const overlap = minDist - dist;
  a.x -= (nx * overlap) / 2;
  a.y -= (ny * overlap) / 2;
  b.x += (nx * overlap) / 2;
  b.y += (ny * overlap) / 2;

  // Exchange the velocity component along the collision normal (equal
  // "mass" elastic-ish swap) so the car that got hit visibly takes off,
  // instead of just absorbing the attacker's push.
  const aInto = a.vx * nx + a.vy * ny;
  const bInto = b.vx * nx + b.vy * ny;
  const restitution = 1.15;
  a.vx += nx * (bInto - aInto) * restitution;
  a.vy += ny * (bInto - aInto) * restitution;
  b.vx += nx * (aInto - bInto) * restitution;
  b.vy += ny * (aInto - bInto) * restitution;
  return true;
}

/** Pushes `car` out of `other` if they overlap; only moves `car` (each peer resolves its own car). */
/** Returns true if a collision was resolved (useful for triggering a bump sound/effect). */
export function resolveCarCollision(car: Car, other: Car): boolean {
  const dx = other.x - car.x;
  const dy = other.y - car.y;
  const dist = Math.hypot(dx, dy);
  const minDist = car.tuning.radius + other.tuning.radius;
  if (dist <= 0 || dist >= minDist) return false;

  const nx = dx / dist;
  const ny = dy / dist;
  const overlap = minDist - dist;
  car.x -= nx * overlap;
  car.y -= ny * overlap;

  const into = car.vx * nx + car.vy * ny;
  if (into > 0) {
    car.vx -= nx * into * 1.3;
    car.vy -= ny * into * 1.3;
  }
  return true;
}

/**
 * A closed rail crossing isn't a round obstacle — it's a wall across the
 * road at one point along it. Modeling it as a circle (the old approach)
 * meant its radius had to reach the road's full half-width just to block
 * corner-to-corner, which made the car "hit" it far before actually
 * reaching the gate. This only resists motion along the barrier's own
 * travel axis, so the stop happens right at the barrier's thickness, not
 * some large radius away from its center.
 */
export function resolveLineBarrier(
  car: Car,
  barrier: { x: number; y: number; angle: number; halfWidth: number; halfThickness: number },
): boolean {
  const dx = car.x - barrier.x;
  const dy = car.y - barrier.y;
  const cos = Math.cos(barrier.angle);
  const sin = Math.sin(barrier.angle);
  const alongTravel = dx * cos + dy * sin;
  const acrossRoad = -dx * sin + dy * cos;
  const halfT = barrier.halfThickness + car.tuning.radius;
  if (Math.abs(alongTravel) >= halfT || Math.abs(acrossRoad) >= barrier.halfWidth) return false;

  const sign = alongTravel >= 0 ? 1 : -1;
  const overlap = halfT - Math.abs(alongTravel);
  car.x += cos * sign * overlap;
  car.y += sin * sign * overlap;

  const into = (car.vx * cos + car.vy * sin) * sign;
  if (into > 0) {
    car.vx -= cos * sign * into * 1.3;
    car.vy -= sin * sign * into * 1.3;
  }
  return true;
}

/** Same shape as resolveCarCollision but against a fixed point (barricades). */
export function resolveStaticCollision(car: Car, obstacle: { x: number; y: number; radius: number }): boolean {
  const dx = obstacle.x - car.x;
  const dy = obstacle.y - car.y;
  const dist = Math.hypot(dx, dy);
  const minDist = car.tuning.radius + obstacle.radius;
  if (dist <= 0 || dist >= minDist) return false;

  const nx = dx / dist;
  const ny = dy / dist;
  const overlap = minDist - dist;
  car.x -= nx * overlap;
  car.y -= ny * overlap;

  const into = car.vx * nx + car.vy * ny;
  if (into > 0) {
    car.vx -= nx * into * 1.3;
    car.vy -= ny * into * 1.3;
  }
  return true;
}

export function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

export function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}
