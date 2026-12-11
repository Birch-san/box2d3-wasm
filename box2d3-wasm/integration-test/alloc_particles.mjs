// JS heap allocation per call of the zero-garbage particle helpers (csrc/hotpaths_particles.cpp), an
// extension of alloc.mjs (see its `extensions`): setup() adds a particle system to alloc.mjs's world and
// returns the cases, in the format of alloc.mjs's tables.

export function setup({ b2, worldId, far, Pos, out, o, r, heap, views }) {
  // a system with room for the creation cases, an elastic group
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
  // arguments of b2ParticleSystem_CreateParticleFrom
  const particleArgs = b2._malloc(8 * 8);
  views();
  heap.f64.set([0.25, -0.5, 0, 0, 0, 0xff8040ff, 0], particleArgs >> 3);
  const requestColors = b2.b2ParticleBufferFlag.requestColors;
  const zero = new b2.b2Vec2(0, 0);

  // [name, allocating equivalent or null, helper, warmup calls, measured calls]
  const cases = [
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
      () => { b2.b2ParticleGroup_GetStateInto(groupId, out); const f64 = heap.f64; r[4] = f64[o] + f64[o + 2] + f64[o + 4]; }],
    ['b2ParticleGroup_GetTransform / GetTransformInto',
      () => { const t = b2.b2ParticleGroup_GetTransform(groupId); const q = t.q; r[4] = q.c; t.delete(); },
      () => { b2.b2ParticleGroup_GetTransformInto(groupId, out); r[4] = heap.f64[o + 2]; }],
    ['(none) / b2ParticleGroup_ComputeRotationInto',
      null,
      () => { r[4] = b2.b2ParticleGroup_ComputeRotationInto(groupId, out) ? heap.f64[o] : 0; }],
    ['b2ParticleGroup_ApplyLinearImpulse / ...XY',
      () => b2.b2ParticleGroup_ApplyLinearImpulse(groupId, zero),
      () => b2.b2ParticleGroup_ApplyLinearImpulseXY(groupId, 0, 0)],
    ['(...From) b2ParticleSystem_CreateParticleFrom',
      null,
      (i) => {
        b2.b2ParticleSystem_DestroyParticle(systemId, b2.b2ParticleSystem_CreateParticleFrom(systemId, particleArgs));
        if ((i & 1023) === 1023) b2.b2World_Step(worldId, 1 / 60, 1);
      }],
  ];
  return { cases, coldCases: [] };
}
