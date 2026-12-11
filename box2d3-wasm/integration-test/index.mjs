import { strict as assert } from 'assert';
import Box2DFactory from '../build/dist/es/entry.mjs'
import { testHotPaths } from './hotpaths.mjs';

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

// Zero-garbage helpers against their allocating equivalents (allocation is measured by alloc.mjs)
testHotPaths(box2d, 'deluxe');
{
  const { default: CompatFactory } = await import('../build/dist/es/entry-compat.mjs');
  testHotPaths(await CompatFactory(), 'compat');
}
