export interface Point {
  x: number;
  y: number;
}

interface RopeNode extends Point {
  oldX: number;
  oldY: number;
  previousX: number;
  previousY: number;
}

export type WhipPhase = "active" | "dropping";

export interface WhipStrike extends Point {
  intensity: number;
  angle: number;
}

const SETTINGS = {
  segments: 28,
  segmentLength: 25,
  taper: 0.6,
  gravity: 1.2,
  dropGravity: 0.95,
  damping: 0.96,
  constraintPasses: 20,
  maximumStretch: 1.2,
  baseAngle: -1.12,
  horizontalAim: 0.4,
  verticalAim: 0.2,
  aimClamp: 2,
  handleSpring: 0.7,
  handleAngularDamping: 0.078,
  basePoseSegments: 2,
  baseStiffnessStart: 0.9,
  baseStiffnessEnd: 0.8,
  handleMaximumBend: 16,
  tipMaximumBend: 130,
  bendRigidityStart: 0.8,
  bendRigidityEnd: 0.12,
  wallBounce: 0.42,
  wallFriction: 0.86,
  crackSpeed: 235,
  crackCooldown: 200,
  firstCrackGrace: 350,
  settleFrames: 8,
  arcWidth: 260,
  arcHeight: 185,
} as const;

const segments = Array.from({ length: SETTINGS.segments - 1 }, (_, index) => {
  const length = SETTINGS.segmentLength * (1 - index / (SETTINGS.segments - 1) * (1 - SETTINGS.taper));
  const progress = index / (SETTINGS.segments - 2);
  const maximumBend = lerp(SETTINGS.handleMaximumBend, SETTINGS.tipMaximumBend, progress) * Math.PI / 180;
  return {
    length,
    maxLength: length * SETTINGS.maximumStretch,
    minAngle: Math.PI - maximumBend,
    minAngleCos: Math.cos(Math.PI - maximumBend),
    rigidity: lerp(SETTINGS.bendRigidityStart, SETTINGS.bendRigidityEnd, progress),
  };
});

export const maxWhipLength = Math.ceil(segments.reduce((sum, segment) => sum + segment.maxLength, 0));

