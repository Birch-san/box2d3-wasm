// The zero-garbage helpers (csrc/hotpaths.cpp) against their allocating equivalents: the values must be
// identical. Used by index.mjs (deluxe and compat) and double.mjs (both double precision flavours).
// The allocation side is measured by alloc.mjs.
import { strict as assert } from 'assert';

/**
 * @param {import('../build/dist/es/compat/Box2D.compat').MainModule} b2
 * @param {string} label
 * @param {number} far x offset of the scene (large in the double precision builds)
 */
export function testHotPaths(b2, label, far = 0) {
  // long-lived views over the heap, recreated only when the heap grew
  let pages = -1;
  let f64, f32, i32, u16, u32;
  const views = () => {
    const p = b2.b2Heap_GetPageCount();
    if (p !== pages) {
      pages = p;
      b2.b2Heap_RefreshViews();
      const buffer = b2.HEAPU8.buffer;
      assert.equal(buffer.byteLength, p * 65536);
      f64 = new Float64Array(buffer);
      f32 = new Float32Array(buffer);
      i32 = new Int32Array(buffer);
      u16 = new Uint16Array(buffer);
      u32 = new Uint32Array(buffer);
    }
  };
  views();
  const out = b2.b2Scratch_GetPointer();
  assert(out > 0 && out % 8 === 0);
  assert(b2.b2Scratch_GetByteLength() >= 1024);
  const o = out >> 3;
  const toDelete = [];
  const keep = (x) => { toDelete.push(x); return x; };
  const vec = (x, y) => keep(new b2.b2Vec2(x, y));
  const Pos = b2.b2Pos ?? b2.b2Vec2; // the single precision entry points alias b2Pos to b2Vec2
  const pos = (x, y) => keep(new Pos(x, y));
  // only for values returned by value: never delete handles of members (return_value_policy::reference)
  const read = (value) => { const v = { x: value.x, y: value.y }; value.delete(); return v; };

  // Two identical worlds: setters with object arguments act on A, the XY variants on B.
  const makeWorld = () => {
    const def = b2.b2DefaultWorldDef();
    const worldId = b2.b2CreateWorld(def);
    def.delete();
    const bodyDef = b2.b2DefaultBodyDef();
    bodyDef.position.Set(far, -1);
    const groundId = b2.b2CreateBody(worldId, bodyDef);
    const shapeDef = b2.b2DefaultShapeDef();
    const ground = b2.b2MakeBox(20, 1);
    b2.b2CreatePolygonShape(groundId, shapeDef, ground);
    bodyDef.type = b2.b2BodyType.b2_dynamicBody;
    const bodies = [];
    const shapes = [];
    const box = b2.b2MakeBox(0.4, 0.3);
    for (let i = 0; i < 5; ++i) {
      bodyDef.position.Set(far + 1.5 * i + 0.125, 1 + i);
      bodyDef.rotation.SetAngle(0.3 * i);
      const bodyId = b2.b2CreateBody(worldId, bodyDef);
      b2.b2Body_SetUserData(bodyId, 100 + i);
      shapes.push(b2.b2CreatePolygonShape(bodyId, shapeDef, box));
      bodies.push(bodyId);
    }
    bodyDef.type = b2.b2BodyType.b2_kinematicBody;
    bodyDef.position.Set(far - 5, 4);
    bodyDef.rotation.SetAngle(0);
    const kinematicId = b2.b2CreateBody(worldId, bodyDef);
    b2.b2CreatePolygonShape(kinematicId, shapeDef, box);
    for (const value of [bodyDef, shapeDef, ground, box]) value.delete();
    return { worldId, groundId, bodies, shapes, kinematicId };
  };
  const A = makeWorld();
  const B = makeWorld();
  const step = (n = 1) => {
    for (let i = 0; i < n; ++i) {
      b2.b2World_Step(A.worldId, 1 / 60, 4);
      b2.b2World_Step(B.worldId, 1 / 60, 4);
    }
  };
  step(20);

  // ---------------------------------------------------------------- profiling
  assert(b2.b2World_IsProfilingEnabled(A.worldId));
  b2.b2World_EnableProfiling(B.worldId, false);
  assert(!b2.b2World_IsProfilingEnabled(B.worldId));
  step();
  const profileA = b2.b2World_GetProfile(A.worldId);
  const profileB = b2.b2World_GetProfile(B.worldId);
  assert(profileA.step > 0);
  assert.equal(profileB.step, 0);
  assert.equal(profileB.solve, 0);
  profileA.delete();
  profileB.delete();
  assert.equal(b2.b2World_GetStateHash(A.worldId), b2.b2World_GetStateHash(B.worldId), 'profiling changes nothing');

  // ---------------------------------------------------------------- world
  b2.b2World_SetGravity(A.worldId, vec(0.5, -9));
  b2.b2World_SetGravityXY(B.worldId, 0.5, -9);
  b2.b2World_GetGravityInto(B.worldId, out);
  views();
  const gravity = read(b2.b2World_GetGravity(A.worldId));
  assert.deepEqual([f64[o], f64[o + 1]], [gravity.x, gravity.y]);

  const filter = keep(b2.b2DefaultQueryFilter());
  for (const [ox, oy, tx, ty] of [[far + 0.2, 8, 0, -20], [far + 3.1, 8, 0.5, -20], [far - 30, 8, 0, 1]]) {
    const ray = b2.b2World_CastRayClosest(A.worldId, pos(ox, oy), vec(tx, ty), filter);
    f64.fill(-7, o, o + 10);
    const hit = b2.b2World_CastRayClosestXY(A.worldId, ox, oy, tx, ty, filter, out);
    assert.equal(hit, ray.hit);
    if (hit) {
      const p = ray.point, n = ray.normal;
      assert.deepEqual([...f64.subarray(o, o + 10)], [p.x, p.y, n.x, n.y, ray.fraction, ray.shapeId.index1,
        ray.shapeId.world0, ray.shapeId.generation, ray.nodeVisits, ray.leafVisits]);
    } else {
      assert.equal(f64[o], -7, 'a miss writes nothing');
    }
    ray.delete();
  }

  // ---------------------------------------------------------------- body getters
  const bodyChecks = (bodyId) => {
    const xf = b2.b2Body_GetTransform(bodyId);
    const p = xf.p, q = xf.q;
    const expected = [p.x, p.y, q.c, q.s];
    xf.delete();
    b2.b2Body_GetTransformInto(bodyId, out);
    assert.deepEqual([...f64.subarray(o, o + 4)], expected);
    const position = read(b2.b2Body_GetPosition(bodyId));
    b2.b2Body_GetPositionInto(bodyId, out);
    assert.deepEqual([f64[o], f64[o + 1]], [position.x, position.y]);
    const rotation = b2.b2Body_GetRotation(bodyId);
    b2.b2Body_GetRotationInto(bodyId, out);
    assert.deepEqual([f64[o], f64[o + 1]], [rotation.c, rotation.s]);
    rotation.delete();
    const v = read(b2.b2Body_GetLinearVelocity(bodyId));
    b2.b2Body_GetLinearVelocityInto(bodyId, out);
    assert.deepEqual([f64[o], f64[o + 1]], [v.x, v.y]);
    b2.b2Body_GetStateInto(bodyId, out);
    assert.deepEqual([...f64.subarray(o, o + 8)], [...expected, v.x, v.y, b2.b2Body_GetAngularVelocity(bodyId),
      b2.b2Body_IsAwake(bodyId) ? 1 : 0]);
    const wc = read(b2.b2Body_GetWorldCenter(bodyId));
    b2.b2Body_GetWorldCenterInto(bodyId, out);
    assert.deepEqual([f64[o], f64[o + 1]], [wc.x, wc.y]);
    const lc = read(b2.b2Body_GetLocalCenter(bodyId));
    b2.b2Body_GetLocalCenterInto(bodyId, out);
    assert.deepEqual([f64[o], f64[o + 1]], [lc.x, lc.y]);
    const pairs = [
      [b2.b2Body_GetWorldPoint(bodyId, vec(0.25, -0.5)), () => b2.b2Body_GetWorldPointInto(bodyId, 0.25, -0.5, out)],
      [b2.b2Body_GetLocalPoint(bodyId, pos(far + 1.25, 3)), () => b2.b2Body_GetLocalPointInto(bodyId, far + 1.25, 3, out)],
      [b2.b2Body_GetWorldVector(bodyId, vec(0.25, -0.5)), () => b2.b2Body_GetWorldVectorInto(bodyId, 0.25, -0.5, out)],
      [b2.b2Body_GetLocalVector(bodyId, vec(0.25, -0.5)), () => b2.b2Body_GetLocalVectorInto(bodyId, 0.25, -0.5, out)],
      [b2.b2Body_GetWorldPointVelocity(bodyId, pos(far + 1.25, 3)), () => b2.b2Body_GetWorldPointVelocityInto(bodyId, far + 1.25, 3, out)],
      [b2.b2Body_GetLocalPointVelocity(bodyId, vec(0.25, -0.5)), () => b2.b2Body_GetLocalPointVelocityInto(bodyId, 0.25, -0.5, out)],
    ];
    for (const [value, into] of pairs) {
      const expectedValue = read(value);
      into();
      assert.deepEqual([f64[o], f64[o + 1]], [expectedValue.x, expectedValue.y]);
    }
  };
  for (const bodyId of A.bodies) bodyChecks(bodyId);

  // ---------------------------------------------------------------- body and shape setters
  const sameWorlds = (what) => {
    for (let i = 0; i < A.bodies.length; ++i) {
      b2.b2Body_GetStateInto(A.bodies[i], out);
      const a = [...f64.subarray(o, o + 8)];
      b2.b2Body_GetStateInto(B.bodies[i], out);
      assert.deepEqual([...f64.subarray(o, o + 8)], a, `${what}: body ${i} differs`);
    }
    assert.equal(b2.b2World_GetStateHash(A.worldId), b2.b2World_GetStateHash(B.worldId), `${what}: state hash differs`);
  };
  const [a0, a1, a2, a3, a4] = A.bodies;
  const [b0, b1, b2b, b3, b4] = B.bodies;
  b2.b2Body_SetLinearVelocity(a0, vec(1.5, 2.25));
  b2.b2Body_SetLinearVelocityXY(b0, 1.5, 2.25);
  b2.b2Body_ApplyForceToCenter(a1, vec(30, 45), true);
  b2.b2Body_ApplyForceToCenterXY(b1, 30, 45, true);
  b2.b2Body_ApplyForce(a2, vec(-20, 35), pos(far + 3.2, 3.5), true);
  b2.b2Body_ApplyForceXY(b2b, -20, 35, far + 3.2, 3.5, true);
  b2.b2Body_ApplyLinearImpulse(a3, vec(0.5, 1.5), pos(far + 4.7, 4.1), true);
  b2.b2Body_ApplyLinearImpulseXY(b3, 0.5, 1.5, far + 4.7, 4.1, true);
  b2.b2Body_ApplyLinearImpulseToCenter(a4, vec(-1, 2), true);
  b2.b2Body_ApplyLinearImpulseToCenterXY(b4, -1, 2, true);
  const target = keep(b2.b2Body_GetTransform(A.kinematicId));
  target.p.Set(far - 4.5, 4.25);
  target.q.SetAngle(0.2);
  b2.b2Body_SetTargetTransform(A.kinematicId, target, 1 / 60, true);
  b2.b2Body_SetTargetTransformXY(B.kinematicId, far - 4.5, 4.25, target.q.c, target.q.s, 1 / 60, true);
  const normal = vec(0, 1), surface = pos(far, 2.5), current = vec(0.25, 0);
  b2.b2Shape_ApplyBuoyancy(A.shapes[0], normal, surface, 1.5, current, 0.5, 0.25, true);
  b2.b2Shape_ApplyBuoyancyXY(B.shapes[0], 0, 1, far, 2.5, 1.5, 0.25, 0, 0.5, 0.25, true);
  b2.b2Shape_ApplyBuoyancyWithGravity(A.shapes[1], normal, surface, 1.5, current, 0.5, 0.25, vec(0.5, -12), true);
  b2.b2Shape_ApplyBuoyancyWithGravityXY(B.shapes[1], 0, 1, far, 2.5, 1.5, 0.25, 0, 0.5, 0.25, 0.5, -12, true);
  b2.b2Shape_ApplyWind(A.shapes[2], vec(8, 1), 1, 0.5, true);
  b2.b2Shape_ApplyWindXY(B.shapes[2], 8, 1, 1, 0.5, true);
  step(3);
  sameWorlds('setters');
  const rot = keep(b2.b2MakeRot(0.7));
  b2.b2Body_SetTransform(a2, pos(far + 2.5, 6.5), rot);
  b2.b2Body_SetTransformXY(b2b, far + 2.5, 6.5, rot.c, rot.s);
  step(2);
  sameWorlds('SetTransform');

  // ...From: the floating point arguments of the XY variants, read as float64 from memory
  const args = b2._malloc(8 * 32);
  const a = args >> 3;
  const put = (...values) => { views(); f64.set(values, a); };
  b2.b2World_SetGravity(A.worldId, vec(-0.25, -8));
  put(-0.25, -8);
  b2.b2World_SetGravityFrom(B.worldId, args);
  b2.b2Body_SetLinearVelocity(a0, vec(-0.5, 1.75));
  put(-0.5, 1.75);
  b2.b2Body_SetLinearVelocityFrom(b0, args);
  b2.b2Body_SetAngularVelocity(a1, 0.75);
  put(0.75);
  b2.b2Body_SetAngularVelocityFrom(b1, args);
  b2.b2Body_ApplyForceToCenter(a2, vec(12, 5), true);
  put(12, 5);
  b2.b2Body_ApplyForceToCenterFrom(b2b, args, true);
  b2.b2Body_ApplyForce(a3, vec(-3, 8), pos(far + 4.5, 4), true);
  put(-3, 8, far + 4.5, 4);
  b2.b2Body_ApplyForceFrom(b3, args, true);
  b2.b2Body_ApplyLinearImpulse(a4, vec(0.25, 0.5), pos(far + 6.1, 5.2), true);
  put(0.25, 0.5, far + 6.1, 5.2);
  b2.b2Body_ApplyLinearImpulseFrom(b4, args, true);
  b2.b2Body_ApplyLinearImpulseToCenter(a0, vec(0.1, 0.2), true);
  put(0.1, 0.2);
  b2.b2Body_ApplyLinearImpulseToCenterFrom(b0, args, true);
  b2.b2Body_ApplyTorque(a1, 2.5, true);
  put(2.5);
  b2.b2Body_ApplyTorqueFrom(b1, args, true);
  b2.b2Body_ApplyAngularImpulse(a2, 0.3, true);
  put(0.3);
  b2.b2Body_ApplyAngularImpulseFrom(b2b, args, true);
  const rot2 = keep(b2.b2MakeRot(-0.4));
  b2.b2Body_SetTransform(a3, pos(far + 3, 7), rot2);
  put(far + 3, 7, rot2.c, rot2.s);
  b2.b2Body_SetTransformFrom(b3, args);
  target.p.Set(far - 4, 4.5);
  target.q.SetAngle(-0.1);
  b2.b2Body_SetTargetTransform(A.kinematicId, target, 1 / 30, true);
  put(far - 4, 4.5, target.q.c, target.q.s, 1 / 30);
  b2.b2Body_SetTargetTransformFrom(B.kinematicId, args, true);
  b2.b2Shape_ApplyWind(A.shapes[4], vec(3, 0), 1, 0.25, true);
  put(3, 0, 1, 0.25);
  b2.b2Shape_ApplyWindFrom(B.shapes[4], args, true);
  b2.b2Shape_ApplyBuoyancy(A.shapes[0], normal, surface, 1.5, current, 0.5, 0.25, true);
  put(0, 1, far, 2.5, 1.5, 0.25, 0, 0.5, 0.25);
  b2.b2Shape_ApplyBuoyancyFrom(B.shapes[0], args, true);
  b2.b2Shape_ApplyBuoyancyWithGravity(A.shapes[1], normal, surface, 1.5, current, 0.5, 0.25, vec(0.5, -12), true);
  put(0, 1, far, 2.5, 1.5, 0.25, 0, 0.5, 0.25, 0.5, -12);
  b2.b2Shape_ApplyBuoyancyWithGravityFrom(B.shapes[1], args, true);
  step(3);
  sameWorlds('From variants');
  for (const bodyId of B.bodies) {
    const into = (fn, x, y) => { fn(bodyId, x, y, out); return [f64[o], f64[o + 1]]; };
    const from = (fn, x, y) => { put(x, y); fn(bodyId, args, args); return [f64[a], f64[a + 1]]; };
    assert.deepEqual(from(b2.b2Body_GetWorldPointFrom, 0.25, -0.5), into(b2.b2Body_GetWorldPointInto, 0.25, -0.5));
    assert.deepEqual(from(b2.b2Body_GetLocalPointFrom, far + 1.25, 3), into(b2.b2Body_GetLocalPointInto, far + 1.25, 3));
    assert.deepEqual(from(b2.b2Body_GetWorldVectorFrom, 0.25, -0.5), into(b2.b2Body_GetWorldVectorInto, 0.25, -0.5));
    assert.deepEqual(from(b2.b2Body_GetLocalVectorFrom, 0.25, -0.5), into(b2.b2Body_GetLocalVectorInto, 0.25, -0.5));
    assert.deepEqual(from(b2.b2Body_GetWorldPointVelocityFrom, far + 1.25, 3), into(b2.b2Body_GetWorldPointVelocityInto, far + 1.25, 3));
    assert.deepEqual(from(b2.b2Body_GetLocalPointVelocityFrom, 0.25, -0.5), into(b2.b2Body_GetLocalPointVelocityInto, 0.25, -0.5));
  }
  for (const [ox, oy, tx, ty] of [[far + 0.2, 8, 0, -20], [far - 30, 8, 0, 1]]) {
    f64.fill(-7, o, o + 10);
    const hit = b2.b2World_CastRayClosestXY(B.worldId, ox, oy, tx, ty, filter, out);
    const expected = [...f64.subarray(o, o + 10)];
    put(ox, oy, tx, ty);
    f64.fill(-7, a + 4, a + 10);
    assert.equal(b2.b2World_CastRayClosestFrom(B.worldId, args, filter, args), hit);
    if (hit) assert.deepEqual([...f64.subarray(a, a + 10)], expected);
  }

  // explicit gravity buoyancy lifts in a world without gravity
  {
    const def = b2.b2DefaultWorldDef();
    def.gravity.Set(0, 0);
    const worldId = b2.b2CreateWorld(def);
    def.delete();
    const bodyDef = b2.b2DefaultBodyDef();
    bodyDef.type = b2.b2BodyType.b2_dynamicBody;
    bodyDef.position.Set(far, -0.2);
    const bodyId = b2.b2CreateBody(worldId, bodyDef);
    const shapeDef = b2.b2DefaultShapeDef();
    const box = b2.b2MakeBox(0.5, 0.5);
    const shapeId = b2.b2CreatePolygonShape(bodyId, shapeDef, box);
    b2.b2World_Step(worldId, 1 / 60, 4);
    b2.b2Shape_ApplyBuoyancyXY(shapeId, 0, 1, far, 0, 2, 0, 0, 0, 0, true);
    b2.b2World_Step(worldId, 1 / 60, 4);
    b2.b2Body_GetLinearVelocityInto(bodyId, out);
    assert.equal(f64[o + 1], 0, 'no lift without world gravity');
    b2.b2Shape_ApplyBuoyancyWithGravityXY(shapeId, 0, 1, far, 0, 2, 0, 0, 0, 0, 0, -10, true);
    b2.b2World_Step(worldId, 1 / 60, 4);
    b2.b2Body_GetLinearVelocityInto(bodyId, out);
    assert(f64[o + 1] > 0.05, `lift with explicit gravity ${f64[o + 1]}`);
    b2.b2DestroyWorld(worldId);
    for (const value of [bodyDef, shapeDef, box]) value.delete();
  }

  // ---------------------------------------------------------------- bulk body state
  const set = keep(new b2.BodyStateBuffer(2));
  assert.equal(set.GetStride(), b2.B2_BODY_STATE_STRIDE);
  const stride = set.GetStride();
  for (const bodyId of A.bodies) set.Add(bodyId);
  set.Add(A.kinematicId);
  assert.equal(set.GetCount(), A.bodies.length + 1);
  assert.equal(set.GetSlot(A.bodies[3]), 3);
  assert.equal(set.GetSlot(B.bodies[3]), -1);
  set.SetOrigin(far, 0);
  const checkSet = () => {
    views();
    const base = set.GetDataPointer() >> 2;
    const ids = [...A.bodies, A.kinematicId];
    for (let slot = 0; slot < ids.length; ++slot) {
      b2.b2Body_GetStateInto(ids[slot], out);
      const s = f64.subarray(o, o + 8);
      const expected = [Math.fround(s[0] - far), Math.fround(s[1]), ...[...s.subarray(2)].map(Math.fround)];
      assert.deepEqual([...f32.subarray(base + slot * stride, base + slot * stride + 8)], expected, `slot ${slot}`);
    }
  };
  assert.equal(set.Update(), [...A.bodies, A.kinematicId].filter((id) => b2.b2Body_IsAwake(id)).length);
  checkSet();
  step();
  const events = b2.b2World_GetBodyEvents(A.worldId);
  const moved = events.moveCount;
  assert(moved > 0);
  assert.equal(set.UpdateMoved(A.worldId), moved);
  checkSet();

  // move events into memory, a raw b2BodyId per record
  const recordBytes = b2.B2_BODY_MOVE_EVENT_BYTES;
  const eventsPtr = b2._malloc(recordBytes * 16);
  views();
  assert.equal(b2.b2World_GetBodyMoveEventsInto(A.worldId, eventsPtr, 16, far, 0), moved);
  for (let i = 0; i < moved; ++i) {
    const event = events.GetMoveEvent(i);
    const xf = event.transform, p = xf.p, q = xf.q, id = event.bodyId;
    const r = (eventsPtr + i * recordBytes) >> 2;
    assert.deepEqual([...f32.subarray(r, r + 4)], [Math.fround(p.x - far), Math.fround(p.y), Math.fround(q.c), Math.fround(q.s)]);
    assert.deepEqual([i32[r + 4], u16[(r + 5) * 2], u16[(r + 5) * 2 + 1]], [id.index1, id.world0, id.generation]);
    assert.equal(u32[r + 6], event.userData);
    assert.equal(i32[r + 7], event.fellAsleep ? 1 : 0);
    event.delete();
  }
  assert.equal(b2.b2World_GetBodyMoveEventsInto(A.worldId, eventsPtr, 1, far, 0), moved, 'returns the total count');
  b2._free(eventsPtr);
  events.delete();
  set.Remove(1);
  assert.equal(set.GetSlot(A.bodies[1]), -1);
  views();
  assert.equal(f32[(set.GetDataPointer() >> 2) + stride + 7], -1, 'an empty slot');
  set.Set(1, A.bodies[1]);
  assert.equal(set.GetSlot(A.bodies[1]), 1);
  set.Clear();
  assert.equal(set.GetCount(), 0);

  // ---------------------------------------------------------------- joints
  const pogoDef = keep(b2.b2DefaultPogoJointDef());
  const pogoBase = pogoDef.base;
  pogoBase.bodyIdA = A.groundId;
  pogoBase.bodyIdB = A.bodies[0];
  pogoDef.restLength = 0.75;
  pogoDef.maxCompressionForce = 500;
  const pogoId = b2.b2CreatePogoJoint(A.worldId, pogoDef);
  pogoBase.bodyIdA = B.groundId;
  pogoBase.bodyIdB = B.bodies[0];
  b2.b2CreatePogoJointInto(B.worldId, pogoDef, out);
  const pogoIdB = { index1: f64[o], world0: f64[o + 1], generation: f64[o + 2] };
  assert(b2.b2Joint_IsValid(pogoIdB));
  assert.equal(pogoIdB.index1, pogoId.index1);
  assert.equal(pogoIdB.generation, pogoId.generation);
  step(2);
  sameWorlds('pogo joint');
  b2.b2PogoJoint_GetStateInto(pogoIdB, out);
  assert.deepEqual([f64[o], f64[o + 1], f64[o + 2]], [b2.b2PogoJoint_GetCurrentLength(pogoId),
    b2.b2PogoJoint_GetCurrentSpeed(pogoId), b2.b2PogoJoint_GetImpulse(pogoId)]);
  const force = read(b2.b2Joint_GetConstraintForce(pogoId));
  b2.b2Joint_GetConstraintForceInto(pogoIdB, out);
  assert.deepEqual([f64[o], f64[o + 1], f64[o + 2]], [force.x, force.y, b2.b2Joint_GetConstraintTorque(pogoId)]);
  const frame = keep(new b2.b2Transform());
  frame.p.Set(0.25, -0.5);
  frame.q.SetAngle(0.4);
  b2.b2Joint_SetLocalFrameA(pogoId, frame);
  b2.b2Joint_SetLocalFrameAXY(pogoIdB, 0.25, -0.5, frame.q.c, frame.q.s);
  b2.b2Joint_SetLocalFrameB(pogoId, frame);
  b2.b2Joint_SetLocalFrameBXY(pogoIdB, 0.25, -0.5, frame.q.c, frame.q.s);
  step(2);
  sameWorlds('local frames');
  put(-0.25, 0.5, frame.q.c, frame.q.s);
  b2.b2Joint_SetLocalFrameAFrom(pogoIdB, args);
  b2.b2Joint_SetLocalFrameBFrom(pogoIdB, args);
  b2.b2Joint_SetLocalFrameA(pogoId, frame);
  b2.b2Joint_SetLocalFrameB(pogoId, frame);
  b2.b2Joint_SetLocalFrameAXY(pogoId, -0.25, 0.5, frame.q.c, frame.q.s);
  b2.b2Joint_SetLocalFrameBXY(pogoId, -0.25, 0.5, frame.q.c, frame.q.s);
  step(2);
  sameWorlds('local frames from memory');
  b2.b2DestroyJoint(pogoId);
  b2.b2DestroyJoint(pogoIdB);

  // b2CreatePogoJointFrom: the varying members from memory, the rest from the (unchanged) definition
  {
    const def = keep(b2.b2DefaultPogoJointDef());
    const base = def.base;
    base.bodyIdA = A.groundId;
    base.bodyIdB = A.bodies[1];
    const fa = base.localFrameA, fb = base.localFrameB;
    fa.p.Set(0.5, -0.25);
    fa.q.SetAngle(0.1);
    fb.p.Set(0, -0.3);
    fb.q.SetAngle(-0.2);
    def.normal.Set(0.6, 0.8);
    Object.assign(def, { hertz: 6, dampingRatio: 0.7, restLength: 0.8, maxTensionForce: 40, maxCompressionForce: 300, impulse: 0.5, velocity: -0.25 });
    const idA = b2.b2CreatePogoJoint(A.worldId, def);
    const values = [fa.p.x, fa.p.y, fa.q.c, fa.q.s, fb.p.x, fb.p.y, fb.q.c, fb.q.s, def.normal.x, def.normal.y,
      def.hertz, def.dampingRatio, def.restLength, def.maxTensionForce, def.maxCompressionForce, def.impulse, def.velocity];
    assert.equal(values.length, b2.B2_POGO_JOINT_FROM_VALUES);
    const plain = keep(b2.b2DefaultPogoJointDef());
    plain.base.bodyIdA = B.groundId;
    plain.base.bodyIdB = B.bodies[1];
    put(...values);
    b2.b2CreatePogoJointFrom(B.worldId, plain, args, out);
    const idB = { index1: f64[o] | 0, world0: f64[o + 1] | 0, generation: f64[o + 2] | 0 };
    assert(b2.b2Joint_IsValid(idB));
    assert.equal(plain.restLength, b2.b2DefaultPogoJointDef().restLength, 'the definition is not modified');
    step(3);
    sameWorlds('b2CreatePogoJointFrom');
    b2.b2DestroyJoint(idA);
    b2.b2DestroyJoint(idB);
  }

  const moverDef = keep(b2.b2DefaultMoverJointDef());
  const moverBase = moverDef.base;
  moverBase.bodyIdA = A.groundId;
  moverBase.bodyIdB = A.bodies[1];
  b2.b2CreateMoverJointInto(A.worldId, moverDef, out);
  const moverA = { index1: f64[o], world0: f64[o + 1], generation: f64[o + 2] };
  b2.b2MoverJoint_SetLinearVelocity(moverA, vec(1.25, -0.5));
  const moverVelocity = read(b2.b2MoverJoint_GetLinearVelocity(moverA));
  b2.b2MoverJoint_SetLinearVelocityXY(moverA, 0, 0);
  b2.b2MoverJoint_SetLinearVelocityXY(moverA, 1.25, -0.5);
  assert.deepEqual(read(b2.b2MoverJoint_GetLinearVelocity(moverA)), moverVelocity);
  b2.b2MoverJoint_SetMaxVelocityForceXY(moverA, 30, 40);
  assert.deepEqual(read(b2.b2MoverJoint_GetMaxVelocityForce(moverA)), { x: 30, y: 40 });
  put(-2.5, 0.5);
  b2.b2MoverJoint_SetLinearVelocityFrom(moverA, args);
  assert.deepEqual(read(b2.b2MoverJoint_GetLinearVelocity(moverA)), { x: -2.5, y: 0.5 });
  b2.b2MoverJoint_SetMaxVelocityForceFrom(moverA, args);
  assert.deepEqual(read(b2.b2MoverJoint_GetMaxVelocityForce(moverA)), { x: -2.5, y: 0.5 });
  b2.b2DestroyJoint(moverA);
  const motorDef = keep(b2.b2DefaultMotorJointDef());
  const motorBase = motorDef.base;
  motorBase.bodyIdA = A.groundId;
  motorBase.bodyIdB = A.bodies[2];
  b2.b2CreateMotorJointInto(A.worldId, motorDef, out);
  const motorA = { index1: f64[o], world0: f64[o + 1], generation: f64[o + 2] };
  b2.b2MotorJoint_SetLinearVelocityXY(motorA, -0.75, 0.5);
  assert.deepEqual(read(b2.b2MotorJoint_GetLinearVelocity(motorA)), { x: -0.75, y: 0.5 });
  put(1.5, -0.25);
  b2.b2MotorJoint_SetLinearVelocityFrom(motorA, args);
  assert.deepEqual(read(b2.b2MotorJoint_GetLinearVelocity(motorA)), { x: 1.5, y: -0.25 });
  b2.b2DestroyJoint(motorA);

  // ---------------------------------------------------------------- particles
  const systemDef = b2.b2DefaultParticleSystemDef();
  systemDef.radius = 0.05;
  systemDef.gravityScale = 0;
  systemDef.origin = pos(far, 2);
  const systemId = b2.b2CreateParticleSystem(A.worldId, systemDef);
  systemDef.delete();
  const groupDef = b2.b2DefaultParticleGroupDef();
  const square = keep(b2.b2MakeBox(0.3, 0.3));
  const proxy = keep(b2.b2MakePolygonProxy(square));
  groupDef.shape = proxy;
  groupDef.flags = b2.b2ParticleFlag.b2_elasticParticle;
  groupDef.position.Set(-3, 5);
  groupDef.rotation.SetAngle(0.25);
  const creationRotation = { c: groupDef.rotation.c, s: groupDef.rotation.s };
  groupDef.angularVelocity = 1;
  const elasticId = b2.b2CreateParticleGroup(systemId, groupDef);
  groupDef.flags = b2.b2ParticleFlag.b2_waterParticle;
  groupDef.position.Set(3, 5);
  const waterId = b2.b2CreateParticleGroup(systemId, groupDef);
  groupDef.delete();

  assert(b2.b2ParticleGroup_ComputeRotationInto(elasticId, out));
  assert(Math.abs(f64[o] - creationRotation.c) < 1e-6 && Math.abs(f64[o + 1] - creationRotation.s) < 1e-6);
  f64[o] = -7;
  assert(!b2.b2ParticleGroup_ComputeRotationInto(waterId, out));
  assert.equal(f64[o], -7);

  const color = 30 | (60 << 8) | (90 << 16) | (200 << 24);
  const flags = b2.b2ParticleFlag.b2_waterParticle | b2.b2ParticleFlag.b2_viscousParticle;
  const indexXY = b2.b2ParticleSystem_CreateParticleXY(systemId, 0.5, 6, 1.25, -2.5, flags, color >>> 0, 3);
  const particleDef = b2.b2DefaultParticleDef();
  particleDef.flags = flags;
  particleDef.position.Set(0.5, 6.5);
  particleDef.velocity.Set(1.25, -2.5);
  particleDef.color.Set(30, 60, 90, 200);
  particleDef.lifetime = 3;
  const indexDef = b2.b2ParticleSystem_CreateParticle(systemId, particleDef);
  particleDef.delete();
  const colors = b2.b2ParticleSystem_GetColors(systemId);
  assert.deepEqual([...colors.subarray(4 * indexXY, 4 * indexXY + 4)], [...colors.subarray(4 * indexDef, 4 * indexDef + 4)]);
  assert.deepEqual([...colors.subarray(4 * indexXY, 4 * indexXY + 4)], [30, 60, 90, 200]);
  assert.equal(b2.b2ParticleSystem_GetParticleFlags(systemId, indexXY), b2.b2ParticleSystem_GetParticleFlags(systemId, indexDef));
  assert.equal(b2.b2ParticleSystem_GetParticleLifetime(systemId, indexXY), b2.b2ParticleSystem_GetParticleLifetime(systemId, indexDef));
  const vXY = read(b2.b2ParticleSystem_GetParticleVelocity(systemId, indexXY));
  assert.deepEqual(vXY, read(b2.b2ParticleSystem_GetParticleVelocity(systemId, indexDef)));
  assert.deepEqual(read(b2.b2ParticleSystem_GetParticlePosition(systemId, indexXY)), { x: 0.5, y: 6 });
  put(0.5, 6.25, 1.25, -2.5, flags, color >>> 0, 3);
  const indexFrom = b2.b2ParticleSystem_CreateParticleFrom(systemId, args);
  const colorsNow = b2.b2ParticleSystem_GetColors(systemId);
  assert.deepEqual([...colorsNow.subarray(4 * indexFrom, 4 * indexFrom + 4)], [30, 60, 90, 200]);
  assert.equal(b2.b2ParticleSystem_GetParticleFlags(systemId, indexFrom), b2.b2ParticleSystem_GetParticleFlags(systemId, indexDef));
  assert.equal(b2.b2ParticleSystem_GetParticleLifetime(systemId, indexFrom), b2.b2ParticleSystem_GetParticleLifetime(systemId, indexDef));
  assert.deepEqual(read(b2.b2ParticleSystem_GetParticleVelocity(systemId, indexFrom)), vXY);
  assert.deepEqual(read(b2.b2ParticleSystem_GetParticlePosition(systemId, indexFrom)), { x: 0.5, y: 6.25 });

  b2.b2ParticleSystem_ApplyLinearImpulseXY(systemId, indexXY, 0.001, 0);
  b2.b2ParticleSystem_ApplyForceXY(systemId, indexXY, 0.01, 0);
  b2.b2ParticleGroup_ApplyLinearImpulseXY(waterId, 0.01, 0.02);
  b2.b2ParticleGroup_ApplyForceXY(waterId, 0.1, 0.2);
  put(0.001, 0);
  b2.b2ParticleSystem_ApplyLinearImpulseFrom(systemId, indexFrom, args);
  b2.b2ParticleSystem_ApplyForceFrom(systemId, indexFrom, args);
  b2.b2ParticleGroup_ApplyLinearImpulseFrom(waterId, args);
  b2.b2ParticleGroup_ApplyForceFrom(waterId, args);
  for (let i = 0; i < 10; ++i) b2.b2World_Step(A.worldId, 1 / 60, 4);

  // buffer offsets against the views
  const offsetsPtr = b2._malloc(4 * b2.b2ParticleBufferSlot.slotCount);
  views();
  const S = b2.b2ParticleBufferSlot;
  const F = b2.b2ParticleBufferFlag;
  const count = b2.b2ParticleSystem_GetBufferOffsets(systemId, offsetsPtr, 0);
  views();
  const r = offsetsPtr >> 2;
  assert.equal(count, b2.b2ParticleSystem_GetParticleCount(systemId));
  assert.equal(i32[r + S.particleCount], count);
  const viewChecks = [
    [S.positions, b2.b2ParticleSystem_GetPositions(systemId), 2 * count],
    [S.velocities, b2.b2ParticleSystem_GetVelocities(systemId), 2 * count],
    [S.flags, b2.b2ParticleSystem_GetFlags(systemId), count],
    [S.groupIndices, b2.b2ParticleSystem_GetGroupIndices(systemId), count],
    [S.weights, b2.b2ParticleSystem_GetWeights(systemId), count],
  ];
  for (const [slot, view, length] of viewChecks) {
    assert.equal(i32[r + slot], view.byteOffset, `slot ${slot}`);
    assert.equal(view.length, length);
  }
  assert.equal(i32[r + S.colors], 0, 'not requested');
  assert.equal(i32[r + S.userData], 0, 'not requested');
  assert.equal(i32[r + S.contactCount], b2.b2ParticleSystem_GetContactCount(systemId));
  assert.equal(i32[r + S.bodyContactCount], b2.b2ParticleSystem_GetBodyContactCount(systemId));
  assert.equal(i32[r + S.pairCount], b2.b2ParticleSystem_GetPairCount(systemId));
  assert.equal(i32[r + S.triadCount], b2.b2ParticleSystem_GetTriadCount(systemId));
  assert(i32[r + S.triadCount] > 0);
  assert.equal(i32[r + S.triads], b2.b2ParticleSystem_GetTriads(systemId).byteOffset);
  if (i32[r + S.contactCount] > 0) assert.equal(i32[r + S.contacts], b2.b2ParticleSystem_GetContacts(systemId).byteOffset);
  b2.b2ParticleSystem_GetBufferOffsets(systemId, offsetsPtr,
    F.mutablePositions | F.mutableVelocities | F.requestColors | F.requestUserData | F.requestExpirationTimes | F.requestIndicesByExpirationTime);
  views();
  assert.equal(i32[r + S.colors], b2.b2ParticleSystem_GetColors(systemId).byteOffset);
  assert.equal(i32[r + S.userData], b2.b2ParticleSystem_GetParticleUserData(systemId).byteOffset);
  assert.equal(i32[r + S.expirationTimes], b2.b2ParticleSystem_GetExpirationTimes(systemId).byteOffset);
  assert.equal(i32[r + S.indicesByExpirationTime], b2.b2ParticleSystem_GetIndicesByExpirationTime(systemId).byteOffset);
  assert.equal(i32[r + S.positions], b2.b2ParticleSystem_GetMutablePositions(systemId).byteOffset);
  // the positions through our own view equal the library's
  const positions = b2.b2ParticleSystem_GetPositions(systemId);
  const p0 = i32[r + S.positions] >> 2;
  assert.deepEqual([...f32.subarray(p0, p0 + 2 * count)], [...positions]);
  b2.b2ParticleSystem_MarkPositionsDirty(systemId);
  b2.b2ParticleSystem_MarkVelocitiesDirty(systemId);
  b2._free(offsetsPtr);

  // group state
  for (const groupId of [elasticId, waterId]) {
    const c = read(b2.b2ParticleGroup_GetCenter(groupId));
    const v = read(b2.b2ParticleGroup_GetLinearVelocity(groupId));
    b2.b2ParticleGroup_GetStateInto(groupId, out);
    assert.deepEqual([...f64.subarray(o, o + 7)], [c.x, c.y, v.x, v.y, b2.b2ParticleGroup_GetAngularVelocity(groupId),
      b2.b2ParticleGroup_GetMass(groupId), b2.b2ParticleGroup_GetInertia(groupId)]);
    const xf = b2.b2ParticleGroup_GetTransform(groupId);
    const xp = xf.p, xq = xf.q;
    b2.b2ParticleGroup_GetTransformInto(groupId, out);
    assert.deepEqual([...f64.subarray(o, o + 4)], [xp.x, xp.y, xq.c, xq.s]);
    xf.delete();
    const pv = read(b2.b2ParticleGroup_GetLinearVelocityFromPoint(groupId, vec(c.x + 0.1, c.y)));
    b2.b2ParticleGroup_GetLinearVelocityFromPointInto(groupId, c.x + 0.1, c.y, out);
    assert.deepEqual([f64[o], f64[o + 1]], [pv.x, pv.y]);
    put(c.x + 0.1, c.y);
    b2.b2ParticleGroup_GetLinearVelocityFromPointFrom(groupId, args, args);
    assert.deepEqual([f64[a], f64[a + 1]], [pv.x, pv.y]);
  }
  // the elastic group turned (angular velocity 1 for 10 steps)
  assert(b2.b2ParticleGroup_ComputeRotationInto(elasticId, out));
  const angle = Math.atan2(f64[o + 1], f64[o]);
  assert(angle > 0.3 && angle < 0.45, `elastic group angle ${angle}`);

  // ---------------------------------------------------------------- property setters (patched embind accessors)
  const v = vec(0, 0);
  v.x = 1.25;
  v.y = -2;
  assert.deepEqual(read(v.Clone()), { x: 1.25, y: -2 });
  pogoDef.impulse = 4.5;
  assert.equal(pogoDef.impulse, 4.5);
  pogoBase.bodyIdA = A.bodies[4];
  assert.equal(pogoBase.bodyIdA.index1, A.bodies[4].index1);

  b2.b2DestroyWorld(A.worldId);
  b2.b2DestroyWorld(B.worldId);
  b2._free(args);
  for (const value of toDelete.reverse()) value.delete();
  console.log(`👍 ${label}: zero-garbage helpers match their allocating equivalents`);
}
