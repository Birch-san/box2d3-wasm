import { strict as assert } from 'assert';
import Box2DFactory from '../build/dist/es/entry.mjs'
import { testHotPaths } from './hotpaths.mjs';
import { testParticleHotPaths } from './hotpaths_particles.mjs';

const box2d = await Box2DFactory({ pthreadCount: 3 });

// Contact generations use all 32 bits when crossing the JS/wasm boundary.
const contactId = { index1: 1, world0: 0, padding: 0, generation: 0x10000 };
assert(box2d.B2_ID_EQUALS(contactId, { ...contactId }));
assert(!box2d.B2_ID_EQUALS(contactId, { ...contactId, generation: 0 }));

const B2_SECRET_COOKIE = 1152023;
const timeStep = 1.0 / 60.0;
const subStepCount = 4;

// C Interface
(() => {
  const worldDef = box2d.b2DefaultWorldDef();
  assert(worldDef.internalValue === B2_SECRET_COOKIE);
  const worldId = box2d.b2CreateWorld(worldDef);

  const square = box2d.b2MakeBox(1, 1);

  const bd = box2d.b2DefaultBodyDef();
  bd.type = box2d.b2BodyType.b2_dynamicBody;
  bd.position = new box2d.b2Vec2(0, 0);

  const bodyId = box2d.b2CreateBody(worldId, bd);

  const shapeDef = box2d.b2DefaultShapeDef();
  shapeDef.density = 1.0;
  shapeDef.material.friction = 0.3;

  box2d.b2CreatePolygonShape(bodyId, shapeDef, square);

  for (let i = 0; i < 90; ++i)
  {
    box2d.b2World_Step(worldId, timeStep, subStepCount);
  }
  const position = box2d.b2Body_GetPosition(bodyId);
  const rotation = box2d.b2Body_GetRotation(bodyId);
  // free fall for 1.5s under -10 m/s^2 gravity
  assert(Math.abs(position.y + 0.5 * 10 * 1.5 * 1.5) < 0.5, `unexpected fall height ${position.y}`);
  assert(Math.abs(box2d.b2Rot_GetAngle(rotation)) < 1e-6);
  box2d.b2DestroyWorld(worldId);
  console.log('👍 C interface: body fell to', position.y.toFixed(3));
})();


// CPP Interface
(() => {
  const worldDef = box2d.b2DefaultWorldDef();
  assert(worldDef.internalValue === B2_SECRET_COOKIE);

  const world = new box2d.World(new box2d.b2WorldDef(worldDef));

  const square = box2d.b2MakeBox(1, 1);

  const bd = box2d.b2DefaultBodyDef();
  bd.type = box2d.b2BodyType.b2_dynamicBody;
  bd.position = new box2d.b2Vec2(0, 0);

  const shapeDef = box2d.b2DefaultShapeDef();
  shapeDef.density = 1.0;
  shapeDef.material.friction = 0.3;

  const body = world.CreateBody(new box2d.b2BodyDef(bd));
  body.CreatePolygonShape(shapeDef, square);

  for (let i = 0; i < 90; ++i)
  {
    world.Step(timeStep, subStepCount);
  }
  const position = body.GetPosition();
  assert(position.y < -10);
  assert(Math.abs(body.GetWorldCenter().y - position.y) < 1e-4);
  body.UpdateMassFromShapes();
  console.log('👍 C++ interface: body fell to', position.y.toFixed(3));
})();


// Box2D v3.2 features: contact ids, joints, queries with an origin, snapshots, pre-solve
(() => {
  const worldId = box2d.b2CreateWorld(box2d.b2DefaultWorldDef());

  const groundDef = box2d.b2DefaultBodyDef();
  const groundId = box2d.b2CreateBody(worldId, groundDef);
  const groundShapeId = box2d.b2CreatePolygonShape(groundId, box2d.b2DefaultShapeDef(), box2d.b2MakeBox(20, 1));

  const bd = box2d.b2DefaultBodyDef();
  bd.type = box2d.b2BodyType.b2_dynamicBody;
  bd.position = new box2d.b2Vec2(0, 3);
  const boxId = box2d.b2CreateBody(worldId, bd);
  const shapeDef = box2d.b2DefaultShapeDef();
  shapeDef.enableContactEvents = true;
  shapeDef.enablePreSolveEvents = true;
  box2d.b2CreatePolygonShape(boxId, shapeDef, box2d.b2MakeBox(0.5, 0.5));

  let preSolveCalls = 0;
  const preSolveHandle = box2d.b2World_SetPreSolveCallback(worldId, (shapeIdA, shapeIdB, manifold) => {
    preSolveCalls++;
    assert(manifold.pointCount <= 2);
  }, null);

  let beginContactId = null;
  for (let i = 0; i < 120 && beginContactId === null; ++i)
  {
    box2d.b2World_Step(worldId, timeStep, subStepCount);
    const events = box2d.b2World_GetContactEvents(worldId);
    if (events.beginCount > 0) {
      beginContactId = events.GetBeginEvent(0).contactId;
    }
  }
  assert(beginContactId !== null, 'expected a begin touch event');
  assert(box2d.b2Contact_IsValid(beginContactId));
  const contactData = box2d.b2Contact_GetData(beginContactId);
  assert(contactData.manifold.pointCount > 0);
  assert(preSolveCalls > 0, 'expected pre-solve callbacks');
  box2d.b2World_SetPreSolveCallback(worldId, null, null);
  box2d.b2World_DeleteCallback(preSolveHandle);

  // queries now take an origin
  const box = new box2d.b2AABB();
  box.lowerBound = new box2d.b2Vec2(-1, -1);
  box.upperBound = new box2d.b2Vec2(1, 1);
  let overlaps = 0;
  box2d.b2World_OverlapAABB(worldId, box2d.b2Pos_zero, box, box2d.b2DefaultQueryFilter(), () => { overlaps++; return true; });
  assert(overlaps >= 1);
  const ray = box2d.b2World_CastRayClosest(worldId, new box2d.b2Vec2(5, 10), new box2d.b2Vec2(0, -20), box2d.b2DefaultQueryFilter());
  assert(ray.hit && ray.shapeId.index1 === groundShapeId.index1);

  // joints use local frames and renamed accessors
  const jd = box2d.b2DefaultRevoluteJointDef();
  jd.base.bodyIdA = groundId;
  jd.base.bodyIdB = boxId;
  const revoluteId = box2d.b2CreateRevoluteJoint(worldId, jd);
  assert(box2d.b2Joint_IsValid(revoluteId));
  assert(typeof box2d.b2RevoluteJoint_GetCurrentAngle(revoluteId) === 'number');
  box2d.b2DestroyJoint(revoluteId);
  assert(!box2d.b2Joint_IsValid(revoluteId));

  const dd = box2d.b2DefaultDistanceJointDef();
  dd.base.bodyIdA = groundId;
  dd.base.bodyIdB = boxId;
  dd.length = 2;
  const distanceId = box2d.b2CreateDistanceJoint(worldId, dd);
  assert(Math.abs(box2d.b2DistanceJoint_GetRestLength(distanceId) - 2) < 1e-6);
  box2d.b2DestroyJoint(distanceId);

  // snapshot round trip restores the exact state
  const snapshot = box2d.b2World_GetSnapshot(worldId);
  assert(snapshot instanceof Uint8Array && snapshot.length > 0);
  const hashBefore = box2d.b2World_GetStateHash(worldId);
  const yBefore = box2d.b2Body_GetPosition(boxId).y;
  for (let i = 0; i < 30; ++i) box2d.b2World_Step(worldId, timeStep, subStepCount);
  assert(box2d.b2World_RestoreFromSnapshot(worldId, snapshot));
  assert.equal(box2d.b2World_GetStateHash(worldId), hashBefore);
  assert.equal(box2d.b2Body_GetPosition(boxId).y, yBefore);

  // debug draw produces commands
  const commandBuffer = new box2d.DebugDrawCommandBuffer(1000);
  box2d.b2World_Draw(worldId, commandBuffer.GetDebugDraw());
  assert(commandBuffer.GetCommandsSize() >= 2);
  commandBuffer.delete();

  box2d.b2DestroyWorld(worldId);
  console.log('👍 v3.2 features: contact ids, pre-solve, queries, joints, snapshots, debug draw');
})();