export function createWhipSimulation(initialTarget: Point, spawnedAt: number) {
  const nodes = createWhip(initialTarget);
  const previousMouse = { ...initialTarget };
  let handleAngle: number = SETTINGS.baseAngle;
  let handleAngularVelocity = 0;
  let lastCrackAt = 0;
  let stillFrames = 0;
  let width = 0;
  let height = 0;
  let dropped = false;

  function resize(nextWidth: number, nextHeight: number) {
    width = nextWidth;
    height = nextHeight;
    stillFrames = 0;
  }

  // One physics step per animation frame. The clock is supplied by the caller.
  function step(mouse: Point, phase: WhipPhase, now: number): "idle" | "moving" | "dropped" | WhipStrike {
    if (dropped) return "idle";
    const dropping = phase === "dropping";
    if (!dropping && stillFrames >= SETTINGS.settleFrames &&
        mouse.x === previousMouse.x && mouse.y === previousMouse.y) return "idle";

    for (const node of nodes) {
      node.previousX = node.x;
      node.previousY = node.y;
    }
    if (!dropping) {
      const movementX = mouse.x - previousMouse.x;
      const movementY = mouse.y - previousMouse.y;
      const aimDelta = clamp(
        movementX * SETTINGS.horizontalAim + movementY * SETTINGS.verticalAim,
        -SETTINGS.aimClamp,
        SETTINGS.aimClamp,
      );
      const targetAngle = SETTINGS.baseAngle + aimDelta;
      handleAngularVelocity += wrapPi(targetAngle - handleAngle) * SETTINGS.handleSpring;
      handleAngularVelocity *= SETTINGS.handleAngularDamping;
      handleAngle = wrapPi(handleAngle + handleAngularVelocity);
    }

    const directionX = Math.cos(handleAngle);
    const directionY = Math.sin(handleAngle);
    integrate(nodes, dropping ? 0 : 1, dropping ? SETTINGS.dropGravity : SETTINGS.gravity);
    if (!dropping) pinHandle(nodes[0], mouse);
    capStretch(nodes);
    if (!dropping) applyWallCollisions(nodes, width, height);
    if (!dropping) applyBasePose(nodes, directionX, directionY);

    for (let pass = 0; pass < SETTINGS.constraintPasses; pass += 1) {
      constrainDistances(nodes, dropping);
      applyBendLimits(nodes);
      if (!dropping) applyBasePose(nodes, directionX, directionY);
      capStretch(nodes);
      if (!dropping) applyWallCollisions(nodes, width, height);
    }

    if (dropping) {
      dropped = nodes.every(node => node.y > height + 60);
      return dropped ? "dropped" : "moving";
    }

    previousMouse.x = mouse.x;
    previousMouse.y = mouse.y;
    // Collisions modify oldX/oldY to encode bounce, even while resting on the floor.
    const settled = Math.abs(handleAngle - SETTINGS.baseAngle) < 0.0001 &&
      nodes.every(node => Math.abs(node.x - node.previousX) < 0.01 && Math.abs(node.y - node.previousY) < 0.01);
    stillFrames = settled ? stillFrames + 1 : 0;

    const tip = nodes[nodes.length - 1];
    const tipVelocity = Math.hypot(tip.x - tip.oldX, tip.y - tip.oldY);
    if (tipVelocity <= SETTINGS.crackSpeed || now - spawnedAt < SETTINGS.firstCrackGrace ||
        now - lastCrackAt <= SETTINGS.crackCooldown) return "moving";

    lastCrackAt = now;
    return {
      x: clamp(tip.x, 12, width - 12),
      y: clamp(tip.y, 12, height - 12),
      intensity: clamp((tipVelocity - SETTINGS.crackSpeed) / 360 + 0.5, 0.5, 1),
      angle: Math.atan2(tip.y - tip.oldY, tip.x - tip.oldX) * 180 / Math.PI,
    };
  }

  return { nodes: nodes as readonly Point[], resize, step };
}

function createWhip(handle: Point): RopeNode[] {
  return Array.from({ length: SETTINGS.segments }, (_, index) => {
    const progress = index / (SETTINGS.segments - 1);
    const x = handle.x + progress * SETTINGS.arcWidth;
    const y = handle.y - Math.sin(progress * Math.PI * 0.75) * SETTINGS.arcHeight;
    return { x, y, oldX: x, oldY: y, previousX: x, previousY: y };
  });
}

function integrate(nodes: RopeNode[], start: number, gravity: number) {
  for (let index = start; index < nodes.length; index += 1) {
    const node = nodes[index];
    const velocityX = (node.x - node.oldX) * SETTINGS.damping;
    const velocityY = (node.y - node.oldY) * SETTINGS.damping;
    node.oldX = node.x;
    node.oldY = node.y;
    node.x += velocityX;
    node.y += velocityY + gravity;
  }
}

function pinHandle(root: RopeNode, mouse: Point) {
  root.x = mouse.x;
  root.y = mouse.y;
  root.oldX = mouse.x;
  root.oldY = mouse.y;
}

function applyBasePose(nodes: RopeNode[], directionX: number, directionY: number) {
  const guided = Math.min(SETTINGS.basePoseSegments, nodes.length - 1);
  for (let index = 1; index <= guided; index += 1) {
    const progress = (index - 1) / Math.max(guided - 1, 1);
    const stiffness = lerp(
      SETTINGS.baseStiffnessStart,
      SETTINGS.baseStiffnessEnd,
      progress,
    );
    const previous = nodes[index - 1];
    const node = nodes[index];
    const length = segments[index - 1].length;
    node.x = lerp(node.x, previous.x + directionX * length, stiffness);
    node.y = lerp(node.y, previous.y + directionY * length, stiffness);
  }
}

