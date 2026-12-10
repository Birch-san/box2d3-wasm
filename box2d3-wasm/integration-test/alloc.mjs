// JS heap allocation per call of the zero-garbage helpers (csrc/hotpaths.cpp), next to their allocating
// equivalents. Run: node integration-test/alloc.mjs [flavour ...] (default: every flavour that is built).
//
// Measured with V8's sampling heap profiler (8 byte sampling interval, objects already collected
// included), the method the demos use in the browser. process.memoryUsage().heapUsed with --expose-gc
// is not usable for this: young generation allocations are not reflected reliably (a loop allocating a
// 28 byte object per iteration shows ~1 byte per iteration), and v8's total_allocated_bytes is updated
// in large blocks. Every case of the first table is warmed up first, so the numbers are for optimized
// (hot) code: V8 keeps doubles unboxed when it inlines the embind invoker, while a handle, value object
// or typed array returned to JS is always a new object. The second table measures barely warmed up
// (baseline tier) code, where every fractional double argument is a new heap number: the ...XY
// variants allocate there, the ...From variants (arguments read from wasm memory) do not.
//
// Asserts that every helper allocates less than 1 byte per call (sampling noise of the profiler's own
// bookkeeping is ~0.1 byte per call).
import { strict as assert } from 'assert';
import { existsSync } from 'fs';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { Session } from 'node:inspector/promises';

const LIMIT = 1.0;
const flavours = process.argv.slice(2);
const all = ['deluxe', 'compat', 'deluxe-double', 'compat-double'];
const selected = (flavours.length ? flavours : all)
  .filter((f) => existsSync(new URL(`../build/dist/es/${f}/Box2D.${f}.mjs`, import.meta.url)));
assert(selected.length > 0, 'no build found');

// One process per flavour: closures created from the same code share V8's type feedback, so a second
// module instance would make the call sites polymorphic. V8 then no longer inlines the embind invokers
// and boxes the double arguments at the call site (16 bytes each), which is the caller's cost, not the
// helper's (see the README).
if (selected.length > 1) {
  let failed = 0;
  for (const flavour of selected) {
    const { status } = spawnSync(process.execPath, [fileURLToPath(import.meta.url), flavour], { stdio: 'inherit' });
    if (status !== 0) failed++;
  }
  process.exit(failed === 0 ? 0 : 1);
}

const session = new Session();
session.connect();
await session.post('HeapProfiler.enable');