// Native fixes carried by the Box2D fork
(() => {
  const worldId = box2d.b2CreateWorld(box2d.b2DefaultWorldDef());
  const groundId = box2d.b2CreateBody(worldId, box2d.b2DefaultBodyDef());
  box2d.b2CreatePolygonShape(groundId, box2d.b2DefaultShapeDef(), box2d.b2MakeBox(20, 1));

  const bd = box2d.b2DefaultBodyDef();
  bd.type = box2d.b2BodyType.b2_dynamicBody;
  bd.position = new box2d.b2Vec2(0, 2);
  const bodyId = box2d.b2CreateBody(worldId, bd);
  box2d.b2CreatePolygonShape(bodyId, box2d.b2DefaultShapeDef(), box2d.b2MakeBox(0.5, 0.5));

  // mover and pogo joints have no constraint torque or separation, this used to assert
  const moverDef = box2d.b2DefaultMoverJointDef();
  moverDef.base.bodyIdA = groundId;
  moverDef.base.bodyIdB = bodyId;
  const moverId = box2d.b2CreateMoverJoint(worldId, moverDef);
  const pogoDef = box2d.b2DefaultPogoJointDef();
  pogoDef.base.bodyIdA = groundId;
  pogoDef.base.bodyIdB = bodyId;
  pogoDef.normal = new box2d.b2Vec2(0, 1);
  pogoDef.restLength = 1.5;
  const pogoId = box2d.b2CreatePogoJoint(worldId, pogoDef);
  box2d.b2World_Step(worldId, timeStep, subStepCount);
  for (const jointId of [moverId, pogoId]) {
    assert.equal(box2d.b2Joint_GetConstraintTorque(jointId), 0);
    assert.equal(box2d.b2Joint_GetLinearSeparation(jointId), 0);
    assert.equal(box2d.b2Joint_GetAngularSeparation(jointId), 0);
  }
  const commandBuffer = new box2d.DebugDrawCommandBuffer(1000);
  const debugDraw = commandBuffer.GetDebugDraw();
  debugDraw.drawJoints = true;
  debugDraw.drawJointExtras = true;
  box2d.b2World_Draw(worldId, debugDraw);
  commandBuffer.delete();

  // b2World_CollideMover points are relative to the query origin and on the shape surface
  const boxDef = box2d.b2DefaultBodyDef();
  boxDef.position = new box2d.b2Vec2(30, 5);
  boxDef.rotation = box2d.b2MakeRot(0.5 * Math.PI);
  const boxBodyId = box2d.b2CreateBody(worldId, boxDef);
  box2d.b2CreatePolygonShape(boxBodyId, box2d.b2DefaultShapeDef(), box2d.b2MakeBox(2, 1));
  const circleDef = box2d.b2DefaultBodyDef();
  circleDef.position = new box2d.b2Vec2(40, 5);
  const circleBodyId = box2d.b2CreateBody(worldId, circleDef);
  const circle = new box2d.b2Circle();
  circle.radius = 1;
  box2d.b2CreateCircleShape(circleBodyId, box2d.b2DefaultShapeDef(), circle);

  const collide = (origin, centerX) => {
    const mover = new box2d.b2Capsule();
    mover.center1 = new box2d.b2Vec2(centerX, -0.25);
    mover.center2 = new box2d.b2Vec2(centerX, 0.25);
    mover.radius = 0.5;
    const points = [];
    box2d.b2World_CollideMover(worldId, origin, mover, box2d.b2DefaultQueryFilter(), (shapeId, result) => {
      points.push({ x: result.point.x, y: result.point.y, normal: result.plane.normal });
      return true;
    });
    return points;
  };
  // the rotated box is 1 wide in x, so its right face is at x = 31
  const boxHits = collide(new box2d.b2Pos(30, 5), 1.45);
  assert.equal(boxHits.length, 1);
  assert(Math.abs(boxHits[0].x - 1) < 1e-4 && Math.abs(boxHits[0].y) < 0.6, `box point ${JSON.stringify(boxHits[0])}`);
  const circleHits = collide(new box2d.b2Pos(40, 5), -1.45);
  assert.equal(circleHits.length, 1);
  assert(Math.abs(circleHits[0].x + 1) < 1e-4 && Math.abs(circleHits[0].y) < 1e-4, `circle point ${JSON.stringify(circleHits[0])}`);

  box2d.b2DestroyWorld(worldId);
  console.log('👍 native fixes: mover/pogo joint torque and separation, collide mover points');
})();


// Chain materials keep Box2D's defaults for fields that are not given, from plain objects or b2SurfaceMaterial
(() => {
  const worldId = box2d.b2CreateWorld(box2d.b2DefaultWorldDef());
  const groundId = box2d.b2CreateBody(worldId, box2d.b2DefaultBodyDef());
  const points = [{ x: -5, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 0 }, { x: 0, y: 5 }];

  const plainDef = box2d.b2DefaultChainDef();
  plainDef.SetPoints(points);
  plainDef.isLoop = true;
  plainDef.SetMaterials([{ customColor: 0x8FBC8F }]);
  const plainChainId = box2d.b2CreateChain(groundId, plainDef);
  const plain = box2d.b2Chain_GetSurfaceMaterial(plainChainId, 0);
  assert(Math.abs(plain.friction - 0.6) < 1e-6, `friction ${plain.friction}`);
  assert.equal(plain.customColor, 0x8FBC8F);

  const material = box2d.b2DefaultSurfaceMaterial();
  material.restitution = 0.5;
  const embindDef = box2d.b2DefaultChainDef();
  embindDef.SetPoints(points);
  embindDef.isLoop = true;
  embindDef.SetMaterials([material]);
  const embindChainId = box2d.b2CreateChain(groundId, embindDef);
  assert.equal(box2d.b2Chain_GetSurfaceMaterial(embindChainId, 2).restitution, 0.5);

  box2d.b2DestroyWorld(worldId);
  console.log('👍 chain materials keep defaults');
})();