function capStretch(nodes: RopeNode[]) {
  for (let index = 0; index < nodes.length - 1; index += 1) {
    const current = nodes[index];
    const next = nodes[index + 1];
    const dx = next.x - current.x;
    const dy = next.y - current.y;
    const squared = dx * dx + dy * dy;
    const maximum = segments[index].maxLength;
    if (squared <= maximum * maximum) continue;
    const ratio = maximum / Math.sqrt(squared);
    next.x = current.x + dx * ratio;
    next.y = current.y + dy * ratio;
  }
}

function constrainDistances(nodes: RopeNode[], dropping: boolean) {
  for (let index = 0; index < nodes.length - 1; index += 1) {
    const current = nodes[index];
    const next = nodes[index + 1];
    const dx = next.x - current.x;
    const dy = next.y - current.y;
    const distance = Math.max(0.0001, Math.sqrt(dx * dx + dy * dy));
    const difference = (distance - segments[index].length) / distance * 0.5;
    const offsetX = dx * difference;
    const offsetY = dy * difference;
    if (index === 0 && !dropping) {
      next.x -= offsetX * 2;
      next.y -= offsetY * 2;
    } else {
      current.x += offsetX;
      current.y += offsetY;
      next.x -= offsetX;
      next.y -= offsetY;
    }
  }
}

function applyBendLimits(nodes: RopeNode[]) {
  for (let index = 1; index < nodes.length - 1; index += 1) {
    const previous = nodes[index - 1];
    const current = nodes[index];
    const next = nodes[index + 1];
    const firstX = previous.x - current.x;
    const firstY = previous.y - current.y;
    const secondX = next.x - current.x;
    const secondY = next.y - current.y;
    const firstLength = Math.max(0.0001, Math.sqrt(firstX * firstX + firstY * firstY));
    const secondLength = Math.max(0.0001, Math.sqrt(secondX * secondX + secondY * secondY));
    const { minAngle, minAngleCos, rigidity } = segments[index];
    // Cosine decreases on [0, π]. Only over-bent joints need an angle.
    const dot = firstX * secondX + firstY * secondY;
    if (dot <= minAngleCos * firstLength * secondLength) continue;
    const direction = firstX * secondY - firstY * secondX >= 0 ? 1 : -1;
    const targetAngle = Math.atan2(firstY, firstX) + direction * minAngle;
    const targetX = current.x + Math.cos(targetAngle) * secondLength;
    const targetY = current.y + Math.sin(targetAngle) * secondLength;
    next.x = lerp(next.x, targetX, rigidity);
    next.y = lerp(next.y, targetY, rigidity);
  }
}

function applyWallCollisions(nodes: RopeNode[], width: number, height: number) {
  for (let index = 1; index < nodes.length; index += 1) {
    const node = nodes[index];
    let velocityX = node.x - node.oldX;
    let velocityY = node.y - node.oldY;
    let hit = false;

    if (node.x < 0 || node.x > width) {
      node.x = clamp(node.x, 0, width);
      velocityX = -velocityX * SETTINGS.wallBounce;
      velocityY *= SETTINGS.wallFriction;
      hit = true;
    }
    if (node.y < 0 || node.y > height) {
      node.y = clamp(node.y, 0, height);
      velocityY = -velocityY * SETTINGS.wallBounce;
      velocityX *= SETTINGS.wallFriction;
      hit = true;
    }
    if (hit) {
      node.oldX = node.x - velocityX;
      node.oldY = node.y - velocityY;
    }
  }
}

function wrapPi(value: number) {
  let wrapped = value;
  while (wrapped > Math.PI) wrapped -= Math.PI * 2;
  while (wrapped < -Math.PI) wrapped += Math.PI * 2;
  return wrapped;
}

function lerp(from: number, to: number, amount: number) {
  return from + (to - from) * amount;
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}
