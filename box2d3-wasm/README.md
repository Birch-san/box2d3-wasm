# liquidfun3-wasm

[Box2D v3][] ported to the web via [wasm][], with a particle system: [LiquidFun][] re-imagined for Box2D v3 (fluids, soft bodies, powders, gum and mud).

## liquidfun3-wasm and box2d3-wasm

liquidfun3-wasm is [box2d3-wasm](https://www.npmjs.com/package/box2d3-wasm) plus particles. Both are built from [Birch-san/box2d3-wasm](https://github.com/Birch-san/box2d3-wasm): box2d3-wasm from the `main` branch, liquidfun3-wasm from the `liquidfun` branch, which is `main` with the particle system merged on top (main is merged into liquidfun, never the reverse). The Box2D fork behind it follows the same pattern: its `liquidfun-v3` branch is its `wasm-main` branch plus the particle system.

- **Same API, more of it.** Everything in box2d3-wasm is here with the same names, exports (`.`, `./double`, `./compat`, `./deluxe`, `./utils/*`) and TypeScript declarations. liquidfun3-wasm adds the particle functions and classes (`b2CreateParticleSystem`, `b2ParticleSystem_*`, `b2ParticleGroup_*`, ...), particle debug drawing and the particle zero-garbage helpers. Code written for box2d3-wasm runs unchanged after switching the import.
- **Versions are independent.** liquidfun3-wasm has its own version line, starting at 0.1.0; its version numbers say nothing about box2d3-wasm's. A box2d3-wasm release usually ships first, and a liquidfun3-wasm release follows when convenient with everything box2d3-wasm had at that point. The release notes of each liquidfun3-wasm version name the box2d3-wasm version it includes. Git tags: `liquidfun3-wasm-v<version>` (box2d3-wasm uses `v<version>`).
- Everything below that names `box2d3-wasm` applies to this package; import from `liquidfun3-wasm` instead.

```bash
npm i --save liquidfun3-wasm
```

```js
import Box2DFactory from 'liquidfun3-wasm';           // deluxe (SIMD, threads) when possible, else compat
// or 'liquidfun3-wasm/compat', 'liquidfun3-wasm/deluxe', 'liquidfun3-wasm/double' (large worlds)
const box2d = await Box2DFactory();
```

### Particle quick start

```js
const { b2ParticleFlag } = box2d;
const worldId = box2d.b2CreateWorld(box2d.b2DefaultWorldDef());

const systemDef = box2d.b2DefaultParticleSystemDef();
systemDef.radius = 0.05;
const systemId = box2d.b2CreateParticleSystem(worldId, systemDef);
systemDef.delete();

// a block of water: fill a polygon with particles
const groupDef = box2d.b2DefaultParticleGroupDef();
const box = box2d.b2MakeBox(1, 1);
const proxy = box2d.b2MakePolygonProxy(box);
groupDef.shape = proxy;
groupDef.position.Set(0, 4);
groupDef.flags = b2ParticleFlag.b2_waterParticle;
box2d.b2CreateParticleGroup(systemId, groupDef);

// a blob of chewing gum: bonds that stretch, snap and re-form, and that stick to shapes
groupDef.position.Set(3, 4);
groupDef.flags = b2ParticleFlag.b2_gumParticle | b2ParticleFlag.b2_adhesiveParticle;
groupDef.color.Set(255, 120, 200, 255);
box2d.b2CreateParticleGroup(systemId, groupDef);
groupDef.delete();
proxy.delete();
box.delete();

// every frame
box2d.b2World_Step(worldId, 1 / 60, 4);
const positions = box2d.b2ParticleSystem_GetPositions(systemId); // zero copy Float32Array [x0, y0, x1, y1, ...]
const bonds = box2d.b2ParticleSystem_GetGumBonds(systemId);      // Int32Array, B2_PARTICLE_PAIR_WORDS per bond
for (let k = 0; k < bonds.length; k += box2d.B2_PARTICLE_PAIR_WORDS) {
  const a = bonds[k], b = bonds[k + 1]; // particle indices: draw a line from a to b
}
```

Fetch the views again after every step (particles are re-sorted, and the buffers can move). See [Particles (LiquidFun)](#particles-liquidfun) for the rules, gum and mud tuning, threads and determinism, and [Zero-garbage hot paths](#zero-garbage-hot-paths) for `b2ParticleSystem_GetBufferOffsets`, which replaces the view getters in per frame code.

## Online Demos
- [box2d v3 samples](https://birch-san.github.io/box2d3-wasm/demo/samples)
- [pyramid drop demo](https://birch-san.github.io/box2d3-wasm/demo/modern/?threading=1&pyramidHeight=100&hd=0)
*You can change the size of the pyramid by editing the "pyramidHeight" URL parameter. Set it to 101 for a pyramid with 5,050 boxes!*

## Usage

### Web Usage

See the [pyramid drop demo code](demo/modern/demo.js) for an example of how to use box2d3-wasm in a Web browser. You'll need to serve the assets correctly in order to access performance features such as threading. See the [Serving Requirements](#serving-requirements) section below.

### NodeJS Usage

See the [integration test code](integration-test/index.mjs) for an example of how to use box2d3-wasm via NodeJS. There'll be no graphics; you probably only want the NodeJS approach if you're building server-side physics or you intend to build your own native GUI.

### Available on npm

Install as an [npm package](https://www.npmjs.com/package/liquidfun3-wasm):

```bash
npm i --save liquidfun3-wasm
```

### Choosing a build

The default import uses `deluxe` (SIMD and threads) when SIMD is available and the page is cross-origin isolated (or under Node.js). Otherwise it uses `compat`. To choose explicitly:

```js
import Box2DFactory from 'liquidfun3-wasm/compat'; // no SIMD, threads or cross-origin isolation required
// or: import Box2DFactory from 'liquidfun3-wasm/deluxe';
```

Importing `compat` directly keeps the threaded build and its worker out of your bundle. Both imports expose the same single precision API, including the `b2Pos` aliases.

### Memory ownership

Constructors and functions returning class values, such as `b2Body_GetPosition` and `b2Joint_GetLocalFrameA/B`, create owned wasm objects. Call `.delete()` when finished with them. IDs are plain JavaScript objects and need no deletion.

Plain JavaScript results can contain owned class values: `b2World_CollideMover`'s `result.plane` and `result.point` each need `.delete()`.

Reference properties such as `jointDef.base`, `worldDef.gravity`, `bodyDef.position` and `transform.p/q` are borrowed views into their parent. **Do not call `.delete()` on these views.** Delete the parent once; its views then become invalid.

```js
const def = box2d.b2DefaultRevoluteJointDef();
def.base.bodyIdA = bodyA; // base is a borrowed view
def.base.bodyIdB = bodyB;
const jointId = box2d.b2CreateRevoluteJoint(worldId, def);
def.delete();
```

### IDs and user data

Treat IDs as opaque handles. A world's `index1` is one-based, while an object's `world0` is zero-based; use `b2Shape_GetWorld`, `b2Body_GetWorld` or `b2Joint_GetWorld` to retrieve the owning world.

Bodies, shapes and joints expose `SetUserData`/`GetUserData` through the C-style functions, for example `b2Body_SetUserData(bodyId, id)`. Store an integer from `0` to `2^32 - 1` (`0` means no user data), and keep the corresponding JavaScript object in your own lookup table.

### Large worlds (double precision)

Box2D normally stores positions in single precision, which is fine within a few kilometres of the origin. For larger worlds, import the double precision build instead. It is Box2D's large world mode: positions (`b2Pos`) and body transforms (`b2WorldTransform`) are doubles, so a body 10,000 km from the origin simulates like one at the origin.

```js
import Box2DFactory from 'liquidfun3-wasm/double';

const box2d = await Box2DFactory();
const { b2Pos, b2DefaultBodyDef, b2OffsetPos, b2Vec2 } = box2d;

const bodyDef = b2DefaultBodyDef();
bodyDef.position = new b2Pos(10.0e6, 0.0);
// local offsets stay b2Vec2
const pivot = b2OffsetPos(bodyDef.position, new b2Vec2(0.0, 2.0));
```

In the double precision build, world positions must be `b2Pos` objects (and world transforms `b2WorldTransform`); local vectors stay `b2Vec2`. The single precision build exposes `b2Pos`, `b2WorldTransform` and `b2WorldCastOutput` as aliases of `b2Vec2`, `b2Transform` and `b2CastOutput`, so code written with `b2Pos` runs on both builds. See [integration-test/double.mjs](integration-test/double.mjs).

The debug draw command buffer emits positions relative to an origin you set with `SetOrigin(x, y)` (the demo renderer uses the camera center), so drawing stays precise far from the world origin.

### Particles (LiquidFun)

The Box2D fork adds a particle system for fluids, soft bodies and powders: a re-imagining of Google's [LiquidFun](https://google.github.io/liquidfun/) for Box2D v3 (see `box2d/include/box2d/particle.h` and `box2d/docs/particles_design.md`). The API follows Box2D's conventions: `b2CreateParticleSystem`, `b2ParticleSystem_*`, `b2CreateParticleGroup`, `b2ParticleGroup_*`, definitions from `b2Default*Def()`. There is also a class API (`world.CreateParticleSystem(def)`, `system.CreateParticleGroup(def)`). See the particle samples ([demo/samples/categories/particles](../demo/samples/categories/particles)) and [integration-test/index.mjs](integration-test/index.mjs).

```js
const { b2ParticleFlag, b2ParticleGroupFlag } = box2d;

const systemDef = box2d.b2DefaultParticleSystemDef();
systemDef.radius = 0.04;
const systemId = box2d.b2CreateParticleSystem(worldId, systemDef);
systemDef.delete();

const groupDef = box2d.b2DefaultParticleGroupDef();
const box = box2d.b2MakeBox(0.75, 1.25);
const proxy = box2d.b2MakePolygonProxy(box); // or b2MakeProxy(center, 1, radius) for a circle
groupDef.shape = proxy;
groupDef.position.Set(-1.2, 1.3);
groupDef.flags = b2ParticleFlag.b2_waterParticle; // flags are plain numbers: combine them with |
groupDef.color.Set(40, 120, 255, 255);
const groupId = box2d.b2CreateParticleGroup(systemId, groupDef);
groupDef.delete();
proxy.delete();
box.delete();

// every frame
box2d.b2World_Step(worldId, 1 / 60, 4);
const positions = box2d.b2ParticleSystem_GetPositions(systemId); // Float32Array [x0, y0, x1, y1, ...]
const colors = box2d.b2ParticleSystem_GetColors(systemId);       // Uint8Array [r0, g0, b0, a0, ...]
gl.bufferSubData(gl.ARRAY_BUFFER, 0, positions);                 // no copy on the JS side
```

`b2ParticleGroupDef.shape` is the convex region to fill (one point with a radius is a circle, two points with a radius a capsule, three or more points a polygon; `b2ShapeProxy_SetPoints(proxy, points)` sets the points from JS). `groupDef.SetPositions(points)` adds particles at explicit positions, from an array of `{x, y}` or a `Float32Array` of interleaved x, y (the points are copied into the definition).

**Buffer views are zero copy.** `b2ParticleSystem_GetPositions`, `GetVelocities`, `GetMutablePositions`, `GetMutableVelocities` (`Float32Array`, 2 numbers per particle), `GetColors` (`Uint8Array`, 4 per particle), `GetFlags` and `GetParticleUserData` (`Uint32Array`), `GetWeights` (`Float32Array`), `GetGroupIndices`, `GetExpirationTimes` and `GetIndicesByExpirationTime` (`Int32Array`) return typed arrays that alias wasm memory, sized to the particle count. Reading them costs nothing, and writing to the mutable ones (and to colors and user data) changes the simulation directly. They come with rules:

- **Fetch the views again every frame.** A view is invalidated by `b2World_Step` (particles are re-sorted spatially every step, so the same index refers to a different particle and the buffers may be reallocated), by creating or destroying particles or groups, and by wasm heap growth.
- **Heap growth.** Any allocation inside the module can grow the heap. When memory is not shared (the `compat` build), growth detaches the old `ArrayBuffer`: old views become empty (`length` 0). In the threaded `deluxe` build memory is a `SharedArrayBuffer`: old views keep their length but stay on the old, smaller buffer object, so they no longer track the module's memory. Embind creates every view over the current buffer (it refreshes the heap views first, as the rest of the bindings do), so a freshly fetched view is always valid.
- **Shared memory.** In `deluxe` the views are backed by a `SharedArrayBuffer`. Web APIs that do not accept shared memory reject them (in Chromium: `TextDecoder.decode`, the `ImageData` constructor and `Blob`): copy with `view.slice()` first, which returns a non-shared copy that also survives the next step. WebGL `bufferData`/`bufferSubData` (WebGL 1 and 2) accept the shared views directly.
- `GetMutablePositions`/`GetMutableVelocities` invalidate the cached group aggregates (and the query index for positions), so use `GetPositions`/`GetVelocities` for reading.

**Contacts, pairs and triads** are returned as `Int32Array` views with a fixed number of 32 bit words per element (`B2_PARTICLE_CONTACT_WORDS` = 6: `indexA, indexB, flags, weight, normal.x, normal.y`; `B2_PARTICLE_BODY_CONTACT_WORDS` = 7: `particleIndex, shapeId.index1, shapeId.world0 | shapeId.generation << 16, weight, normal.x, normal.y, mass`; `B2_PARTICLE_PAIR_WORDS` = 5; `B2_PARTICLE_TRIAD_WORDS` = 15, see the TypeScript declarations). Read the float fields through `new Float32Array(view.buffer, view.byteOffset, view.length)`. `b2ParticleSystem_GetContact(systemId, i)` (and `GetBodyContact`, `GetPair`, `GetTriad`) return a plain object copy of one element.

**Particle identity.** Particle indices are only valid until the next step or particle creation/destruction. Destroyed particles stay in the buffers, flagged `b2_zombieParticle`, until the next step removes them. To follow a particle, use a handle (`b2ParticleSystem_GetParticleHandle(systemId, index)`, then `b2ParticleSystem_GetParticleIndex(systemId, handle)` after each step; it returns -1 once the particle is gone; release it with `b2ParticleSystem_ReleaseParticleHandle`) or per particle user data (`b2ParticleDef.userData` or the `GetParticleUserData` view), which travels with the particle through the re-sorting. Group ids (`b2ParticleGroupId`) are stable.

**No callbacks during the step.** LiquidFun's contact listener and filter callbacks for particles and its destruction listener are not ported. Read the contact arrays (`b2ParticleSystem_GetContacts`, `GetBodyContacts`) after `b2World_Step` instead. Queries (`b2ParticleSystem_OverlapAABB`, `OverlapShape`, `CastRay`) take JS callbacks that run synchronously, like `b2World_OverlapAABB`: `(particleIndex) => boolean` and `(particleIndex, point, normal, fraction) => number` (with plain `{x, y}` objects).

**Lifetimes and limits.** `b2ParticleDef.lifetime` and `b2ParticleGroupDef.lifetime` give particles a finite lifetime. `b2ParticleSystemDef.maxCount` with `destroyByAge` keeps the newest particles. As in LiquidFun, the maximum count limits the particle buffer capacity, so set it in the definition (or before creating particles) rather than lowering it later.

**Gum and mud** (not LiquidFun features). `b2_gumParticle` particles bond to the gum particles they touch: the bonds are springs whose rest length creeps toward their current length (plastic), that break when stretched past `gumBreakStretch` times their rest length and that re-form wherever gum touches gum. Gum therefore stretches into strings that thin and snap, stays deformed, and fuses with other gum. Groups created with the gum flag are pre-bonded. `b2_adhesiveParticle` particles stick to the shapes they touch with a bounded force (`adhesionStrength`, m/s² per particle; the reaction goes to dynamic bodies) and peel off when pulled harder; alone it makes mud, with gum it makes chewing gum that sticks to ceilings, walls and moving bodies. Tuning (`b2ParticleSystemDef` fields, each with `b2ParticleSystem_Set*/Get*`): `gumStrength` (0.25), `gumBreakStretch` (2.5), `gumPlasticity` (2 per second), `gumMaxBonds` (8), `gumBondDistance` (1.1 diameters), `adhesionStrength` (200). To draw the strings, `b2ParticleSystem_GetGumBonds(systemId)` is a zero copy `Int32Array` of `B2_PARTICLE_PAIR_WORDS` = 5 words per bond (`indexA, indexB, flags, strength, restLength`; the endpoints are particle indices into the positions view), with `b2ParticleSystem_GetGumBondCount` and `b2ParticleSystem_GetGumBond(systemId, i)`; `b2ParticleSystem_GetBufferOffsets` reports it in the `gumBonds` / `gumBondCount` slots. Gum and adhesion cost nothing while no particle has the flags.

```js
const { b2_gumParticle, b2_adhesiveParticle, b2_viscousParticle } = box2d.b2ParticleFlag;
groupDef.flags = b2_gumParticle | b2_adhesiveParticle;     // chewing gum
// groupDef.flags = b2_adhesiveParticle | b2_viscousParticle; // mud

const bonds = box2d.b2ParticleSystem_GetGumBonds(systemId); // after each step
const positions = box2d.b2ParticleSystem_GetPositions(systemId);
for (let k = 0; k < bonds.length; k += box2d.B2_PARTICLE_PAIR_WORDS) {
  const a = bonds[k], b = bonds[k + 1];
  ctx.moveTo(positions[2 * a], positions[2 * a + 1]);
  ctx.lineTo(positions[2 * b], positions[2 * b + 1]);
}
```

**Threads.** The particle step runs in Box2D's task system (`b2_taskParticles`) and is deterministic: `b2CreateThreadedWorld` with a `TaskSystem`, a single threaded world, the pull model (`b2World_BeginStep`) and the `compat` build give bit identical particles. Particle coordinates are floats relative to `b2ParticleSystemDef.origin`, a `b2Pos`, so particles work far from the origin with the double precision build. `b2Profile.particles` and `b2Counters.particleCount` report the particle step.

**Ownership.** Like `Body`, the class API's `ParticleSystem` and `ParticleGroup` objects destroy their Box2D object when you `.delete()` them, unless Box2D already destroyed it (destroying the world destroys its systems; `b2JoinParticleGroups` destroys the second group; an empty group is destroyed unless it has `b2_particleGroupCanBeEmpty`). Methods that return other systems or groups return ids, for use with the C style functions.

**Debug draw.** `b2World_Draw` draws particles when `b2DebugDraw.drawParticles` is set (the default). The `DebugDrawCommandBuffer` collects the visible particles of all systems in one call per system: `GetParticleBatchCount()`, `GetParticleBatch(i)` (`{start, count, radius, hasColors}`), and the zero copy views `GetParticlePositions()` (relative to `SetOrigin`) and `GetParticleColors()`, valid until the next draw or `ClearCommands()`. `demo/utils/debugDraw.mjs` renders them on a 2D canvas with one fill per color bucket.

### Zero-garbage hot paths

A frame loop that calls into the module can produce a lot of JavaScript garbage, and with it GC pauses. Measured per call in optimized code (`node integration-test/alloc.mjs`):

| what | garbage per call |
|---|---|
| a function returning a class (`b2Body_GetPosition`, `b2World_CastRayClosest`, `b2Joint_GetConstraintForce`...): a new handle every time | ~650 bytes per handle |
| a function returning an id or other value object (`b2Body_GetWorld`, `b2CreatePogoJoint`...) | ~55 bytes |
| `b2World_Step` with profiling on: ~70 clock reads, each a `performance.now()` boxed number | ~800 bytes per step |
| a typed array view getter (`b2ParticleSystem_GetPositions`...) | ~100-140 bytes |
| ids passed as arguments, numbers passed and returned when V8 inlines the call | 0 |

The helpers below take only numbers, ids and existing handles, and return only numbers and booleans: they allocate nothing in JavaScript (alloc.mjs asserts < 1 byte per call, against ~0.1 bytes of profiler noise, in all four builds). Results go into wasm memory that you read through typed array views you keep across frames.

**Conventions.** `…XY` variants take scalars instead of `b2Vec2`/`b2Pos`/`b2Rot`/`b2Transform` objects, a rotation as cosine and sine. `…From(…, inPtr)` variants read those floating point arguments as float64 from wasm memory instead (same order), which is garbage free in every V8 tier (see *Double arguments*). `…Into(…, outPtr)` variants write their results as float64 at the byte offset `outPtr` (a multiple of 8): the module's scratch block (`b2Scratch_GetPointer()`, 1024 bytes, stable) or memory from `box2d._malloc`. float64 keeps `b2Pos` exact in the double precision builds and integers (ids, counts) exact. Bulk outputs (`BodyStateBuffer`, `b2World_GetBodyMoveEventsInto`) are float32 records with positions relative to an origin you choose, so they stay precise in large worlds and can go to the GPU as they are.

**Views and heap growth.** Keep one `Float64Array`/`Float32Array`/`Int32Array` over the whole heap and index it with byte offsets (`>> 3`, `>> 2`). When the heap grows, its `ArrayBuffer` is replaced (in `compat` the old views become empty; in `deluxe` they stay on the old, smaller `SharedArrayBuffer`). `b2Heap_GetPageCount()` is a cheap allocation free check: rebuild the views only when it changed, after `b2Heap_RefreshViews()` (in `deluxe` the heap can grow on a worker, and the module's `HEAPU8` is only refreshed on its next own access). Any call that allocates in wasm can grow the heap (creating bodies, particles, the first step...), so check once per frame after the step, and again after you create things. Pre-growing the heap once at startup (`box2d._free(box2d._malloc(64 << 20))`) avoids growth during play.

```js
const scratch = box2d.b2Scratch_GetPointer();
let pages = -1, f64, f32, i32;
function heapViews() {
  const p = box2d.b2Heap_GetPageCount();
  if (p === pages) return;
  pages = p;
  box2d.b2Heap_RefreshViews();
  const buffer = box2d.HEAPU8.buffer;
  f64 = new Float64Array(buffer);
  f32 = new Float32Array(buffer);
  i32 = new Int32Array(buffer);
}

box2d.b2World_EnableProfiling(worldId, false);     // no performance.now() garbage in the step
const bodies = new box2d.BodyStateBuffer(64);       // registered once
for (const bodyId of bodyIds) bodies.Add(bodyId);
bodies.Update();
const S = box2d.b2ParticleBufferSlot;
const offsets = box2d._malloc(4 * S.slotCount);
const ray = scratch >> 3;

const args = box2d._malloc(8 * 16), a = args >> 3;  // arguments of the ...From variants

function frame(dt) {
  // forces: ids and numbers only; per frame code passes its doubles through memory
  f64[a] = fx; f64[a + 1] = fy;
  box2d.b2Body_ApplyForceToCenterFrom(playerId, args, true);
  f64[a] = px; f64[a + 1] = py; f64[a + 2] = 0; f64[a + 3] = -2;
  if (box2d.b2World_CastRayClosestFrom(worldId, args, filter, scratch)) {
    // [point.x, point.y, normal.x, normal.y, fraction, shapeId.index1, .world0, .generation, ...]
    groundY = f64[ray + 1];
  }

  const t0 = performance.now();                     // one clock read instead of ~70
  box2d.b2World_Step(worldId, dt, 4);
  stepMs = performance.now() - t0;

  heapViews();
  bodies.UpdateMoved(worldId);                      // only the bodies that moved
  const base = bodies.GetDataPointer() >> 2;        // [x, y, cos, sin, vx, vy, w, awake] per slot
  for (let slot = 0; slot < bodyIds.length; slot++) {
    const k = base + slot * box2d.B2_BODY_STATE_STRIDE;
    drawSprite(slot, f32[k], f32[k + 1], f32[k + 2], f32[k + 3]);
    // a hot loop: V8 optimizes it, so the XY form is garbage free here too
    box2d.b2Body_ApplyForceToCenterXY(bodyIds[slot], 0, -9.8 * masses[slot], false);
  }

  const count = box2d.b2ParticleSystem_GetBufferOffsets(systemId, offsets, 0);
  const positions = i32[(offsets >> 2) + S.positions] >> 2; // float index of [x0, y0, x1, y1, ...]
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, f32, positions, 2 * count);
}
```

**The helpers** (signatures and output layouts are in the TypeScript declarations):

- Memory: `b2Scratch_GetPointer`, `b2Scratch_GetByteLength`, `b2Heap_GetPageCount`, `b2Heap_RefreshViews`.
- World: `b2World_EnableProfiling` / `b2World_IsProfilingEnabled` (Box2D fork API; profiling stays on by default and `b2World_GetProfile` is all zero while it is off; time the step with one `performance.now()` around it instead), `b2World_SetGravityXY`, `b2World_GetGravityInto`, `b2World_CastRayClosestXY`, `b2World_GetBodyMoveEventsInto` (32 byte records: float32 x, y, cos, sin relative to an origin, the raw `b2BodyId`, user data, fellAsleep).
- Bodies: `b2Body_Get{Position,Rotation,Transform,LinearVelocity,State,WorldCenter,LocalCenter}Into`, `b2Body_Get{World,Local}{Point,Vector}Into`, `b2Body_Get{World,Local}PointVelocityInto`, `b2Body_SetLinearVelocityXY`, `b2Body_SetTransformXY`, `b2Body_SetTargetTransformXY`, `b2Body_ApplyForce(ToCenter)XY`, `b2Body_ApplyLinearImpulse(ToCenter)XY`. `b2Body_GetStateInto` writes `[x, y, cos, sin, vx, vy, angularVelocity, awake]`.
- `BodyStateBuffer`: register bodies once (`Add` returns a slot), then `Update()` (all), `UpdateMoved(worldId)` (only the bodies in the last step's move events, the cheap per frame call) or `UpdateSlot(slot)` fill a float32 block (`GetDataPointer()`, `B2_BODY_STATE_STRIDE` = 8 values per slot, the `b2Body_GetStateInto` layout, positions relative to `SetOrigin(x, y)`; awake is -1 for an empty slot or a destroyed body). `Add` may reallocate the block; the updates do not.
- Shapes: `b2Shape_ApplyBuoyancyXY`, `b2Shape_ApplyWindXY`, and `b2Shape_ApplyBuoyancyWithGravity(XY)` (Box2D fork API): buoyancy for an explicit gravity vector, for gravity fields in a world whose gravity is zero.
- `…From` (arguments from memory): `b2World_SetGravityFrom`, `b2World_CastRayClosestFrom`, `b2Body_Get{World,Local}{Point,Vector}From`, `b2Body_Get{World,Local}PointVelocityFrom`, `b2Body_Set{LinearVelocity,AngularVelocity,Transform,TargetTransform}From`, `b2Body_Apply{Force,ForceToCenter,LinearImpulse,LinearImpulseToCenter,Torque,AngularImpulse}From`, `b2Shape_Apply{Wind,Buoyancy,BuoyancyWithGravity}From`, `b2Joint_SetLocalFrame{A,B}From`, `b2MoverJoint_Set{LinearVelocity,MaxVelocityForce}From`, `b2MotorJoint_SetLinearVelocityFrom`, `b2CreatePogoJointFrom` (a pogo joint whose frames, normal, spring and warm starting values come from memory, for character controllers that rebuild it every step). Query variants take `(id, inPtr, outPtr)` and may write their result over their input.
- Joints: `b2CreatePogoJointInto`, `b2CreateMoverJointInto`, `b2CreateMotorJointInto` (write the new id), `b2Joint_SetLocalFrame{A,B}XY`, `b2Joint_GetConstraintForceInto`, `b2PogoJoint_GetStateInto`, `b2MoverJoint_SetLinearVelocityXY`, `b2MoverJoint_SetMaxVelocityForceXY`, `b2MotorJoint_SetLinearVelocityXY`.

- Particles: `b2ParticleSystem_GetBufferOffsets(systemId, outPtr, flags)` writes the byte offsets of all particle buffers and the counts (int32, indexed by `b2ParticleBufferSlot`), replacing the view getters. The `b2ParticleBufferFlag` flags select the mutable positions/velocities (same invalidation as `GetMutablePositions/Velocities`) and request the lazily allocated buffers (colors, user data, expiration times; their offset is 0 otherwise). After writing positions or velocities through your own views of the read-only offsets, call `b2ParticleSystem_MarkPositionsDirty` / `MarkVelocitiesDirty`. Also `b2ParticleSystem_CreateParticleXY(systemId, x, y, vx, vy, flags, rgba, lifetime)` (rgba = `r | g << 8 | b << 16 | a << 24`), `b2ParticleSystem_Apply{Force,LinearImpulse}XY`, `b2ParticleGroup_GetStateInto` (center, velocity, angular velocity, mass, inertia), `b2ParticleGroup_GetTransformInto`, `b2ParticleGroup_GetLinearVelocityFromPointInto`, `b2ParticleGroup_Apply{Force,LinearImpulse}XY`, and `b2ParticleGroup_ComputeRotationInto`: the orientation of any group, also deformable ones (Box2D fork `b2ParticleGroup_ComputeRotation`: rigid groups give their transform rotation, groups with elastic triads the best fit rotation of the triads' rest shapes onto the current positions).
- Particle `…From` variants (`csrc/hotpaths_particles.cpp`): `b2ParticleSystem_CreateParticleFrom` (every argument from memory, the rgba word too: with alpha >= 64 it is no small integer), `b2ParticleSystem_Apply{Force,LinearImpulse}From`, `b2ParticleGroup_Apply{Force,LinearImpulse}From`, `b2ParticleGroup_GetLinearVelocityFromPointFrom`.
**Ids from memory.** Ids passed as arguments cost nothing (embind copies them through the stack). For ids written by an `…Into` helper, keep one plain object and copy the fields with `| 0`: `id.index1 = f64[k] | 0; id.world0 = f64[k + 1] | 0; id.generation = f64[k + 2] | 0`. Fields holding doubles would be boxed when embind reads them.

**Double arguments.** V8 passes a fractional number to a function as a heap number (16 bytes) unless optimized code inlines the call. Hot loops (per body, per particle) get optimized and inlined, so the `…XY` variants are garbage free there. Code that runs once per frame or per step often never leaves V8's baseline tiers (Ignition, Sparkplug, Maglev), and there every computed double argument allocates, also for the bindings' ordinary functions (`b2Body_SetAngularVelocity(id, w)`). Integers, booleans, ids and handles are passed without allocation in every tier. For such code use the `…From` variants: write the arguments into a `Float64Array` over the heap (the scratch block or your own `_malloc` block) and pass the offset. `alloc.mjs` shows both: ~33 bytes per call for `b2Body_ApplyForceToCenterXY(id, fx, fy, wake)` in unoptimized code, 0 for `b2Body_ApplyForceToCenterFrom(id, args, wake)`. One call site calling two module instances (e.g. `deluxe` and `compat` in one page) also stays unoptimized.

**Property accessors.** The build patches embind's class property accessors (`shell/modify_emscripten_mjs.embind.awk`) so that reading or writing a number property (`vec.x = 1`, `def.restLength = 0.5`) allocates nothing beyond V8's own number boxing in unoptimized code (embind built an error label string per access and a destructors array per write). Getting a nested struct member (`def.base`, `def.normal`) still returns a new handle: fetch it once and keep it.

## Build from Source Pre-Requisites

Install [Node.js and npm][].

The CI toolchain uses Emscripten 7.0.5 and TypeScript 7.x. Emscripten 6.0.13 still builds the same sources. Avoid Emscripten 7.0.2 to 7.0.4: 7.0.2 and 7.0.3 print a spurious Binaryen version warning, and 7.0.4 reports its version as 7.0.2. Emscripten 7 raised its default minimum browsers to Chrome 93, Firefox 92 and Safari 15.4. Install TypeScript and yarn:

```bash
npm i -g typescript@7
npm i -g yarn
```

Next, install [Emscripten][]. On macOS, you can use [Homebrew][] to install it.

```bash
brew install emscripten
```

Clone the repository with submodules:

```bash
git clone --recurse-submodules https://github.com/Birch-san/box2d3-wasm.git
```

## Build

Run the following commands:

```bash
FLAVOUR=deluxe TARGET_TYPE=Debug ./shell/0_build_makefile.sh
emmake make -j8 -C cmake-build-deluxe
FLAVOUR=deluxe TARGET_TYPE=Debug ./shell/1_build_wasm.sh
```

### C++ wrapper (box2cpp)

The C++ classes (`World`, `Body`, `Shape`, joints…) come from the [Birch-san/box2cpp fork](https://github.com/Birch-san/box2cpp). The `box2cpp` submodule pins the wrapper generated for the pinned Box2D commit, and the wasm build includes its committed header directly from `box2cpp/include`. Generator changes and generated C++ belong in that repository.

After updating Box2D, regenerate and commit the wrapper in `box2cpp` first (needs `gawk` and `perl`, e.g. `brew install gawk`). From this package's directory:

```bash
make -C ../box2cpp generate BOX2D_DIR=../box2d
```

Then update this repository's submodule pin to that published commit.

### Box2D fork

The `box2d` submodule pins the `liquidfun-v3` branch of the Birch-san fork (local branch name `liquidfun`): the `wasm-main` branch (upstream `erincatto/box2d:main` `1b7aa84`, Box2D v3.3 development, with two fixes and two additions) plus the particle system (`src/particle_*.c`, `include/box2d/particle.h`). Both build scripts use this checkout directly; Box2D's own `src/CMakeLists.txt` lists the particle sources, so the cmake wrapper picks them up. The `box2cpp` submodule pins its `liquidfun` branch, whose generator wraps the particle API. The fixes (previously on [`codex/box2d-v3.2-wasm-fixes`](https://github.com/Birch-san/box2d/tree/codex/box2d-v3.2-wasm-fixes)) are:

- Mover and pogo joint torque/separation queries no longer assert (for example when drawing joint extras).
- `b2World_CollideMover` reports collision points in the query frame and on the rounded shape surface.

The additions are:

- `b2World_EnableProfiling` / `b2World_IsProfilingEnabled`: a switch for the profile timers (on by default). Off, the step reads no clock (under Emscripten each read is a `performance.now()` call that allocates) and `b2World_GetProfile` is all zero. The simulation is identical either way.
- `b2Shape_ApplyBuoyancyWithGravity`: `b2Shape_ApplyBuoyancy` with an explicit gravity vector, for gravity fields in a world whose gravity is zero.

[Box2D draft PR #1](https://github.com/Birch-san/box2d/pull/1) shows only these changes. It is for viewing the patches; the wasm build consumes the branch directly, without merging the draft.

### Double precision builds

Set `PRECISION=double` for both scripts. The output goes to `cmake-build-<flavour>-double` and `build/dist/es/<flavour>-double`:

```bash
PRECISION=double FLAVOUR=deluxe TARGET_TYPE=Debug ./shell/0_build_makefile.sh
emmake make -j8 -C cmake-build-deluxe-double
PRECISION=double FLAVOUR=deluxe TARGET_TYPE=Debug ./shell/1_build_wasm.sh
```

## Run Demos

Inside the `demo` directory, run `yarn` to install `local-web-server` locally.

Then, to start the web server run `yarn serve`.

The samples can also be smoke tested headlessly (each sample is created, stepped, poked with the mouse and destroyed, with Box2D debug assertions enabled when you built with `TARGET_TYPE=Debug`):

```bash
cd ../demo/samples
node smoke_test.mjs            # every sample
node smoke_test.mjs benchmark  # samples whose name or path matches
```

## Serving Requirements

Note that the server runs with the following CORS headers:

```
Cross-Origin-Embedder-Policy: require-corp
Cross-Origin-Opener-Policy: same-origin
```

These policies are required for the Box2D3 WebAssembly module to run with threading, because it uses the SharedArrayBuffer feature which requires an isolated context for security reasons.

Regardless of whether you use threading: you may need web server customizations (or good defaults) to serve WASM assets with the correct MIME type (`application/wasm`).

## Run Tests

```bash
node integration-test/index.mjs   # needs the deluxe and compat builds (the particle tests run on both)
node integration-test/double.mjs  # needs the double precision builds
node integration-test/alloc.mjs   # JS garbage per call of the zero-garbage helpers vs their allocating equivalents
```

## Release

From `box2d3-wasm` package's directory,

```bash
git clean -dfx build cmake-build-deluxe cmake-build-compat cmake-build-deluxe-double cmake-build-compat-double

for PRECISION in single double; do
  SUFFIX=$([ "$PRECISION" = double ] && echo "-double")
  for FLAVOUR in deluxe compat; do
    PRECISION=$PRECISION FLAVOUR=$FLAVOUR TARGET_TYPE=Release ./shell/0_build_makefile.sh
    emmake make -j8 -C cmake-build-$FLAVOUR$SUFFIX
    PRECISION=$PRECISION FLAVOUR=$FLAVOUR TARGET_TYPE=Release ./shell/1_build_wasm.sh
  done
done

# e.g. major | minor | patch, see https://docs.npmjs.com/cli/v11/commands/npm-version
npm version minor
npm stage publish
```

Releases normally go through the `Build box2d3-wasm` GitHub workflow (`.github/workflows/build.yml`, action `stage`, mode `release`) on `main`. It publishes with npm trusted publishing (no token) as a *staged* version, which a maintainer approves with 2FA: `npm stage list box2d3-wasm`, then `npm stage approve <stage-id>` (or the "Staged Packages" tab on npmjs.com). The workflow reads the package name from `package.json`, so the same workflow stages liquidfun3-wasm from the `liquidfun` branch (tags `liquidfun3-wasm-v<version>`); box2d3-wasm keeps the `v<version>` tags.

## Upgrading to Box2D main (v3.3 development)

- **Motion locks were removed.** `b2BodyDef.motionLocks`, `b2Body_SetMotionLocks` and `b2Body_GetMotionLocks` are gone. Use `b2BodyDef.fixedRotation`, `b2Body_SetFixedRotation` and `b2Body_IsFixedRotation` in place of `angularZ`. For `linearX`/`linearY`, create a motion lock joint (`b2DefaultMotionLockJointDef`, `lockLinearX`/`lockLinearY`, `b2CreateMotionLockJoint`, `b2MotionLockJoint_EnableLinearLock(jointId, axis, flag)`); its locks are relative to the joint frame in body A.
- **New:** buoyancy (`b2Shape_ApplyBuoyancy`), a revolute joint spring torque limit (`b2RevoluteJointDef.maxSpringTorque`, `b2RevoluteJoint_SetMaxSpringTorque`), merging polygons into chain loops (`b2ComputeChains(polygons, weldTolerance)` returns `{ status, chains }`, where each chain is an array of `{x, y}` points ready for `b2ChainDef.SetPoints`), `b2ShouldFiltersCollide`, world user data (`b2WorldDef.userData`, `b2World_SetUserData`), chain user data, `b2Counters.enqueueCount`, the local manifold functions (`b2CollidePolygons` and friends) and time of impact (`b2ComputeTimeOfImpact`).
- **Box2D fork additions:** `b2World_EnableProfiling(worldId, flag)` / `b2World_IsProfilingEnabled(worldId)` and `b2Shape_ApplyBuoyancyWithGravity(shapeId, waterNormal, waterPosition, density, waterVelocity, linearDrag, angularDrag, gravity, wake)` (see [Box2D fork](#box2d-fork)).
- **Zero-garbage helpers** for per frame code: `…XY`, `…Into` and `…From` variants, `BodyStateBuffer` and `b2World_GetBodyMoveEventsInto` (see [Zero-garbage hot paths](#zero-garbage-hot-paths)). The build also patches embind's class property accessors so that number property reads and writes no longer allocate.
- **Threaded build:** the main thread's wait for worker tasks no longer allocates JS garbage (it used to read `performance.now()` on every spin).
- **Pull model stepping.** `b2World_BeginStep(worldId, timeStep, subStepCount)` and `b2World_ContinueStep(worldId)` (or `world.BeginStep`/`world.ContinueStep`) return a `b2TaskBatch`. JavaScript cannot hand the tasks to other threads, so run them on the calling thread (`batch.RunAll()` or `batch.RunTask(i)`) and continue until `batch.count` is 0. The world is locked until then. `b2CreateThreadedWorld` keeps using enkiTS through Box2D's enqueue/finish callbacks.

## Upgrading to Box2D v3.2

box2d3-wasm follows the Box2D C API names, so most changes come straight from the [Box2D v3.2 release notes](https://github.com/erincatto/box2d/blob/main/docs/release_notes_v320.md). The ones you are most likely to hit from JavaScript:

- **Queries take an origin.** `b2World_OverlapAABB`, `b2World_OverlapShape`, `b2World_CastShape`, `b2World_CastMover` and `b2World_CollideMover` take a `b2Pos` origin as the second argument; the AABB, proxy or capsule is relative to it. Pass `b2Pos_zero` for the old behaviour.
- **Pre-solve was redesigned.** `b2World_SetPreSolveCallback(worldId, preSolve, preContinuous)` takes two callbacks (either may be `null`). `preSolve(shapeIdA, shapeIdB, manifold)` gets the live `b2Manifold`, which you may edit (set `manifold.pointCount = 0` to disable the contact). `preContinuous(shapeIdA, shapeIdB, point, normal)` returns `false` to skip a time of impact event.
- **Joints.** `b2DestroyJoint(jointId)` no longer takes a wake flag. Current values say so (`b2RevoluteJoint_GetCurrentAngle`, `b2PrismaticJoint_GetCurrentTranslation`, `…GetCurrentMotorTorque/Force`), motor speeds are targets (`…SetTargetMotorSpeed`), and the distance joint uses `SetRestLength`/`SetLimits`/`GetLowerLimit`/`GetUpperLimit`. The wheel joint axis is the x-axis of `localFrameA`, motor joint defaults are zero, and the new mover and pogo joints are available.
- Weld joint reference orientations are set through the rotations in `localFrameA/B`, using `b2Joint_SetLocalFrameA/B`; there are no separate weld reference-angle functions in this Box2D API.
- **Bodies and shapes.** `b2Body_UpdateMassFromShapes`, `b2Body_GetLocalCenter`, `b2Body_GetWorldCenter`, `b2Body_EnableSleeping`, `b2Body_IsSleepingEnabled`, `b2Body_ComputeBounds`, `b2Shape_GetBounds` and `b2Shape_CastRay(shapeId, origin, translation)` replace the old names. `b2Body_SetTargetTransform` takes a wake flag.
- **Chains.** `b2ChainDef.count` is now `pointCount`, open chains need `ghost1` and `ghost2`, and every segment of an open chain collides.
- **Contacts.** Contact events and `b2ContactData` carry a `contactId`; use `b2Contact_IsValid` and `b2Contact_GetData`. `b2ManifoldPoint.point` was removed.
- **World.** `b2World_SetMaxLinearSpeed`/`GetMaxLinearSpeed` replace the `Maximum` spelling, `b2World_EnableSpeculative` is gone, and `b2WorldDef.contactSpeed`, restitution iterations/propagation and contact recycling (`b2World_SetContactRecycleDistance`) are new. Contact recycling is on by default.
- **Profile and debug draw.** `b2Profile` uses `solverSetup`, `constraints` and `restitution`; `b2DebugDraw.drawContactPoints` is now `drawContacts`.
- **Collision helpers** are verb first: `b2CastRayCircle`, `b2CastShapePolygon`, `b2ComputeShapeDistance`, and `b2Compute*Bounds` replace `b2Compute*AABB`.
- **New:** world snapshots (`b2World_GetSnapshot` returns a `Uint8Array`, `b2World_RestoreFromSnapshot`, `b2CreateWorldFromSnapshot`, `b2World_GetStateHash`), integer user data on bodies, shapes and joints (`b2Body_SetUserData(bodyId, n)`), per-body continuous `safetyFactor`, wind and drag (`b2Shape_ApplyWind`), and joint force/torque thresholds.
- JavaScript callbacks (pre-solve, custom filter, friction and restitution mixing) only work in single-threaded worlds, because they cannot be called from worker threads.

Not bound yet: recording and replay, and the standalone dynamic tree.

## Licensing

[Box2D v3][] is licensed under the MIT License by Erin Catto.

box2d3-wasm and liquidfun3-wasm are licensed under the MIT License by Alex Birch & Erik Sombroek. The particle system (in the Box2D fork, MIT) is a re-imagining of [LiquidFun][] for Box2D v3.

[Box2D v3]: https://github.com/erincatto/box2d
[wasm]: https://webassembly.org/
[LiquidFun]: https://google.github.io/liquidfun/
[Node.js and npm]: https://nodejs.org/en/download/
[Emscripten]: https://emscripten.org/docs/getting_started/downloads.html
[Homebrew]: https://brew.sh/