// Box2D v3.3 (main) features: fixed rotation, motion lock joint, buoyancy, chain builder, pull model
(() => {
  const worldDef = box2d.b2DefaultWorldDef();
  worldDef.userData = 42;
  const worldId = box2d.b2CreateWorld(worldDef);
  assert.equal(box2d.b2World_GetUserData(worldId), 42);
  const groundId = box2d.b2CreateBody(worldId, box2d.b2DefaultBodyDef());
  box2d.b2CreatePolygonShape(groundId, box2d.b2DefaultShapeDef(), box2d.b2MakeOffsetBox(20, 1, new box2d.b2Vec2(0, -1), box2d.b2Rot_identity));

  const makeBox = (x, y, fixedRotation) => {
    const bd = box2d.b2DefaultBodyDef();
    bd.type = box2d.b2BodyType.b2_dynamicBody;
    bd.position = new box2d.b2Vec2(x, y);
    bd.fixedRotation = fixedRotation;
    bd.angularVelocity = 5;
    const bodyId = box2d.b2CreateBody(worldId, bd);
    box2d.b2CreatePolygonShape(bodyId, box2d.b2DefaultShapeDef(), box2d.b2MakeBox(0.5, 0.5));
    return bodyId;
  };

  // fixedRotation replaces motionLocks.angularZ on bodies
  const fixedId = makeBox(-10, 5, true);
  const spinningId = makeBox(-5, 5, false);
  assert(box2d.b2Body_IsFixedRotation(fixedId));
  assert(!box2d.b2Body_IsFixedRotation(spinningId));

  // the motion lock joint replaces the linear motion locks
  const lockedId = makeBox(5, 5, false);
  const lockDef = box2d.b2DefaultMotionLockJointDef();
  lockDef.base.bodyIdA = groundId;
  lockDef.base.bodyIdB = lockedId;
  lockDef.base.localFrameA.p = new box2d.b2Vec2(5, 5);
  lockDef.lockLinearX = true;
  const lockJointId = box2d.b2CreateMotionLockJoint(worldId, lockDef);
  assert.equal(box2d.b2Joint_GetType(lockJointId), box2d.b2JointType.b2_motionLockJoint);
  assert(box2d.b2MotionLockJoint_IsLinearLockEnabled(lockJointId, 0));
  assert(!box2d.b2MotionLockJoint_IsLinearLockEnabled(lockJointId, 1));
  box2d.b2MotionLockJoint_EnableLinearLock(lockJointId, 1, true);
  assert(box2d.b2MotionLockJoint_IsLinearLockEnabled(lockJointId, 1));
  box2d.b2MotionLockJoint_EnableLinearLock(lockJointId, 1, false);

  // revolute joint spring torque limit
  const revoluteDef = box2d.b2DefaultRevoluteJointDef();
  assert.equal(typeof revoluteDef.maxSpringTorque, 'number');
  revoluteDef.base.bodyIdA = groundId;
  revoluteDef.base.bodyIdB = spinningId;
  revoluteDef.maxSpringTorque = 7;
  const revoluteId = box2d.b2CreateRevoluteJoint(worldId, revoluteDef);
  assert.equal(box2d.b2RevoluteJoint_GetMaxSpringTorque(revoluteId), 7);
  box2d.b2RevoluteJoint_SetMaxSpringTorque(revoluteId, 3);
  assert.equal(box2d.b2RevoluteJoint_GetMaxSpringTorque(revoluteId), 3);
  box2d.b2DestroyJoint(revoluteId);

  // buoyancy: a light box held under water floats up, an identical dry box falls
  const waterBoxId = makeBox(10, -0.5, true);
  const dryBoxId = makeBox(15, -0.5, true);
  box2d.b2Body_SetGravityScale(waterBoxId, 1);
  const waterShapeId = box2d.b2Body_GetShapes(waterBoxId, 1)[0];
  const waterNormal = new box2d.b2Vec2(0, 1);
  const waterPosition = new box2d.b2Pos(0, 3);
  const current = new box2d.b2Vec2(0, 0);
  for (let i = 0; i < 60; ++i) {
    box2d.b2World_Step(worldId, timeStep, subStepCount);
    box2d.b2Shape_ApplyBuoyancy(waterShapeId, waterNormal, waterPosition, 3, current, 0.5, 0.5, true);
    box2d.b2Body_ApplyLinearImpulseToCenter(lockedId, new box2d.b2Vec2(0.5, 0), true);
  }
  assert(Math.abs(box2d.b2Rot_GetAngle(box2d.b2Body_GetRotation(fixedId))) < 1e-6, 'fixed rotation body rotated');
  assert(Math.abs(box2d.b2Rot_GetAngle(box2d.b2Body_GetRotation(spinningId))) > 1e-3, 'free body did not rotate');
  assert(Math.abs(box2d.b2Body_GetPosition(lockedId).x - 5) < 0.05, `locked body moved in x: ${box2d.b2Body_GetPosition(lockedId).x}`);
  assert(box2d.b2Body_GetPosition(lockedId).y < 1.0, 'locked body should still fall in y');
  const wetY = box2d.b2Body_GetPosition(waterBoxId).y;
  const dryY = box2d.b2Body_GetPosition(dryBoxId).y;
  assert(wetY > 1.0 && wetY > dryY + 1.0, `buoyancy: wet ${wetY} dry ${dryY}`);
  box2d.b2Body_SetFixedRotation(fixedId, false);
  assert(!box2d.b2Body_IsFixedRotation(fixedId));

  // the C++ interface exposes the same features
  const world = new box2d.World(new box2d.b2WorldDef(box2d.b2DefaultWorldDef()));
  const bd = box2d.b2DefaultBodyDef();
  bd.type = box2d.b2BodyType.b2_dynamicBody;
  const body = world.CreateBody(bd);
  body.SetFixedRotation(true);
  assert(body.IsFixedRotation());
  const shape = body.CreatePolygonShape(box2d.b2DefaultShapeDef(), box2d.b2MakeBox(0.5, 0.5));
  world.Step(timeStep, subStepCount);
  shape.ApplyBuoyancy(waterNormal, new box2d.b2Pos(0, 10), 2, current, 0, 0, true);
  world.Destroy();

  // chain builder: two touching boxes merge into one loop
  const chainResult = box2d.b2ComputeChains([
    box2d.b2MakeOffsetBox(1, 1, new box2d.b2Vec2(-1, 3), box2d.b2Rot_identity),
    box2d.b2MakeOffsetBox(1, 1, new box2d.b2Vec2(1, 3), box2d.b2Rot_identity),
  ], 0.01);
  assert.equal(chainResult.status, box2d.b2ChainStatus.b2_chainStatusSuccess);
  assert.equal(chainResult.chains.length, 1);
  assert(chainResult.chains[0].length >= 4, `chain points ${chainResult.chains[0].length}`);
  const xs = chainResult.chains[0].map(p => p.x);
  assert(Math.abs(Math.min(...xs) + 2) < 1e-5 && Math.abs(Math.max(...xs) - 2) < 1e-5);
  const chainDef = box2d.b2DefaultChainDef();
  chainDef.SetPoints(chainResult.chains[0]);
  chainDef.isLoop = true;
  chainDef.userData = 7;
  const chainId = box2d.b2CreateChain(groundId, chainDef);
  assert(box2d.b2Chain_GetSegmentCount(chainId) >= 4);
  assert.equal(box2d.b2ComputeChains([], 0.01).chains.length, 0);

  // misc additions
  const filter = box2d.b2DefaultFilter();
  assert(box2d.b2ShouldFiltersCollide(filter, filter));
  const hull = box2d.b2ComputeHull([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }]);
  assert(box2d.b2ValidateHull(hull));
  const xf = new box2d.b2Transform();
  xf.p = new box2d.b2Vec2(0.9, 0);
  xf.q = box2d.b2Rot_identity;
  const manifold = box2d.b2CollidePolygons(box2d.b2MakeBox(0.5, 0.5), box2d.b2MakeBox(0.5, 0.5), xf);
  assert.equal(manifold.pointCount, 2);
  assert(manifold.GetPoint(0).separation < 0);

  box2d.b2DestroyWorld(worldId);
  console.log('👍 v3.3 features: fixed rotation, motion lock joint, buoyancy, chain builder, misc');
})();


// Pull model stepping gives the same result as b2World_Step
(() => {
  const build = () => {
    const worldId = box2d.b2CreateWorld(box2d.b2DefaultWorldDef());
    box2d.b2CreatePolygonShape(box2d.b2CreateBody(worldId, box2d.b2DefaultBodyDef()), box2d.b2DefaultShapeDef(), box2d.b2MakeBox(20, 1));
    for (let i = 0; i < 20; ++i) {
      const bd = box2d.b2DefaultBodyDef();
      bd.type = box2d.b2BodyType.b2_dynamicBody;
      bd.position = new box2d.b2Vec2(-5 + (i % 10), 2 + Math.floor(i / 10));
      box2d.b2CreatePolygonShape(box2d.b2CreateBody(worldId, bd), box2d.b2DefaultShapeDef(), box2d.b2MakeBox(0.4, 0.4));
    }
    return worldId;
  };
  const pushWorld = build();
  const pullWorld = build();
  const taskTypes = new Set();
  for (let step = 0; step < 60; ++step) {
    box2d.b2World_Step(pushWorld, timeStep, subStepCount);
    for (let batch = box2d.b2World_BeginStep(pullWorld, timeStep, subStepCount); batch.count > 0; batch = box2d.b2World_ContinueStep(pullWorld)) {
      for (let i = 0; i < batch.count; ++i) {
        taskTypes.add(batch.GetTaskType(i).value);
        batch.RunTask(i);
      }
      batch.delete();
    }
  }
  assert.equal(box2d.b2World_GetStateHash(pullWorld), box2d.b2World_GetStateHash(pushWorld));
  const counters = box2d.b2World_GetCounters(pullWorld);
  assert(counters.taskCount > 0);
  assert.equal(counters.enqueueCount, 0);
  assert(taskTypes.has(box2d.b2TaskType.b2_taskSolver.value));
  box2d.b2DestroyWorld(pushWorld);
  box2d.b2DestroyWorld(pullWorld);

  // the C++ interface
  const world = new box2d.World(new box2d.b2WorldDef(box2d.b2DefaultWorldDef()));
  for (let batch = world.BeginStep(timeStep, subStepCount); batch.count > 0; batch = world.ContinueStep()) {
    batch.RunAll();
  }
  world.Destroy();
  console.log(`👍 pull model: identical state hash, ${counters.taskCount} tasks per step`);
})();


// Threading via the enkiTS task system
(() => {
  const taskSystem = new box2d.TaskSystem(3);
  const worldId = box2d.b2CreateThreadedWorld(box2d.b2DefaultWorldDef(), taskSystem);

  box2d.b2CreatePolygonShape(box2d.b2CreateBody(worldId, box2d.b2DefaultBodyDef()), box2d.b2DefaultShapeDef(), box2d.b2MakeBox(50, 1));

  const shapeDef = box2d.b2DefaultShapeDef();
  const square = box2d.b2MakeBox(0.4, 0.4);
  for (let i = 0; i < 16; ++i) {
    const bd = box2d.b2DefaultBodyDef();
    bd.type = box2d.b2BodyType.b2_dynamicBody;
    bd.position = new box2d.b2Vec2(-4 + (i % 8), 1.4 + 0.8 * Math.floor(i / 8));
    const bodyId = box2d.b2CreateBody(worldId, bd);
    box2d.b2CreatePolygonShape(bodyId, shapeDef, square);
  }

  let maxTasks = 0;
  for (let i = 0; i < 2; ++i) {
    box2d.b2World_Step(worldId, timeStep, subStepCount);
    maxTasks = Math.max(maxTasks, taskSystem.GetActiveTaskCount());
    taskSystem.ClearTasks();
  }
  const counters = box2d.b2World_GetCounters(worldId);
  assert(maxTasks > 0, 'expected tasks to be scheduled');
  assert(counters.contactCount > 0);

  box2d.b2DestroyWorld(worldId);
  taskSystem.delete();
  console.log(`👍 threaded world: ${counters.contactCount} contacts, up to ${maxTasks} tasks per step`);
})();


// ----------------------------------------------------------------------------
// Particles (LiquidFun for Box2D v3). These run against the default build (deluxe under Node.js)
// and against the compat build, which has no threads, no SIMD and no shared memory.
// ----------------------------------------------------------------------------
const { default: CompatFactory } = await import('../build/dist/es/entry-compat.mjs');
const compat = await CompatFactory();

