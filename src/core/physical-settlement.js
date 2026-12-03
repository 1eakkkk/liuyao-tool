import { advanceCoinWorld, lineFromSum } from './physics.js';

// Diameter and half-thickness of the cylinders in createCoinWorld.
const COIN_DIAMETER = 1;
const COIN_HALF_THICKNESS = .035;

function isOverlappingStack(bodies) {
  return bodies.some((a, i) => bodies.slice(i + 1).some(b =>
    Math.abs(a.position.z - b.position.z) > COIN_HALF_THICKNESS &&
    Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y) < COIN_DIAMETER));
}

// Slightly overlapped cylinders can keep waking even after their poses stabilize.
function settledStackFaces(sim) {
  const { bodies, steps } = sim;
  const normals = bodies.map(body => body.quaternion.vmult(new CANNON.Vec3(0, 0, 1)).z);
  if (!normals.every(z => Math.abs(z) > .97) ||
      !bodies.every(body => body.position.z < .5) || !isOverlappingStack(bodies)) {
    sim.stackRest = null;
    return null;
  }
  const faces = normals.map(z => z > 0 ? '字' : '背');
  const rest = sim.stackRest;
  if (!rest || bodies.some((body, i) => faces[i] !== rest.faces[i] ||
    body.position.distanceSquared(rest.positions[i]) > .02 ** 2)) {
    sim.stackRest = { faces, positions: bodies.map(body => body.position.clone()), since: steps };
    return null;
  }
  return steps - rest.since >= 72 ? faces : null;
}

export function advanceCastCoinWorld(sim) {
  const result = advanceCoinWorld(sim);
  // Give ordinary physical settling eight seconds before checking a resting stack.
  if (result?.line || sim.steps < 8 * 120) return result;
  const coins = settledStackFaces(sim);
  if (!coins) return result;
  const sum = coins.reduce((total, face) => total + (face === '字' ? 2 : 3), 0);
  return { line: { ...lineFromSum(sum), coins } };
}
