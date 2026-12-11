import { strict as assert } from 'assert';
import Box2DFactory from '../build/dist/es/entry-double.mjs';
import { testHotPaths } from './hotpaths.mjs';
import { testParticleHotPaths } from './hotpaths_particles.mjs';

const b2 = await Box2DFactory({ pthreadCount: 0 });
assert(b2.b2IsDoublePrecision());

// Fractional world positions must survive the JS/wasm boundary far from the origin.
const origin = new b2.b2Pos(10.0e6, 0);
const worldDef = b2.b2DefaultWorldDef();
worldDef.gravity.Set(0, 0);
const worldId = b2.b2CreateWorld(worldDef);
const bodyDef = b2.b2DefaultBodyDef();
bodyDef.type = b2.b2BodyType.b2_dynamicBody;
bodyDef.position.Set(origin.x + 0.125, 5);
const bodyId = b2.b2CreateBody(worldId, bodyDef);
const shapeDef = b2.b2DefaultShapeDef();
const box = b2.b2MakeBox(0.5, 0.5);
b2.b2CreatePolygonShape(bodyId, shapeDef, box);
b2.b2World_Step(worldId, 1 / 60, 4);

const transform = b2.b2Body_GetTransform(bodyId);
assert.equal(transform.p.x, origin.x + 0.125);
const target = new b2.b2Pos(origin.x + 0.375, 5);
b2.b2Body_SetTransform(bodyId, target, b2.b2Rot_identity);
const position = b2.b2Body_GetPosition(bodyId);
assert.equal(position.x, target.x);

const rayOrigin = new b2.b2Pos(target.x, 10);
const translation = new b2.b2Vec2(0, -20);
const filter = b2.b2DefaultQueryFilter();
const ray = b2.b2World_CastRayClosest(worldId, rayOrigin, translation, filter);
assert(ray.hit);
assert.equal(ray.point.x, target.x);

// Our draw buffer narrows positions to floats only after subtracting its origin.
const commands = new b2.DebugDrawCommandBuffer(8);
commands.SetOrigin(origin.x, origin.y);
b2.b2World_Draw(worldId, commands.GetDebugDraw());
assert.equal(commands.GetCommandsSize(), 1);
const data = new Float32Array(b2.HEAPU8.buffer, commands.GetCommandsData() + 12, 1);
assert.equal(data[0], 0.375);

b2.b2DestroyWorld(worldId);
for (const value of [origin, worldDef, bodyDef, shapeDef, box, transform, target,
  position, rayOrigin, translation, filter, ray, commands]) value.delete();
console.log('👍 double precision: positions, transforms, queries and draw buffer');

// Particles far from the world origin: particle coordinates are floats relative to the system origin.
{
  const far = new b2.b2Pos(10.0e6, 5.0e6);
  const def = b2.b2DefaultWorldDef();
  const farWorldId = b2.b2CreateWorld(def);
  def.delete();

  // a static floor at the far origin
  const groundDef = b2.b2DefaultBodyDef();
  groundDef.position.Set(far.x, far.y);
  const groundId = b2.b2CreateBody(farWorldId, groundDef);
  const groundShapeDef = b2.b2DefaultShapeDef();
  const floorCenter = new b2.b2Vec2(0, -0.5);
  const floor = b2.b2MakeOffsetBox(5, 0.5, floorCenter, b2.b2Rot_identity);
  b2.b2CreatePolygonShape(groundId, groundShapeDef, floor);

  const systemDef = b2.b2DefaultParticleSystemDef();
  systemDef.origin = far;
  systemDef.radius = 0.05;
  const systemId = b2.b2CreateParticleSystem(farWorldId, systemDef);
  const origin = b2.b2ParticleSystem_GetOrigin(systemId);
  assert.equal(origin.x, far.x);
  assert.equal(origin.y, far.y);

  const groupDef = b2.b2DefaultParticleGroupDef();
  const box = b2.b2MakeBox(0.5, 0.5);
  const proxy = b2.b2MakePolygonProxy(box);
  groupDef.shape = proxy;
  groupDef.position.Set(0, 1);
  b2.b2CreateParticleGroup(systemId, groupDef);
  for (let i = 0; i < 60; ++i) b2.b2World_Step(farWorldId, 1 / 60, 4);

  // the particles landed on the floor, at full float precision relative to the origin
  const positions = b2.b2ParticleSystem_GetPositions(systemId);
  let minY = Infinity;
  for (let i = 1; i < positions.length; i += 2) minY = Math.min(minY, positions[i]);
  assert(minY > 0 && minY < 0.1, `lowest particle at ${minY}`);
  assert(b2.b2ParticleSystem_GetBodyContactCount(systemId) > 0);

  // debug draw positions are relative to the draw origin
  const farCommands = new b2.DebugDrawCommandBuffer(64);
  farCommands.SetOrigin(far.x + 1, far.y);
  b2.b2World_Draw(farWorldId, farCommands.GetDebugDraw());
  const drawn = farCommands.GetParticlePositions();
  assert.equal(drawn.length, positions.length);
  assert.equal(drawn[0], Math.fround(positions[0] - 1));

  b2.b2DestroyWorld(farWorldId);
  for (const value of [far, groundDef, groundShapeDef, floorCenter, floor, systemDef, origin, groupDef, box, proxy, farCommands]) value.delete();
  console.log('👍 double precision: particles relative to a far system origin');
}

// Zero-garbage helpers against their allocating equivalents, far from the origin, in both double flavours
testHotPaths(b2, 'double precision (entry-double)', 1.0e7);
testParticleHotPaths(b2, 'double precision (entry-double)', 1.0e7);
{
  const { default: CompatDoubleFactory } = await import('../build/dist/es/compat-double/Box2D.compat-double.mjs');
  const compatDouble = await CompatDoubleFactory();
  assert(compatDouble.b2IsDoublePrecision());
  testHotPaths(compatDouble, 'compat-double', 1.0e7);
  testParticleHotPaths(compatDouble, 'compat-double', 1.0e7);
}