// A closed static box with interior [-halfWidth, halfWidth] x [0, height]
const createContainer = (b2, worldId, halfWidth, height) => {
  const groundId = b2.b2CreateBody(worldId, b2.b2DefaultBodyDef());
  const shapeDef = b2.b2DefaultShapeDef();
  const t = 0.25;
  for (const [hx, hy, x, y] of [
    [halfWidth + t, 0.5 * t, 0, -0.5 * t], [halfWidth + t, 0.5 * t, 0, height + 0.5 * t],
    [0.5 * t, 0.5 * height + t, -halfWidth - 0.5 * t, 0.5 * height], [0.5 * t, 0.5 * height + t, halfWidth + 0.5 * t, 0.5 * height],
  ]) {
    const center = new b2.b2Vec2(x, y);
    const box = b2.b2MakeOffsetBox(hx, hy, center, b2.b2Rot_identity);
    b2.b2CreatePolygonShape(groundId, shapeDef, box);
    box.delete();
    center.delete();
  }
  shapeDef.delete();
  return groundId;
};

const createSystem = (b2, worldId, radius, configure) => {
  const def = b2.b2DefaultParticleSystemDef();
  def.radius = radius;
  configure?.(def);
  const systemId = b2.b2CreateParticleSystem(worldId, def);
  def.delete();
  return systemId;
};

const createBoxGroup = (b2, systemId, x, y, hx, hy, flags = 0, groupFlags = 0, configure) => {
  const def = b2.b2DefaultParticleGroupDef();
  const box = b2.b2MakeBox(hx, hy);
  const proxy = b2.b2MakePolygonProxy(box);
  def.shape = proxy;
  def.position.Set(x, y);
  def.flags = flags;
  def.groupFlags = groupFlags;
  configure?.(def);
  const groupId = b2.b2CreateParticleGroup(systemId, def);
  proxy.delete();
  box.delete();
  def.delete();
  return groupId;
};

const createDynamicBox = (b2, worldId, x, y, hx, hy, density) => {
  const bd = b2.b2DefaultBodyDef();
  bd.type = b2.b2BodyType.b2_dynamicBody;
  bd.position.Set(x, y);
  const bodyId = b2.b2CreateBody(worldId, bd);
  const sd = b2.b2DefaultShapeDef();
  sd.density = density;
  const box = b2.b2MakeBox(hx, hy);
  b2.b2CreatePolygonShape(bodyId, sd, box);
  box.delete();
  sd.delete();
  bd.delete();
  return bodyId;
};

// FNV-1a over the bytes of a typed array
const hashBytes = (view) => {
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; ++i) {
    hash = Math.imul(hash ^ bytes[i], 0x01000193) >>> 0;
  }
  return hash;
};

