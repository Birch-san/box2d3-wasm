// The zero-garbage particle helpers (csrc/hotpaths_particles.cpp) against their allocating equivalents:
// the values must be identical. Used by index.mjs (deluxe and compat) and double.mjs (both double
// precision flavours), next to testHotPaths (hotpaths.mjs). The allocation side is measured by
// alloc_particles.mjs.
import { strict as assert } from 'assert';

/**
 * @param {import('../build/dist/es/compat/Box2D.compat').MainModule} b2
 * @param {string} label
 * @param {number} far x offset of the scene (large in the double precision builds)
 */
export function testParticleHotPaths(b2, label, far = 0) {
  // long-lived views over the heap, recreated only when the heap grew
  let pages = -1;
  let f64, f32, i32;
  const views = () => {
    const p = b2.b2Heap_GetPageCount();
    if (p !== pages) {
      pages = p;
      b2.b2Heap_RefreshViews();
      const buffer = b2.HEAPU8.buffer;
      f64 = new Float64Array(buffer);
      f32 = new Float32Array(buffer);
      i32 = new Int32Array(buffer);
    }
  };
  views();
  const out = b2.b2Scratch_GetPointer();
  const o = out >> 3;
  const toDelete = [];
  const keep = (x) => { toDelete.push(x); return x; };
  const vec = (x, y) => keep(new b2.b2Vec2(x, y));
  const Pos = b2.b2Pos ?? b2.b2Vec2; // the single precision entry points alias b2Pos to b2Vec2
  const pos = (x, y) => keep(new Pos(x, y));
  // only for values returned by value: never delete handles of members (return_value_policy::reference)
  const read = (value) => { const v = { x: value.x, y: value.y }; value.delete(); return v; };
  const args = b2._malloc(8 * 32);
  const a = args >> 3;
  const put = (...values) => { views(); f64.set(values, a); };

  const worldDef = b2.b2DefaultWorldDef();
  const worldId = b2.b2CreateWorld(worldDef);
  worldDef.delete();

  // ---------------------------------------------------------------- particles
  const systemDef = b2.b2DefaultParticleSystemDef();
  systemDef.radius = 0.05;
  systemDef.gravityScale = 0;
  systemDef.origin = pos(far, 2);
  const systemId = b2.b2CreateParticleSystem(worldId, systemDef);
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
  for (let i = 0; i < 10; ++i) b2.b2World_Step(worldId, 1 / 60, 4);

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

  b2.b2DestroyWorld(worldId);
  b2._free(args);
  for (const value of toDelete.reverse()) value.delete();
  console.log(`👍 ${label}: zero-garbage particle helpers match their allocating equivalents`);
}