async function bytesPerCall(fn, warmup, n) {
  for (let i = 0; i < warmup; ++i) fn(i);
  await session.post('HeapProfiler.startSampling', {
    samplingInterval: 8, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true,
  });
  for (let i = 0; i < n; ++i) fn(i);
  const { profile } = await session.post('HeapProfiler.stopSampling');
  let total = 0;
  const sites = new Map();
  const walk = (node) => {
    total += node.selfSize;
    if (node.selfSize > 0) {
      const site = `${node.callFrame.functionName || '(anonymous)'}:${node.callFrame.lineNumber + 1}`;
      sites.set(site, (sites.get(site) ?? 0) + node.selfSize);
    }
    for (const child of node.children) walk(child);
  };
  walk(profile.head);
  if (process.env.ALLOC_SITES) {
    console.log('     ' + [...sites].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} ${(v / n).toFixed(1)}`).join(', '));
  }
  return total / n;
}

let failures = 0;
for (const flavour of selected) {
  const { default: Factory } = await import(`../build/dist/es/${flavour}/Box2D.${flavour}.mjs`);
  const b2 = await Factory({ pthreadCount: 0 });
  const far = flavour.endsWith('double') ? 1.0e7 : 0;
  const Pos = b2.b2Pos ?? b2.b2Vec2;

  // heap views, the documented pattern
  let pages = -1, f64, f32;
  const views = () => {
    const p = b2.b2Heap_GetPageCount();
    if (p !== pages) {
      pages = p;
      b2.b2Heap_RefreshViews();
      f64 = new Float64Array(b2.HEAPU8.buffer);
      f32 = new Float32Array(b2.HEAPU8.buffer);
    }
  };
  views();
  const out = b2.b2Scratch_GetPointer();
  const o = out >> 3;
  // "registers": hot code passes doubles read from typed arrays
  const r = new Float64Array(8);
  r[0] = 0.25; r[1] = -0.5; r[2] = far + 1.25; r[3] = 3.5;

  // a world with 20 boxes on the ground (awake: sleeping disabled)
  const worldDef = b2.b2DefaultWorldDef();
  worldDef.enableSleep = false;
  const worldId = b2.b2CreateWorld(worldDef);
  const bodyDef = b2.b2DefaultBodyDef();
  bodyDef.position.Set(far, -1);
  const groundId = b2.b2CreateBody(worldId, bodyDef);
  const shapeDef = b2.b2DefaultShapeDef();
  b2.b2CreatePolygonShape(groundId, shapeDef, b2.b2MakeBox(30, 1));
  bodyDef.type = b2.b2BodyType.b2_dynamicBody;
  const bodies = [], shapes = [];
  const box = b2.b2MakeBox(0.4, 0.3);
  for (let i = 0; i < 20; ++i) {
    bodyDef.position.Set(far + 1.2 * (i % 10) - 6, 0.5 + Math.floor(i / 10));
    const bodyId = b2.b2CreateBody(worldId, bodyDef);
    shapes.push(b2.b2CreatePolygonShape(bodyId, shapeDef, box));
    bodies.push(bodyId);
  }
  for (let i = 0; i < 30; ++i) b2.b2World_Step(worldId, 1 / 60, 4);
  const bodyId = bodies[3], shapeId = shapes[3];
  const vec = new b2.b2Vec2(0.25, -0.5);
  const pos = new Pos(far + 1.25, 3.5);
  const rot = b2.b2MakeRot(0.3);
  const xf = new b2.b2Transform();
  xf.q.SetAngle(0);
  const filter = b2.b2DefaultQueryFilter();
  const up = new b2.b2Vec2(0, 1);
  const surface = new Pos(far, 0.1);
  const zero = new b2.b2Vec2(0, 0);
  const down = new b2.b2Vec2(0, -10);

  const set = new b2.BodyStateBuffer(bodies.length);
  for (const id of bodies) set.Add(id);
  set.SetOrigin(far, 0);
  const eventsPtr = b2._malloc(b2.B2_BODY_MOVE_EVENT_BYTES * 64);

  const pogoDef = b2.b2DefaultPogoJointDef();
  pogoDef.base.bodyIdA = groundId;
  pogoDef.base.bodyIdB = bodies[5];
  pogoDef.restLength = 0.5;
  const pogoId = b2.b2CreatePogoJoint(worldId, pogoDef);
  const jointId = { index1: 0, world0: 0, generation: 0 };
  const moverDef = b2.b2DefaultMoverJointDef();
  moverDef.base.bodyIdA = groundId;
  moverDef.base.bodyIdB = bodies[6];
  const moverId = b2.b2CreateMoverJoint(worldId, moverDef);

  // particles: a system with room for the creation cases, an elastic group
  const systemDef = b2.b2DefaultParticleSystemDef();
  systemDef.radius = 0.05;
  systemDef.origin = new Pos(far, 5);
  const systemId = b2.b2CreateParticleSystem(worldId, systemDef);
  const groupDef = b2.b2DefaultParticleGroupDef();
  groupDef.shape = b2.b2MakePolygonProxy(b2.b2MakeBox(0.3, 0.3));
  groupDef.flags = b2.b2ParticleFlag.b2_elasticParticle;
  const groupId = b2.b2CreateParticleGroup(systemId, groupDef);
  for (let i = 0; i < 5; ++i) b2.b2World_Step(worldId, 1 / 60, 4);
  const particleDef = b2.b2DefaultParticleDef();
  const offsetsPtr = b2._malloc(4 * b2.b2ParticleBufferSlot.slotCount);
  // arguments of the ...From variants
  const args = b2._malloc(8 * 32);
  // [0]: a vector and a point, [2]: a ray (origin, translation), [16]: buoyancy (normal, surface point,
  // density, current, drags, gravity)
  views();
  f64.set([0.25, -0.5, far + 1.25, 3.5, 0, -10], args >> 3);
  f64.set([0, 1, far, 0.1, 1, 0, 0, 0.5, 0.5, 0, -10], (args >> 3) + 16);
  const particleArgs = b2._malloc(8 * 8);
  views();
  f64.set([0.25, -0.5, 0, 0, 0, 0xff8040ff, 0], particleArgs >> 3);
  const pogoValues = b2._malloc(8 * b2.B2_POGO_JOINT_FROM_VALUES);
  views();
  f64.set([0, 0, 1, 0, 0, -0.3, 1, 0, 0, 1, 5, 0.7, 0.5, 100, 100, 0, 0], pogoValues >> 3);
  const requestColors = b2.b2ParticleBufferFlag.requestColors;
  b2.b2World_EnableProfiling(worldId, false);
  views();

  // [name, allocating equivalent or null, helper, warmup calls, measured calls]
  const cases = [
    ['b2World_Step (profiling on) / profiling off',
      () => { b2.b2World_EnableProfiling(worldId, true); b2.b2World_Step(worldId, 1 / 60, 4); b2.b2World_EnableProfiling(worldId, false); },
      () => b2.b2World_Step(worldId, 1 / 60, 4), 2000, 2000],
    ['b2Body_GetPosition / GetPositionInto',
      () => { const p = b2.b2Body_GetPosition(bodyId); r[4] = p.x + p.y; p.delete(); },
      () => { b2.b2Body_GetPositionInto(bodyId, out); r[4] = f64[o] + f64[o + 1]; }],
    ['b2Body_GetRotation / GetRotationInto',
      () => { const q = b2.b2Body_GetRotation(bodyId); r[4] = q.c; q.delete(); },
      () => { b2.b2Body_GetRotationInto(bodyId, out); r[4] = f64[o]; }],
    ['b2Body_GetTransform / GetTransformInto',
      () => { const t = b2.b2Body_GetTransform(bodyId); const p = t.p; r[4] = p.x; t.delete(); },
      () => { b2.b2Body_GetTransformInto(bodyId, out); r[4] = f64[o]; }],
    ['b2Body_GetLinearVelocity / GetLinearVelocityInto',
      () => { const v = b2.b2Body_GetLinearVelocity(bodyId); r[4] = v.x; v.delete(); },
      () => { b2.b2Body_GetLinearVelocityInto(bodyId, out); r[4] = f64[o]; }],
    ['position+rotation+velocity getters / GetStateInto',
      () => {
        const p = b2.b2Body_GetPosition(bodyId), q = b2.b2Body_GetRotation(bodyId), v = b2.b2Body_GetLinearVelocity(bodyId);
        r[4] = p.x + q.c + v.x + b2.b2Body_GetAngularVelocity(bodyId);
        p.delete(); q.delete(); v.delete();
      },
      () => { b2.b2Body_GetStateInto(bodyId, out); r[4] = f64[o] + f64[o + 2] + f64[o + 4] + f64[o + 6]; }],
    ['b2Body_GetWorldCenter / GetWorldCenterInto',
      () => { const p = b2.b2Body_GetWorldCenter(bodyId); r[4] = p.x; p.delete(); },
      () => { b2.b2Body_GetWorldCenterInto(bodyId, out); r[4] = f64[o]; }],
    ['b2Body_GetWorldPoint / GetWorldPointInto',
      () => { const p = b2.b2Body_GetWorldPoint(bodyId, vec); r[4] = p.x; p.delete(); },
      () => { b2.b2Body_GetWorldPointInto(bodyId, r[0], r[1], out); r[4] = f64[o]; }],
    ['b2Body_GetLocalPoint / GetLocalPointInto',
      () => { const p = b2.b2Body_GetLocalPoint(bodyId, pos); r[4] = p.x; p.delete(); },
      () => { b2.b2Body_GetLocalPointInto(bodyId, r[2], r[3], out); r[4] = f64[o]; }],
    ['b2Body_GetWorldVector / GetWorldVectorInto',
      () => { const p = b2.b2Body_GetWorldVector(bodyId, vec); r[4] = p.x; p.delete(); },
      () => { b2.b2Body_GetWorldVectorInto(bodyId, r[0], r[1], out); r[4] = f64[o]; }],
    ['b2Body_GetWorldPointVelocity / ...Into',
      () => { const p = b2.b2Body_GetWorldPointVelocity(bodyId, pos); r[4] = p.x; p.delete(); },
      () => { b2.b2Body_GetWorldPointVelocityInto(bodyId, r[2], r[3], out); r[4] = f64[o]; }],
    ['b2Body_GetLocalPointVelocity / ...Into',
      () => { const p = b2.b2Body_GetLocalPointVelocity(bodyId, vec); r[4] = p.x; p.delete(); },
      () => { b2.b2Body_GetLocalPointVelocityInto(bodyId, r[0], r[1], out); r[4] = f64[o]; }],
    ['b2Body_SetLinearVelocity(b2Vec2) / SetLinearVelocityXY',
      () => { vec.x = r[0]; b2.b2Body_SetLinearVelocity(bodyId, vec); },
      () => b2.b2Body_SetLinearVelocityXY(bodyId, r[0], r[1])],
    ['b2Body_ApplyForceToCenter(b2Vec2) / ...XY',
      () => { vec.x = r[0]; b2.b2Body_ApplyForceToCenter(bodyId, vec, true); },
      () => b2.b2Body_ApplyForceToCenterXY(bodyId, r[0], r[1], true)],
    ['b2Body_ApplyForce(b2Vec2, b2Pos) / ApplyForceXY',
      () => b2.b2Body_ApplyForce(bodyId, vec, pos, true),
      () => b2.b2Body_ApplyForceXY(bodyId, r[0], r[1], r[2], r[3], true)],
    ['b2Body_ApplyLinearImpulse / ...XY',
      () => b2.b2Body_ApplyLinearImpulse(bodyId, zero, pos, true),
      () => b2.b2Body_ApplyLinearImpulseXY(bodyId, 0, 0, r[2], r[3], true)],
    ['b2Body_ApplyLinearImpulseToCenter / ...XY',
      () => b2.b2Body_ApplyLinearImpulseToCenter(bodyId, zero, true),
      () => b2.b2Body_ApplyLinearImpulseToCenterXY(bodyId, 0, 0, true)],
    ['b2Body_SetTransform + GetRotation / SetTransformXY + GetRotationInto',
      () => { const p = b2.b2Body_GetPosition(bodyId), q = b2.b2Body_GetRotation(bodyId); b2.b2Body_SetTransform(bodyId, p, q); p.delete(); q.delete(); },
      () => { b2.b2Body_GetTransformInto(bodyId, out); b2.b2Body_SetTransformXY(bodyId, f64[o], f64[o + 1], f64[o + 2], f64[o + 3]); }],
    ['b2World_CastRayClosest / CastRayClosestXY',
      () => { const ray = b2.b2World_CastRayClosest(worldId, pos, down, filter); const p = ray.point; r[4] = ray.hit ? p.x : 0; ray.delete(); },
      () => { r[4] = b2.b2World_CastRayClosestXY(worldId, r[2], r[3], 0, -10, filter, out) ? f64[o] : 0; }],
    ['b2World_GetGravity / GetGravityInto',
      () => { const g = b2.b2World_GetGravity(worldId); r[4] = g.y; g.delete(); },
      () => { b2.b2World_GetGravityInto(worldId, out); r[4] = f64[o + 1]; }],
    ['20 x GetPosition+GetRotation / BodyStateBuffer.Update',
      () => { for (let k = 0; k < bodies.length; ++k) { const p = b2.b2Body_GetPosition(bodies[k]); const q = b2.b2Body_GetRotation(bodies[k]); r[4] = p.x + q.c; p.delete(); q.delete(); } },
      () => { set.Update(); r[4] = f32[set.GetDataPointer() >> 2]; }, 100000, 5000],
    ['b2World_GetBodyEvents + GetMoveEvent / BodyStateBuffer.UpdateMoved',
      () => { const e = b2.b2World_GetBodyEvents(worldId); for (let k = 0; k < e.moveCount; ++k) { const m = e.GetMoveEvent(k); r[4] = m.bodyId.index1; m.delete(); } e.delete(); },
      () => { r[4] = set.UpdateMoved(worldId); }, 100000, 5000],
    ['  (same) / b2World_GetBodyMoveEventsInto',
      null,
      () => { r[4] = b2.b2World_GetBodyMoveEventsInto(worldId, eventsPtr, 64, far, 0); }, 100000, 5000],
    ['b2Shape_ApplyBuoyancy / ApplyBuoyancyXY',
      () => b2.b2Shape_ApplyBuoyancy(shapeId, up, surface, 1, zero, 0.5, 0.5, true),
      () => b2.b2Shape_ApplyBuoyancyXY(shapeId, 0, 1, far, 0.1, 1, 0, 0, 0.5, 0.5, true)],
    ['b2Shape_ApplyBuoyancyWithGravity / ...XY',
      () => b2.b2Shape_ApplyBuoyancyWithGravity(shapeId, up, surface, 1, zero, 0.5, 0.5, vec, true),
      () => b2.b2Shape_ApplyBuoyancyWithGravityXY(shapeId, 0, 1, far, 0.1, 1, 0, 0, 0.5, 0.5, r[0], r[1], true)],
    ['b2Shape_ApplyWind / ApplyWindXY',
      () => b2.b2Shape_ApplyWind(shapeId, zero, 1, 0, true),
      () => b2.b2Shape_ApplyWindXY(shapeId, 0, 0, 1, 0, true)],
    ['b2CreatePogoJoint+Destroy / CreatePogoJointInto+Destroy',
      () => b2.b2DestroyJoint(b2.b2CreatePogoJoint(worldId, pogoDef)),
      () => {
        b2.b2CreatePogoJointInto(worldId, pogoDef, out);
        // | 0 keeps the fields small integers: double fields would be boxed when embind reads them
        jointId.index1 = f64[o] | 0; jointId.world0 = f64[o + 1] | 0; jointId.generation = f64[o + 2] | 0;
        b2.b2DestroyJoint(jointId);
      }],
    ['pogo GetCurrentLength/Speed/Impulse / PogoJoint_GetStateInto',
      () => { r[4] = b2.b2PogoJoint_GetCurrentLength(pogoId) + b2.b2PogoJoint_GetCurrentSpeed(pogoId) + b2.b2PogoJoint_GetImpulse(pogoId); },
      () => { b2.b2PogoJoint_GetStateInto(pogoId, out); r[4] = f64[o] + f64[o + 1] + f64[o + 2]; }],
    ['b2Joint_GetConstraintForce / ...Into',
      () => { const f = b2.b2Joint_GetConstraintForce(pogoId); r[4] = f.x; f.delete(); },
      () => { b2.b2Joint_GetConstraintForceInto(pogoId, out); r[4] = f64[o]; }],
    ['b2Joint_SetLocalFrameA(b2Transform) / SetLocalFrameAXY',
      () => b2.b2Joint_SetLocalFrameA(pogoId, xf),
      () => b2.b2Joint_SetLocalFrameAXY(pogoId, 0, 0, 1, 0)],
    ['b2MoverJoint_SetLinearVelocity / ...XY',
      () => b2.b2MoverJoint_SetLinearVelocity(moverId, zero),
      () => b2.b2MoverJoint_SetLinearVelocityXY(moverId, r[0], r[1])],
    ['particle views (positions, velocities, colors, weights) / GetBufferOffsets',
      () => {
        r[4] = b2.b2ParticleSystem_GetPositions(systemId)[0] + b2.b2ParticleSystem_GetVelocities(systemId)[0] +
          b2.b2ParticleSystem_GetColors(systemId)[0] + b2.b2ParticleSystem_GetWeights(systemId).length;
      },
      () => { r[4] = b2.b2ParticleSystem_GetBufferOffsets(systemId, offsetsPtr, requestColors); }],
    // destroyed right away, the zombies are removed by a step every 1024 calls (no garbage without profiling)
    ['b2ParticleSystem_CreateParticle(def) / CreateParticleXY',
      (i) => {
        particleDef.position.x = r[0];
        b2.b2ParticleSystem_DestroyParticle(systemId, b2.b2ParticleSystem_CreateParticle(systemId, particleDef));
        if ((i & 1023) === 1023) b2.b2World_Step(worldId, 1 / 60, 1);
      },
      (i) => {
        b2.b2ParticleSystem_DestroyParticle(systemId, b2.b2ParticleSystem_CreateParticleXY(systemId, r[0], r[1], 0, 0, 0, 0xff8040ff, 0));
        if ((i & 1023) === 1023) b2.b2World_Step(worldId, 1 / 60, 1);
      }],
    ['group GetCenter/LinearVelocity/AngularVelocity / GetStateInto',
      () => { const c = b2.b2ParticleGroup_GetCenter(groupId), v = b2.b2ParticleGroup_GetLinearVelocity(groupId); r[4] = c.x + v.x + b2.b2ParticleGroup_GetAngularVelocity(groupId); c.delete(); v.delete(); },
      () => { b2.b2ParticleGroup_GetStateInto(groupId, out); r[4] = f64[o] + f64[o + 2] + f64[o + 4]; }],
    ['b2ParticleGroup_GetTransform / GetTransformInto',
      () => { const t = b2.b2ParticleGroup_GetTransform(groupId); const q = t.q; r[4] = q.c; t.delete(); },
      () => { b2.b2ParticleGroup_GetTransformInto(groupId, out); r[4] = f64[o + 2]; }],
    ['(none) / b2ParticleGroup_ComputeRotationInto',
      null,
      () => { r[4] = b2.b2ParticleGroup_ComputeRotationInto(groupId, out) ? f64[o] : 0; }],
    ['b2ParticleGroup_ApplyLinearImpulse / ...XY',
      () => b2.b2ParticleGroup_ApplyLinearImpulse(groupId, zero),
      () => b2.b2ParticleGroup_ApplyLinearImpulseXY(groupId, 0, 0)],
    ['(none) / b2Heap_GetPageCount + b2Scratch_GetPointer',
      null,
      () => { r[4] = b2.b2Heap_GetPageCount() + b2.b2Scratch_GetPointer(); }],
    ['b2Vec2 property setters (patched embind accessors)',
      null,
      () => { vec.x = r[0]; vec.y = r[1]; }],
    ['(...From variants, arguments from memory) b2Body_ApplyForceToCenterFrom',
      null,
      () => b2.b2Body_ApplyForceToCenterFrom(bodyId, args, true)],
    ['  b2Body_ApplyForceFrom + SetLinearVelocityFrom + SetAngularVelocityFrom',
      null,
      () => { b2.b2Body_ApplyForceFrom(bodyId, args, true); b2.b2Body_SetLinearVelocityFrom(bodyId, args); b2.b2Body_SetAngularVelocityFrom(bodyId, args); }],
    ['  b2Body_GetWorldPointFrom (in place)',
      null,
      () => { b2.b2Body_GetWorldPointFrom(bodyId, args, out); r[4] = f64[o]; }],
    ['  b2World_CastRayClosestFrom',
      null,
      () => { r[4] = b2.b2World_CastRayClosestFrom(worldId, args + 16, filter, out) ? f64[o] : 0; }],
    ['  b2Shape_ApplyBuoyancyWithGravityFrom',
      null,
      () => b2.b2Shape_ApplyBuoyancyWithGravityFrom(shapeId, args + 128, true)],
    ['  b2CreatePogoJointFrom + Destroy',
      null,
      () => {
        b2.b2CreatePogoJointFrom(worldId, pogoDef, pogoValues, out);
        jointId.index1 = f64[o] | 0; jointId.world0 = f64[o + 1] | 0; jointId.generation = f64[o + 2] | 0;
        b2.b2DestroyJoint(jointId);
      }],
    ['  b2ParticleSystem_CreateParticleFrom',
      null,
      (i) => {
        b2.b2ParticleSystem_DestroyParticle(systemId, b2.b2ParticleSystem_CreateParticleFrom(systemId, particleArgs));
        if ((i & 1023) === 1023) b2.b2World_Step(worldId, 1 / 60, 1);
      }],
  ];

  // Code that runs once per frame often stays in V8's baseline tiers, where every fractional double
  // passed as an argument is a new heap number: the XY variants allocate there, the From variants do not.
  const coldCases = [
    ['b2Body_ApplyForceToCenterXY / ...From',
      () => b2.b2Body_ApplyForceToCenterXY(bodyId, r[0], r[1], true),
      () => b2.b2Body_ApplyForceToCenterFrom(bodyId, args, true)],
    ['b2Body_ApplyForceXY / ...From',
      () => b2.b2Body_ApplyForceXY(bodyId, r[0], r[1], r[2], r[3], true),
      () => b2.b2Body_ApplyForceFrom(bodyId, args, true)],
    ['b2World_CastRayClosestXY / ...From',
      () => b2.b2World_CastRayClosestXY(worldId, r[2], r[3], r[0], r[1], filter, out),
      () => b2.b2World_CastRayClosestFrom(worldId, args + 16, filter, out)],
    ['b2Shape_ApplyBuoyancyWithGravityXY / ...From',
      () => b2.b2Shape_ApplyBuoyancyWithGravityXY(shapeId, 0, 1, r[2], r[3], r[4], 0, 0, r[0], r[0], r[1], r[0], true),
      () => b2.b2Shape_ApplyBuoyancyWithGravityFrom(shapeId, args + 128, true)],
  ];

  console.log(`\n${flavour}: bytes of JS garbage per call (hot code), allocating equivalent -> helper`);
  for (const [name, allocating, helper, warmup = 200000, n = 20000] of cases) {
    const a = allocating ? await bytesPerCall(allocating, warmup, n) : NaN;
    const h = await bytesPerCall(helper, warmup, n);
    views();
    const ok = h < LIMIT;
    if (!ok) failures++;
    console.log(`${ok ? ' ' : '✗'} ${(allocating ? a.toFixed(1) : '-').padStart(8)} -> ${h.toFixed(2).padStart(5)}  ${name}`);
  }
  console.log(`${flavour}: the same in baseline (unoptimized) code, 50 calls of warm-up: XY -> From`);
  for (const [name, xy, from] of coldCases) {
    const x = await bytesPerCall(xy, 50, 2000);
    const h = await bytesPerCall(from, 50, 2000);
    const ok = h < LIMIT;
    if (!ok) failures++;
    console.log(`${ok ? ' ' : '✗'} ${x.toFixed(1).padStart(8)} -> ${h.toFixed(2).padStart(5)}  ${name}`);
  }
  b2.b2DestroyWorld(worldId);
}

assert.equal(failures, 0, `${failures} helper(s) allocate`);
console.log('\n👍 every helper allocates less than 1 byte per call');