const runParticleTests = (b2, label) => {
  const { b2_waterParticle, b2_elasticParticle, b2_springParticle } = b2.b2ParticleFlag;
  const { b2_rigidParticleGroup, b2_solidParticleGroup } = b2.b2ParticleGroupFlag;

  // Water in a box with a floating dynamic body
  (() => {
    const worldId = b2.b2CreateWorld(b2.b2DefaultWorldDef());
    createContainer(b2, worldId, 2, 4);
    const systemId = createSystem(b2, worldId, 0.05);
    assert(b2.b2ParticleSystem_IsValid(systemId));
    assert.equal(b2.b2ParticleSystem_GetRadius(systemId), Math.fround(0.05));
    const groupId = createBoxGroup(b2, systemId, 0, 0.8, 1.9, 0.75, b2_waterParticle);
    const count = b2.b2ParticleSystem_GetParticleCount(systemId);
    assert(count > 500, `expected a pool of particles, got ${count}`);
    assert.equal(b2.b2ParticleGroup_GetParticleCount(groupId), count);
    const bodyId = createDynamicBox(b2, worldId, 0, 3, 0.3, 0.2, 0.4);

    // the same box without water lands on the floor
    const dryWorldId = b2.b2CreateWorld(b2.b2DefaultWorldDef());
    createContainer(b2, dryWorldId, 2, 4);
    const dryBodyId = createDynamicBox(b2, dryWorldId, 0, 3, 0.3, 0.2, 0.4);

    for (let i = 0; i < 180; ++i) {
      b2.b2World_Step(worldId, timeStep, subStepCount);
      b2.b2World_Step(dryWorldId, timeStep, subStepCount);
    }

    const positions = b2.b2ParticleSystem_GetPositions(systemId);
    const radius = 0.05;
    for (let i = 0; i < positions.length; i += 2) {
      const x = positions[i];
      const y = positions[i + 1];
      assert(Number.isFinite(x) && Number.isFinite(y), `particle ${i / 2} is not finite`);
      assert(Math.abs(x) < 2 + radius && y > -radius && y < 4 + radius, `particle ${i / 2} left the box: (${x}, ${y})`);
    }
    const y = b2.b2Body_GetPosition(bodyId).y;
    const dryY = b2.b2Body_GetPosition(dryBodyId).y;
    assert(Math.abs(dryY - 0.2) < 0.02, `dry box should rest on the floor, y = ${dryY}`);
    assert(y > dryY + 0.5, `box should float on the water: y = ${y}, dry y = ${dryY}`);
    assert(b2.b2ParticleSystem_GetBodyContactCount(systemId) > 0);
    assert(b2.b2ParticleSystem_GetContactCount(systemId) > count);

    const counters = b2.b2World_GetCounters(worldId);
    assert.equal(counters.particleCount, count);
    counters.delete();
    const profile = b2.b2World_GetProfile(worldId);
    assert(profile.particles >= 0 && profile.particles <= profile.step + 1e-3);
    profile.delete();

    // contacts: the zero copy word view and the object copies agree
    const contactCount = b2.b2ParticleSystem_GetContactCount(systemId);
    const contacts = b2.b2ParticleSystem_GetContacts(systemId);
    assert(contacts instanceof Int32Array);
    assert.equal(contacts.length, b2.B2_PARTICLE_CONTACT_WORDS * contactCount);
    const contactFloats = new Float32Array(contacts.buffer, contacts.byteOffset, contacts.length);
    const k = contactCount >> 1;
    const contact = b2.b2ParticleSystem_GetContact(systemId, k);
    const w = b2.B2_PARTICLE_CONTACT_WORDS * k;
    assert.equal(contact.indexA, contacts[w]);
    assert.equal(contact.indexB, contacts[w + 1]);
    assert(contact.indexA < contact.indexB);
    assert.equal(contact.flags, contacts[w + 2] >>> 0);
    assert.equal(contact.weight, contactFloats[w + 3]);
    assert.equal(contact.normal.x, contactFloats[w + 4]);
    assert.equal(contact.normal.y, contactFloats[w + 5]);
    assert.equal(b2.b2ParticleSystem_GetContact(systemId, contactCount), null);

    const bodyContactCount = b2.b2ParticleSystem_GetBodyContactCount(systemId);
    const bodyContacts = b2.b2ParticleSystem_GetBodyContacts(systemId);
    assert.equal(bodyContacts.length, b2.B2_PARTICLE_BODY_CONTACT_WORDS * bodyContactCount);
    const bodyContact = b2.b2ParticleSystem_GetBodyContact(systemId, 0);
    assert.equal(bodyContact.particleIndex, bodyContacts[0]);
    assert.equal(bodyContact.shapeId.index1, bodyContacts[1]);
    assert.equal(bodyContact.shapeId.world0, bodyContacts[2] & 0xffff);
    assert.equal(bodyContact.shapeId.generation, bodyContacts[2] >>> 16);
    assert(b2.b2Shape_IsValid(bodyContact.shapeId));
    assert.equal(bodyContact.mass, new Float32Array(bodyContacts.buffer, bodyContacts.byteOffset, 7)[6]);

    // debug draw: one batch per system, copied into two views
    const commandBuffer = new b2.DebugDrawCommandBuffer(1000);
    b2.b2World_Draw(worldId, commandBuffer.GetDebugDraw());
    assert.equal(commandBuffer.GetParticleBatchCount(), 1);
    const batch = commandBuffer.GetParticleBatch(0);
    assert.equal(batch.count, count);
    assert(batch.hasColors === false && Math.abs(batch.radius - 0.05) < 1e-6);
    assert.equal(commandBuffer.GetParticlePositions().length, 2 * count);
    assert.equal(commandBuffer.GetParticleColors().length, 4 * count);
    assert.equal(commandBuffer.GetParticlePositions()[1], b2.b2ParticleSystem_GetPositions(systemId)[1]);
    commandBuffer.ClearCommands();
    assert.equal(commandBuffer.GetParticleCount(), 0);
    commandBuffer.delete();

    b2.b2DestroyWorld(worldId);
    b2.b2DestroyWorld(dryWorldId);
    assert(!b2.b2ParticleSystem_IsValid(systemId));
    console.log(`👍 ${label} particles: ${count} water particles stay in the box, the box floats at y = ${y.toFixed(3)} (${dryY.toFixed(3)} without water)`);
  })();

  // Buffer views: lengths, re-fetching after a step, writes through mutable views, heap growth
  (() => {
    const worldId = b2.b2CreateWorld(b2.b2DefaultWorldDef());
    createContainer(b2, worldId, 2, 4);
    const systemId = createSystem(b2, worldId, 0.05);
    createBoxGroup(b2, systemId, 0, 0.5, 1, 0.4, b2_waterParticle, 0, (def) => def.color.Set(10, 20, 30, 255));
    const n = b2.b2ParticleSystem_GetParticleCount(systemId);

    const views = {
      positions: [b2.b2ParticleSystem_GetPositions(systemId), Float32Array, 2],
      velocities: [b2.b2ParticleSystem_GetVelocities(systemId), Float32Array, 2],
      colors: [b2.b2ParticleSystem_GetColors(systemId), Uint8Array, 4],
      flags: [b2.b2ParticleSystem_GetFlags(systemId), Uint32Array, 1],
      weights: [b2.b2ParticleSystem_GetWeights(systemId), Float32Array, 1],
      userData: [b2.b2ParticleSystem_GetParticleUserData(systemId), Uint32Array, 1],
      groupIndices: [b2.b2ParticleSystem_GetGroupIndices(systemId), Int32Array, 1],
      expirationTimes: [b2.b2ParticleSystem_GetExpirationTimes(systemId), Int32Array, 1],
      indicesByExpirationTime: [b2.b2ParticleSystem_GetIndicesByExpirationTime(systemId), Int32Array, 1],
    };
    for (const [name, [view, type, components]] of Object.entries(views)) {
      assert(view instanceof type, `${name} should be a ${type.name}`);
      assert.equal(view.length, components * n, `${name} length`);
    }
    const colors = views.colors[0];
    assert.deepEqual([...colors.subarray(0, 4)], [10, 20, 30, 255]);
    assert(views.groupIndices[0].every((g) => g === 0));
    const shared = typeof SharedArrayBuffer !== 'undefined' && views.positions[0].buffer instanceof SharedArrayBuffer;

    // a single particle position read through the view matches the accessor
    const p3 = b2.b2ParticleSystem_GetParticlePosition(systemId, 3);
    assert.equal(views.positions[0][6], p3.x);
    assert.equal(views.positions[0][7], p3.y);
    p3.delete();

    // the step re-sorts the particles: fetch the views again
    const before = views.positions[0].slice();
    b2.b2World_Step(worldId, timeStep, subStepCount);
    const after = b2.b2ParticleSystem_GetPositions(systemId);
    assert.equal(after.length, 2 * n);
    assert(after.some((v, i) => v !== before[i]), 'positions should change after a step');

    // writes through the mutable views take effect
    const velocities = b2.b2ParticleSystem_GetMutableVelocities(systemId);
    for (let i = 0; i < velocities.length; i += 2) {
      velocities[i] = 0;
      velocities[i + 1] = 3;
    }
    const v0 = b2.b2ParticleSystem_GetParticleVelocity(systemId, 0);
    assert.equal(v0.y, 3);
    v0.delete();
    const meanY = (view) => { let sum = 0; for (let i = 1; i < view.length; i += 2) sum += view[i]; return sum / (view.length / 2); };
    const yBefore = meanY(b2.b2ParticleSystem_GetPositions(systemId));
    b2.b2World_Step(worldId, timeStep, subStepCount);
    const yAfter = meanY(b2.b2ParticleSystem_GetPositions(systemId));
    assert(yAfter > yBefore + 0.02, `particles should rise: ${yBefore} -> ${yAfter}`);

    const mutablePositions = b2.b2ParticleSystem_GetMutablePositions(systemId);
    mutablePositions[0] = 1.25;
    mutablePositions[1] = 2.5;
    const p0 = b2.b2ParticleSystem_GetParticlePosition(systemId, 0);
    assert(p0.x === 1.25 && p0.y === 2.5);
    p0.delete();

    // the color view is writable too
    b2.b2ParticleSystem_GetColors(systemId)[0] = 200;
    assert.equal(b2.b2ParticleSystem_GetColors(systemId)[0], 200);

    // heap growth: shared memory keeps old views working but they no longer cover the whole heap,
    // non-shared memory detaches them. Either way, fetch the views again.
    const old = b2.b2ParticleSystem_GetPositions(systemId);
    const oldBuffer = old.buffer;
    const bytes = 512 * 1024 * 1024;
    const ptr = b2._malloc(bytes);
    assert(ptr !== 0, 'expected the heap to grow');
    const fresh = b2.b2ParticleSystem_GetPositions(systemId);
    assert.equal(fresh.length, 2 * n);
    assert(fresh.buffer.byteLength > bytes);
    if (shared) {
      assert.notEqual(fresh.buffer, oldBuffer);
      assert.equal(old.length, 2 * n);
      assert(oldBuffer.byteLength < fresh.buffer.byteLength);
    } else {
      assert.equal(old.length, 0, 'views over non-shared memory are detached by heap growth');
    }
    b2._free(ptr);

    b2.b2DestroyWorld(worldId);
    console.log(`👍 ${label} particles: buffer views (${shared ? 'SharedArrayBuffer' : 'ArrayBuffer'}), re-fetch after step, mutable views, heap growth`);
  })();

  // Groups: rigid and elastic aggregates, join, split, destroy in shape, handles, user data
  (() => {
    const worldDef = b2.b2DefaultWorldDef();
    const worldId = b2.b2CreateWorld(worldDef);
    worldDef.delete();
    createContainer(b2, worldId, 3, 6);
    const systemId = createSystem(b2, worldId, 0.05);

    // a rigid circle falls freely: its aggregates follow
    const circleDef = b2.b2DefaultParticleGroupDef();
    const circleProxy = b2.b2MakeProxy(b2.b2Vec2_zero, 1, 0.3);
    circleDef.shape = circleProxy;
    circleDef.position.Set(-1.5, 4);
    circleDef.groupFlags = b2_rigidParticleGroup | b2_solidParticleGroup;
    circleDef.userData = 77;
    const rigidId = b2.b2CreateParticleGroup(systemId, circleDef);
    circleDef.delete();
    circleProxy.delete();
    assert.equal(b2.b2ParticleGroup_GetUserData(rigidId), 77);
    assert.equal(b2.b2ParticleGroup_GetFlags(rigidId), b2_rigidParticleGroup | b2_solidParticleGroup);
    const mass0 = b2.b2ParticleGroup_GetMass(rigidId);
    assert(mass0 > 0 && b2.b2ParticleGroup_GetInertia(rigidId) > 0);
    const c0 = b2.b2ParticleGroup_GetCenter(rigidId);

    // an elastic box makes triads
    const elasticId = createBoxGroup(b2, systemId, 1.5, 1, 0.3, 0.3, b2_elasticParticle);
    assert(b2.b2ParticleSystem_GetTriadCount(systemId) > 0);
    const triad = b2.b2ParticleSystem_GetTriad(systemId, 0);
    assert(triad.indexA < triad.indexB && triad.indexB < triad.indexC);
    assert.equal(b2.b2ParticleSystem_GetTriads(systemId).length, b2.B2_PARTICLE_TRIAD_WORDS * b2.b2ParticleSystem_GetTriadCount(systemId));
    assert.equal(b2.b2ParticleGroup_GetAllParticleFlags(elasticId), b2_elasticParticle);

    // a particle tracked through a handle and through user data
    const tracked = 5;
    const handle = b2.b2ParticleSystem_GetParticleHandle(systemId, tracked);
    b2.b2ParticleSystem_GetParticleUserData(systemId)[tracked] = 4242;
    const trackedGroup = b2.b2ParticleSystem_GetParticleGroup(systemId, tracked);
    assert(b2.B2_ID_EQUALS(trackedGroup, rigidId));

    for (let i = 0; i < 20; ++i) {
      b2.b2World_Step(worldId, timeStep, subStepCount);
    }

    const c1 = b2.b2ParticleGroup_GetCenter(rigidId);
    const v1 = b2.b2ParticleGroup_GetLinearVelocity(rigidId);
    assert(c1.y < c0.y - 0.2, `rigid group should fall: ${c0.y} -> ${c1.y}`);
    assert(Math.abs(c1.x - c0.x) < 1e-3);
    assert(v1.y < -2, `rigid group velocity ${v1.y}`);
    assert(Math.abs(b2.b2ParticleGroup_GetMass(rigidId) - mass0) < 1e-4 * mass0);
    const pointVelocity = b2.b2ParticleGroup_GetLinearVelocityFromPoint(rigidId, c1);
    assert(Math.abs(pointVelocity.y - v1.y) < 1e-4);
    const transform = b2.b2ParticleGroup_GetTransform(rigidId);
    // a rigid group's transform moves with it: it is displaced as much as the center of mass
    assert(Math.abs(transform.p.x + 1.5 - (c1.x - c0.x)) < 1e-4 && Math.abs(transform.p.y - 4 - (c1.y - c0.y)) < 1e-4,
      `transform (${transform.p.x}, ${transform.p.y})`);
    for (const value of [c0, c1, v1, pointVelocity, transform]) value.delete();

    const index = b2.b2ParticleSystem_GetParticleIndex(systemId, handle);
    assert(index >= 0);
    assert.equal(b2.b2ParticleSystem_GetParticleUserData(systemId)[index], 4242);
    assert(b2.B2_ID_EQUALS(b2.b2ParticleSystem_GetParticleGroup(systemId, index), rigidId));

    // join: elastic particles move to the rigid group's sibling, groupB is destroyed
    const waterA = createBoxGroup(b2, systemId, -1.5, 1, 0.3, 0.3, b2_springParticle);
    const waterB = createBoxGroup(b2, systemId, -0.8, 1, 0.3, 0.3, b2_springParticle);
    const countA = b2.b2ParticleGroup_GetParticleCount(waterA);
    const countB = b2.b2ParticleGroup_GetParticleCount(waterB);
    const groupsBefore = b2.b2ParticleSystem_GetParticleGroupCount(systemId);
    b2.b2JoinParticleGroups(waterA, waterB);
    assert(!b2.b2ParticleGroup_IsValid(waterB));
    assert.equal(b2.b2ParticleGroup_GetParticleCount(waterA), countA + countB);
    assert.equal(b2.b2ParticleSystem_GetParticleGroupCount(systemId), groupsBefore - 1);
    const ids = b2.b2ParticleSystem_GetParticleGroups(systemId, 16);
    assert.equal(ids.length, groupsBefore - 1);
    assert(ids.some((id) => b2.B2_ID_EQUALS(id, waterA)));

    // split: two separate clusters of explicit positions become two groups
    const points = [];
    for (const cx of [-2, 2]) {
      for (let i = 0; i < 3; ++i) for (let j = 0; j < 3; ++j) points.push({ x: cx + 0.075 * i, y: 0.075 * j });
    }
    const clusterDef = b2.b2DefaultParticleGroupDef();
    clusterDef.SetPositions(points);
    assert.equal(clusterDef.positionCount, 18);
    clusterDef.position.Set(0, 5);
    clusterDef.flags = b2_springParticle;
    const clustersId = b2.b2CreateParticleGroup(systemId, clusterDef);
    clusterDef.delete();
    assert.equal(b2.b2ParticleGroup_GetParticleCount(clustersId), 18);
    const groupCount = b2.b2ParticleSystem_GetParticleGroupCount(systemId);
    b2.b2SplitParticleGroup(clustersId);
    assert.equal(b2.b2ParticleSystem_GetParticleGroupCount(systemId), groupCount + 1);
    assert.equal(b2.b2ParticleGroup_GetParticleCount(clustersId), 9);

    // positions as interleaved numbers in a Float32Array
    const lineDef = b2.b2DefaultParticleGroupDef();
    lineDef.SetPositions(new Float32Array([0, 3, 0.1, 3, 0.2, 3]));
    assert.deepEqual(lineDef.GetPositions(), [{ x: 0, y: 3 }, { x: 0.10000000149011612, y: 3 }, { x: 0.20000000298023224, y: 3 }]);
    const lineId = b2.b2CreateParticleGroup(systemId, lineDef);
    lineDef.delete();
    assert.equal(b2.b2ParticleGroup_GetParticleCount(lineId), 3);

    // destroy the particles inside a shape (removed in the next step)
    const total = b2.b2ParticleSystem_GetParticleCount(systemId);
    const circle = b2.b2MakeProxy(b2.b2Vec2_zero, 1, 0.2);
    const xf = new b2.b2Transform();
    xf.p.Set(0.1, 3);
    xf.q = b2.b2Rot_identity;
    const destroyed = b2.b2ParticleSystem_DestroyParticlesInShape(systemId, circle, xf);
    assert.equal(destroyed, 3);
    b2.b2World_Step(worldId, timeStep, subStepCount);
    assert.equal(b2.b2ParticleSystem_GetParticleCount(systemId), total - destroyed);
    assert(!b2.b2ParticleGroup_IsValid(lineId), 'an emptied group is destroyed');
    circle.delete();
    xf.delete();

    // the handle survived all of that
    const index2 = b2.b2ParticleSystem_GetParticleIndex(systemId, handle);
    assert.equal(b2.b2ParticleSystem_GetParticleUserData(systemId)[index2], 4242);
    b2.b2ParticleGroup_DestroyParticles(rigidId);
    b2.b2World_Step(worldId, timeStep, subStepCount);
    assert.equal(b2.b2ParticleSystem_GetParticleIndex(systemId, handle), -1, 'handles of destroyed particles map to -1');
    b2.b2ParticleSystem_ReleaseParticleHandle(systemId, handle);

    b2.b2DestroyWorld(worldId);
    console.log(`👍 ${label} particles: rigid and elastic groups, handles, user data, join, split, destroy in shape`);
  })();

  // Queries, ray casts and lifetimes
  (() => {
    const worldId = b2.b2CreateWorld(b2.b2DefaultWorldDef());
    createContainer(b2, worldId, 2, 4);
    const systemId = createSystem(b2, worldId, 0.05);
    createBoxGroup(b2, systemId, 0, 1, 1, 0.5, b2_waterParticle);
    b2.b2World_Step(worldId, timeStep, subStepCount);

    const aabb = new b2.b2AABB();
    aabb.lowerBound.Set(-0.5, 0.25);
    aabb.upperBound.Set(0.5, 0.75);
    const found = new Set();
    b2.b2ParticleSystem_OverlapAABB(systemId, aabb, (index) => { found.add(index); return true; });
    const positions = b2.b2ParticleSystem_GetPositions(systemId);
    let expected = 0;
    for (let i = 0; i < positions.length; i += 2) {
      if (positions[i] > -0.5 && positions[i] < 0.5 && positions[i + 1] > 0.25 && positions[i + 1] < 0.75) expected++;
    }
    assert(expected > 0);
    assert.equal(found.size, expected);
    let stopped = 0;
    b2.b2ParticleSystem_OverlapAABB(systemId, aabb, () => { stopped++; return false; });
    assert.equal(stopped, 1);
    aabb.delete();

    const proxy = b2.b2MakeProxy(b2.b2Vec2_zero, 1, 0.3);
    const xf = new b2.b2Transform();
    xf.p.Set(0, 1);
    xf.q = b2.b2Rot_identity;
    let inCircle = 0;
    b2.b2ParticleSystem_OverlapShape(systemId, proxy, xf, (index) => {
      const x = positions[2 * index];
      const y = positions[2 * index + 1];
      assert(Math.hypot(x, y - 1) <= 0.3 + 1e-5);
      inCircle++;
      return true;
    });
    assert(inCircle > 0);
    proxy.delete();
    xf.delete();

    // the closest hit of a ray from the left wall into the pool
    const origin = new b2.b2Vec2(-1.9, 0.5);
    const translation = new b2.b2Vec2(3.8, 0);
    let closest = null;
    b2.b2ParticleSystem_CastRay(systemId, origin, translation, (index, point, normal, fraction) => {
      assert(typeof point.x === 'number' && typeof normal.y === 'number');
      closest = { index, point, fraction };
      return fraction;
    });
    assert(closest !== null && closest.fraction > 0 && closest.fraction < 1);
    let hits = 0;
    b2.b2ParticleSystem_CastRay(systemId, origin, translation, () => { hits++; return 1; });
    assert(hits > 1);
    origin.delete();
    translation.delete();

    // lifetimes
    const lifetimeSystemId = createSystem(b2, worldId, 0.05, (def) => { def.gravityScale = 0; });
    const particleDef = b2.b2DefaultParticleDef();
    particleDef.lifetime = 0.5;
    particleDef.position.Set(0, 3);
    const first = b2.b2ParticleSystem_CreateParticle(lifetimeSystemId, particleDef);
    assert.equal(first, 0);
    particleDef.lifetime = 0;
    particleDef.position.Set(0.5, 3);
    b2.b2ParticleSystem_CreateParticle(lifetimeSystemId, particleDef);
    particleDef.delete();
    const lifetime = b2.b2ParticleSystem_GetParticleLifetime(lifetimeSystemId, first);
    assert(Math.abs(lifetime - 0.5) < 0.05, `lifetime ${lifetime}`);
    const expirations = b2.b2ParticleSystem_GetExpirationTimes(lifetimeSystemId);
    assert.equal(expirations.length, 2);
    assert(expirations[0] > 0 && expirations[1] <= 0);
    assert(Math.abs(b2.b2ParticleSystem_ExpirationTimeToLifetime(lifetimeSystemId, expirations[0]) - lifetime) < 1e-4);
    for (let i = 0; i < 40; ++i) b2.b2World_Step(worldId, timeStep, subStepCount);
    assert.equal(b2.b2ParticleSystem_GetParticleCount(lifetimeSystemId), 1, 'the particle with a lifetime expired');

    // destruction by age at the maximum count (set the maximum before the buffers are allocated: as in
    // LiquidFun it limits the buffer capacity)
    const fullSystemId = createSystem(b2, worldId, 0.05, (def) => { def.maxCount = 10; def.destroyByAge = true; });
    assert(b2.b2ParticleSystem_GetDestructionByAge(fullSystemId));
    assert.equal(b2.b2ParticleSystem_GetMaxParticleCount(fullSystemId), 10);
    const def = b2.b2DefaultParticleDef();
    for (let i = 0; i < 25; ++i) {
      def.position.Set(-1 + 0.15 * i, 2);
      def.userData = i + 1;
      assert(b2.b2ParticleSystem_CreateParticle(fullSystemId, def) >= 0);
    }
    def.delete();
    assert.equal(b2.b2ParticleSystem_GetParticleCount(fullSystemId), 10);
    const userData = [...b2.b2ParticleSystem_GetParticleUserData(fullSystemId)].sort((a, b) => a - b);
    assert.deepEqual(userData, [16, 17, 18, 19, 20, 21, 22, 23, 24, 25], 'the newest particles survive');

    b2.b2DestroyWorld(worldId);
    console.log(`👍 ${label} particles: AABB and shape queries, ray cast, lifetimes, destruction by age`);
  })();

  // The class API
  (() => {
    const world = new b2.World(b2.b2DefaultWorldDef());
    const systemDef = b2.b2DefaultParticleSystemDef();
    systemDef.radius = 0.1;
    systemDef.userData = 9;
    const system = world.CreateParticleSystem(systemDef);
    systemDef.delete();
    assert(system.IsValid());
    assert.equal(system.GetUserData(), 9);
    assert.equal(system.GetWorld().index1, world.GetPointer());
    const groupDef = b2.b2DefaultParticleGroupDef();
    const proxy = b2.b2MakeProxy(b2.b2Vec2_zero, 1, 0.5);
    groupDef.shape = proxy;
    const group = system.CreateParticleGroup(groupDef);
    const other = system.CreateParticleGroup(groupDef);
    groupDef.delete();
    proxy.delete();
    const count = group.GetParticleCount();
    assert(count > 0);
    assert.equal(system.GetPositions().length, 4 * count);
    assert(b2.B2_ID_EQUALS(group.GetParticleSystem(), system.GetId()));
    const packed = b2.b2StoreParticleGroupId(group.GetId());
    assert.equal(typeof packed, 'bigint');
    assert(b2.B2_ID_EQUALS(b2.b2LoadParticleGroupId(packed), group.GetId()));
    assert(b2.B2_ID_EQUALS(b2.b2LoadParticleSystemId(b2.b2StoreParticleSystemId(system.GetId())), system.GetId()));
    group.Join(other);
    assert(!other.IsValid());
    other.delete(); // safe: Box2D already destroyed it
    assert.equal(group.GetParticleCount(), 2 * count);
    world.Step(timeStep, subStepCount);
    let n = 0;
    const box = new b2.b2AABB();
    box.lowerBound.Set(-10, -10);
    box.upperBound.Set(10, 10);
    system.OverlapAABB(box, () => { n++; return true; });
    box.delete();
    assert.equal(n, 2 * count);
    group.delete(); // owning: destroys the group and its particles
    world.Step(timeStep, subStepCount);
    assert.equal(system.GetParticleCount(), 0);
    world.Destroy();
    assert(!system.IsValid());
    system.delete(); // safe: destroyed with the world
    console.log(`👍 ${label} particles: class API`);
  })();
};

runParticleTests(box2d, 'deluxe');
runParticleTests(compat, 'compat');


// Particles: identical results with the enkiTS task system, single threaded, with the pull model and
// in the compat build (no SIMD)
(() => {
  const steps = 120;
  const build = (b2, createWorld) => {
    const worldId = createWorld();
    createContainer(b2, worldId, 2, 4);
    const systemId = createSystem(b2, worldId, 0.04);
    createBoxGroup(b2, systemId, -1.2, 1.3, 0.75, 1.25, b2.b2ParticleFlag.b2_waterParticle);
    createBoxGroup(b2, systemId, 1, 2, 0.3, 0.3, b2.b2ParticleFlag.b2_elasticParticle);
    createDynamicBox(b2, worldId, 1, 3.5, 0.3, 0.2, 0.5);
    return { worldId, systemId };
  };
  const result = (b2, { worldId, systemId }) => ({
    positions: hashBytes(b2.b2ParticleSystem_GetPositions(systemId)),
    velocities: hashBytes(b2.b2ParticleSystem_GetVelocities(systemId)),
    bodies: b2.b2World_GetStateHash(worldId),
    count: b2.b2ParticleSystem_GetParticleCount(systemId),
  });

  const single = build(box2d, () => box2d.b2CreateWorld(box2d.b2DefaultWorldDef()));
  for (let i = 0; i < steps; ++i) box2d.b2World_Step(single.worldId, timeStep, subStepCount);

  const taskSystem = new box2d.TaskSystem(3);
  const threaded = build(box2d, () => box2d.b2CreateThreadedWorld(box2d.b2DefaultWorldDef(), taskSystem));
  let particleTasks = 0;
  for (let i = 0; i < steps; ++i) {
    box2d.b2World_Step(threaded.worldId, timeStep, subStepCount);
    particleTasks = Math.max(particleTasks, taskSystem.GetActiveTaskCount());
    taskSystem.ClearTasks();
  }
  assert.equal(box2d.b2World_GetWorkerCount(threaded.worldId), 3);

  const pull = build(box2d, () => box2d.b2CreateWorld(box2d.b2DefaultWorldDef()));
  const taskTypes = new Set();
  for (let i = 0; i < steps; ++i) {
    for (let batch = box2d.b2World_BeginStep(pull.worldId, timeStep, subStepCount); batch.count > 0; batch = box2d.b2World_ContinueStep(pull.worldId)) {
      for (let t = 0; t < batch.count; ++t) taskTypes.add(batch.GetTaskType(t).value);
      batch.RunAll();
      batch.delete();
    }
  }
  assert(taskTypes.has(box2d.b2TaskType.b2_taskParticles.value), 'the particle step runs as b2_taskParticles tasks');

  const compatWorld = build(compat, () => compat.b2CreateWorld(compat.b2DefaultWorldDef()));
  for (let i = 0; i < steps; ++i) compat.b2World_Step(compatWorld.worldId, timeStep, subStepCount);

  const expected = result(box2d, single);
  assert.deepEqual(result(box2d, threaded), expected, 'threaded and single threaded particles differ');
  assert.deepEqual(result(box2d, pull), expected, 'pull model and push model particles differ');
  // Box2D is deterministic across platforms, and the particle SIMD paths match the scalar ones
  assert.deepEqual(result(compat, compatWorld), expected, 'the compat build (no SIMD) differs');

  // the threaded world really ran the particle step on the workers
  assert(particleTasks > 0);

  for (const { worldId } of [single, threaded, pull]) box2d.b2DestroyWorld(worldId);
  compat.b2DestroyWorld(compatWorld.worldId);
  taskSystem.delete();
  console.log(`👍 particles: identical positions with 3 enkiTS workers, single threaded, pull model and the compat build (hash ${expected.positions.toString(16)})`);
})();

// Gum (breakable, plastic, re-forming bonds) and adhesion to bodies
const runGumTests = (b2, label) => {
  const { b2_gumParticle, b2_adhesiveParticle, b2_waterParticle } = b2.b2ParticleFlag;
  assert.equal(b2_gumParticle, 1 << 18);
  assert.equal(b2_adhesiveParticle, 1 << 19);

  const def = b2.b2DefaultParticleSystemDef();
  assert.equal(def.gumStrength, Math.fround(0.25));
  assert.equal(def.gumMaxBonds, 8);
  assert.equal(def.adhesionStrength, 200);
  assert(def.gumBreakStretch > 1 && def.gumPlasticity > 0 && def.gumBondDistance > 1);
  def.delete();

  // A gum + adhesive blob under the ceiling of a box hangs; pulled hard it peels off
  const worldId = b2.b2CreateWorld(b2.b2DefaultWorldDef());
  createContainer(b2, worldId, 1, 2);
  const radius = 0.05;
  const systemId = createSystem(b2, worldId, radius, (d) => { d.gumPlasticity = 2.5; });
  assert.equal(b2.b2ParticleSystem_GetGumPlasticity(systemId), 2.5);
  const blobId = createBoxGroup(b2, systemId, 0, 1.81, 0.25, 0.15, b2_gumParticle | b2_adhesiveParticle);
  createBoxGroup(b2, systemId, 0, 0.3, 0.3, 0.2, b2_waterParticle);
  const gumCount = b2.b2ParticleGroup_GetParticleCount(blobId);

  // Pre-bonded at creation: a zero copy view of 5 words per bond (indexA, indexB, flags, strength, rest)
  const checkBonds = () => {
    const bondCount = b2.b2ParticleSystem_GetGumBondCount(systemId);
    const bonds = b2.b2ParticleSystem_GetGumBonds(systemId);
    assert.equal(bonds.length, b2.B2_PARTICLE_PAIR_WORDS * bondCount);
    const floats = new Float32Array(bonds.buffer, bonds.byteOffset, bonds.length);
    const count = b2.b2ParticleSystem_GetParticleCount(systemId);
    for (let k = 0; k < bondCount; ++k) {
      const a = bonds[5 * k], b = bonds[5 * k + 1];
      assert(0 <= a && a < b && b < count, `bond ${k} endpoints ${a} ${b}`);
      assert(bonds[5 * k + 2] & b2_gumParticle);
      const rest = floats[5 * k + 4];
      assert(rest >= 0.5 * 2 * radius * 0.999 && rest <= 1.5 * 2 * radius * 1.001, `rest length ${rest}`);
    }
    return bondCount;
  };
  const initialBonds = checkBonds();
  assert(initialBonds > 2 * gumCount, `expected the lattice neighbours to bond: ${initialBonds} bonds, ${gumCount} particles`);
  const first = b2.b2ParticleSystem_GetGumBond(systemId, 0);
  assert(first.indexA < first.indexB && first.distance > 0);
  assert.equal(b2.b2ParticleSystem_GetGumBond(systemId, initialBonds), null);

  for (let i = 0; i < 120; ++i) b2.b2World_Step(worldId, timeStep, subStepCount);
  const hangY = b2.b2ParticleGroup_GetCenter(blobId).y;
  assert(hangY > 1.5, `the gum blob should hang from the ceiling, center at ${hangY}`);
  assert(checkBonds() > 0);

  // the offsets helper reports the same buffer
  const offsetsPtr = b2._malloc(4 * b2.b2ParticleBufferSlot.slotCount);
  b2.b2ParticleSystem_GetBufferOffsets(systemId, offsetsPtr, 0);
  const offsets = new Int32Array(b2.HEAPU8.buffer, offsetsPtr, b2.b2ParticleBufferSlot.slotCount);
  const view = b2.b2ParticleSystem_GetGumBonds(systemId);
  assert.equal(offsets[b2.b2ParticleBufferSlot.gumBondCount], b2.b2ParticleSystem_GetGumBondCount(systemId));
  assert.equal(offsets[b2.b2ParticleBufferSlot.gumBonds], view.byteOffset);
  b2._free(offsetsPtr);

  // 7 g extra pull peels it off (7 particles touch, 35 hang)
  for (let i = 0; i < 60; ++i) {
    const mass = b2.b2ParticleGroup_GetMass(blobId);
    const force = new b2.b2Vec2(0, -60 * mass);
    b2.b2ParticleGroup_ApplyForce(blobId, force);
    force.delete();
    b2.b2World_Step(worldId, timeStep, subStepCount);
  }
  const peelY = b2.b2ParticleGroup_GetCenter(blobId).y;
  assert(peelY < 1.0, `pulled hard, the blob should peel off: center at ${peelY}`);

  // setters and the class API
  b2.b2ParticleSystem_SetGumMaxBonds(systemId, 100);
  assert.equal(b2.b2ParticleSystem_GetGumMaxBonds(systemId), 16);
  b2.b2ParticleSystem_SetAdhesionStrength(systemId, 50);
  assert.equal(b2.b2ParticleSystem_GetAdhesionStrength(systemId), 50);
  b2.b2DestroyWorld(worldId);

  const world = new b2.World(b2.b2DefaultWorldDef());
  const systemDef = b2.b2DefaultParticleSystemDef();
  systemDef.radius = 0.05;
  systemDef.gumBreakStretch = 3;
  const system = world.CreateParticleSystem(systemDef);
  systemDef.delete();
  assert.equal(system.GetGumBreakStretch(), 3);
  system.SetGumStrength(0.3);
  assert.equal(system.GetGumStrength(), Math.fround(0.3));
  createBoxGroup(b2, system.GetId(), 0, 0, 0.2, 0.2, b2_gumParticle);
  assert(system.GetGumBondCount() > 0);
  assert.equal(system.GetGumBonds().length, 5 * system.GetGumBondCount());
  assert(system.GetGumBond(0).indexA >= 0);
  world.Destroy();
  system.delete();
  console.log(`👍 ${label} gum: ${initialBonds} bonds at creation, the blob hangs at y = ${hangY.toFixed(3)} and peels off when pulled (${peelY.toFixed(2)}), bond views and class API`);
};

runGumTests(box2d, 'deluxe');
runGumTests(compat, 'compat');

// Gum and adhesion: identical results with the enkiTS task system, single threaded, the pull model and
// the compat build
(() => {
  const steps = 150;
  const { b2_gumParticle, b2_adhesiveParticle, b2_viscousParticle, b2_waterParticle } = box2d.b2ParticleFlag;
  const build = (b2, createWorld) => {
    const worldId = createWorld();
    createContainer(b2, worldId, 2, 3);
    const systemId = createSystem(b2, worldId, 0.03);
    createBoxGroup(b2, systemId, -1, 2.7, 0.6, 0.25, b2_gumParticle | b2_adhesiveParticle, 0, (d) => d.linearVelocity.Set(0, 2));
    createBoxGroup(b2, systemId, 0.5, 0.2, 0.8, 0.2, b2_gumParticle | b2_adhesiveParticle);
    createBoxGroup(b2, systemId, 1.5, 1.5, 0.3, 0.6, b2_adhesiveParticle | b2_viscousParticle, 0, (d) => d.linearVelocity.Set(3, 0));
    createBoxGroup(b2, systemId, -1.2, 0.5, 0.5, 0.5, b2_waterParticle);
    createDynamicBox(b2, worldId, 0.5, 1.2, 0.3, 0.2, 2);
    return { worldId, systemId };
  };
  const result = (b2, { worldId, systemId }) => ({
    positions: hashBytes(b2.b2ParticleSystem_GetPositions(systemId)),
    velocities: hashBytes(b2.b2ParticleSystem_GetVelocities(systemId)),
    bonds: hashBytes(b2.b2ParticleSystem_GetGumBonds(systemId)),
    bondCount: b2.b2ParticleSystem_GetGumBondCount(systemId),
    bodies: b2.b2World_GetStateHash(worldId),
  });

  const single = build(box2d, () => box2d.b2CreateWorld(box2d.b2DefaultWorldDef()));
  for (let i = 0; i < steps; ++i) box2d.b2World_Step(single.worldId, timeStep, subStepCount);

  const taskSystem = new box2d.TaskSystem(3);
  const threaded = build(box2d, () => box2d.b2CreateThreadedWorld(box2d.b2DefaultWorldDef(), taskSystem));
  for (let i = 0; i < steps; ++i) {
    box2d.b2World_Step(threaded.worldId, timeStep, subStepCount);
    taskSystem.ClearTasks();
  }

  const pull = build(box2d, () => box2d.b2CreateWorld(box2d.b2DefaultWorldDef()));
  for (let i = 0; i < steps; ++i) {
    for (let batch = box2d.b2World_BeginStep(pull.worldId, timeStep, subStepCount); batch.count > 0; batch = box2d.b2World_ContinueStep(pull.worldId)) {
      batch.RunAll();
      batch.delete();
    }
  }

  const compatWorld = build(compat, () => compat.b2CreateWorld(compat.b2DefaultWorldDef()));
  for (let i = 0; i < steps; ++i) compat.b2World_Step(compatWorld.worldId, timeStep, subStepCount);

  const expected = result(box2d, single);
  assert(expected.bondCount > 500, `expected gum bonds, got ${expected.bondCount}`);
  assert.deepEqual(result(box2d, threaded), expected, 'threaded and single threaded gum differ');
  assert.deepEqual(result(box2d, pull), expected, 'pull model and push model gum differ');
  assert.deepEqual(result(compat, compatWorld), expected, 'the compat build (no SIMD) gum differs');

  for (const { worldId } of [single, threaded, pull]) box2d.b2DestroyWorld(worldId);
  compat.b2DestroyWorld(compatWorld.worldId);
  taskSystem.delete();
  console.log(`👍 gum and adhesion: identical with 3 enkiTS workers, single threaded, pull model and the compat build (hash ${expected.positions.toString(16)}, ${expected.bondCount} bonds)`);
})();

// Zero-garbage helpers against their allocating equivalents (allocation is measured by alloc.mjs)
testHotPaths(box2d, 'deluxe');
{
  const { default: CompatFactory } = await import('../build/dist/es/entry-compat.mjs');
  testHotPaths(await CompatFactory(), 'compat');
}
testParticleHotPaths(box2d, 'deluxe');
testParticleHotPaths(compat, 'compat');
