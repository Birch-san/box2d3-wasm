// Zero-garbage helpers for per-frame code (README: "Zero-garbage hot paths").
//
// Calling into embind allocates JS objects whenever a call returns a class (b2Vec2, b2Rot, b2RayResult,
// ...: a new handle every time), a value object (ids: a new plain object) or a typed array view, and
// non-Smi doubles can be boxed. The helpers here only take numbers, ids and existing class handles, and
// only return numbers or booleans. Results are written into wasm memory at a byte offset chosen by the
// caller ("...Into(..., outPtr)"): the module's scratch block (b2Scratch_GetPointer) or memory the caller
// allocated with _malloc. JS reads them through its own long-lived typed array views over the heap.
//
// Conventions
// - "...XY": scalar arguments instead of b2Vec2 / b2Pos / b2Rot / b2Transform objects.
// - "...From(..., inPtr)": the floating point arguments of the XY variant are read as float64 from
//   inPtr (in the same order) instead of being passed. V8 passes a fractional double to a function as a
//   heap number unless optimized code inlines the call; code that runs once per frame often stays in
//   the baseline tiers, where every such argument allocates. Integers, booleans and ids are passed
//   without allocation in every tier, so the From variants are garbage free everywhere.
// - "...Into(..., outPtr)": results are written as float64 at outPtr (a multiple of 8), read them with a
//   Float64Array over the heap at index outPtr >> 3. float64 keeps b2Pos exact in the double precision
//   (large world) builds and represents integers (ids, counts) exactly.
// - Bulk buffers (BodyStateBuffer, b2World_GetBodyMoveEventsInto) are float32 records with positions
//   relative to a caller supplied origin, so they stay precise in large worlds and can be uploaded to the
//   GPU as is. b2ParticleSystem_GetBufferOffsets writes int32 byte offsets and counts.
//
// Embind passes ids (value objects) to C++ through a stack temporary, which does not allocate in JS. All
// helpers must only be called from the thread that owns the module (the main thread).
#include <box2d/box2d.h>
#include <box2d/math_functions.h>
#include <emscripten.h>
#include <emscripten/bind.h>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <vector>

using namespace emscripten;

namespace {

constexpr int kScratchDoubles = 128;
alignas(16) double g_scratch[kScratchDoubles];

inline double* outDoubles(uint32_t outPtr) {
    return reinterpret_cast<double*>(static_cast<uintptr_t>(outPtr));
}

inline const double* inDoubles(uint32_t inPtr) {
    return reinterpret_cast<const double*>(static_cast<uintptr_t>(inPtr));
}

inline float f(double value) {
    return static_cast<float>(value);
}

inline b2Pos makePos(double x, double y) {
    b2Pos p;
    p.x = static_cast<decltype(p.x)>(x);
    p.y = static_cast<decltype(p.y)>(y);
    return p;
}

inline b2Vec2 makeVec(float x, float y) {
    return b2Vec2{x, y};
}

inline b2Rot makeRot(float c, float s) {
    return b2Rot{c, s};
}

inline void writeId(double* out, int32_t index1, uint16_t world0, uint16_t generation) {
    out[0] = index1;
    out[1] = world0;
    out[2] = generation;
}

// Body state record: x, y, cos, sin, vx, vy, angular velocity, awake (1 awake, 0 sleeping or disabled,
// -1 invalid id or empty slot)
constexpr int kBodyStateStride = 8;

template <typename T>
void writeBodyState(T* out, b2BodyId bodyId, double originX, double originY) {
    if (B2_IS_NULL(bodyId) || !b2Body_IsValid(bodyId)) {
        for (int i = 0; i < kBodyStateStride; ++i) out[i] = 0;
        out[7] = -1;
        return;
    }
    b2WorldTransform xf = b2Body_GetTransform(bodyId);
    b2Vec2 v = b2Body_GetLinearVelocity(bodyId);
    out[0] = static_cast<T>(static_cast<double>(xf.p.x) - originX);
    out[1] = static_cast<T>(static_cast<double>(xf.p.y) - originY);
    out[2] = xf.q.c;
    out[3] = xf.q.s;
    out[4] = v.x;
    out[5] = v.y;
    out[6] = b2Body_GetAngularVelocity(bodyId);
    out[7] = b2Body_IsAwake(bodyId) ? 1 : 0;
}

} // namespace

// The heap views of the module (Module.HEAPU8 etc.) are only replaced when Emscripten notices heap growth.
// In the threaded build the heap can grow on a worker, so refresh them before taking HEAPU8.buffer.
EM_JS(void, b2js_refresh_heap_views, (), {
    if (wasmMemory.buffer !== HEAPU8.buffer) updateMemoryViews();
});

// Registers a set of bodies once; each update fills a contiguous float32 block with their state.
class BodyStateBuffer {
public:
    explicit BodyStateBuffer(int capacity) {
        if (capacity < 0) capacity = 0;
        ids.reserve(capacity);
        data.reserve(static_cast<size_t>(capacity) * kBodyStateStride);
    }

    // Returns the slot of the body. Adding beyond the capacity reallocates: GetDataPointer changes.
    int Add(b2BodyId bodyId) {
        int slot = static_cast<int>(ids.size());
        ids.push_back(b2_nullBodyId);
        data.resize(data.size() + kBodyStateStride, 0.0f);
        Set(slot, bodyId);
        return slot;
    }

    // Puts a body (or a null id: empty) in an existing slot and reads its state.
    void Set(int slot, b2BodyId bodyId) {
        if (slot < 0 || slot >= static_cast<int>(ids.size())) return;
        unmap(slot);
        ids[slot] = bodyId;
        if (!B2_IS_NULL(bodyId)) {
            size_t index = static_cast<size_t>(bodyId.index1);
            if (slotByIndex.size() <= index) slotByIndex.resize(index + 1, -1);
            slotByIndex[index] = slot;
        }
        UpdateSlot(slot);
    }

    void Remove(int slot) {
        Set(slot, b2_nullBodyId);
    }

    void Clear() {
        ids.clear();
        data.clear();
        slotByIndex.clear();
    }

    int GetCount() const { return static_cast<int>(ids.size()); }
    int GetStride() const { return kBodyStateStride; }
    uint32_t GetDataPointer() const { return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(data.data())); }

    // -1 when the body is not in the buffer
    int GetSlot(b2BodyId bodyId) const {
        size_t index = static_cast<size_t>(bodyId.index1);
        if (B2_IS_NULL(bodyId) || index >= slotByIndex.size()) return -1;
        int slot = slotByIndex[index];
        return slot >= 0 && B2_ID_EQUALS(ids[slot], bodyId) ? slot : -1;
    }

    void SetOrigin(double x, double y) {
        originX = x;
        originY = y;
    }

    double GetOriginX() const { return originX; }
    double GetOriginY() const { return originY; }

    void UpdateSlot(int slot) {
        if (slot < 0 || slot >= static_cast<int>(ids.size())) return;
        writeBodyState(data.data() + static_cast<size_t>(slot) * kBodyStateStride, ids[slot], originX, originY);
    }

    // Reads the state of every body. Returns the number of awake bodies.
    int Update() {
        int awake = 0;
        for (int slot = 0; slot < static_cast<int>(ids.size()); ++slot) {
            float* out = data.data() + static_cast<size_t>(slot) * kBodyStateStride;
            writeBodyState(out, ids[slot], originX, originY);
            awake += out[7] > 0.0f ? 1 : 0;
        }
        return awake;
    }

    // Reads only the bodies that moved in the last step (b2World_GetBodyEvents), plus the ones that fell
    // asleep (awake becomes 0). Other slots keep their previous state. Returns the number of updated slots.
    int UpdateMoved(b2WorldId worldId) {
        b2BodyEvents events = b2World_GetBodyEvents(worldId);
        int updated = 0;
        for (int i = 0; i < events.moveCount; ++i) {
            const b2BodyMoveEvent& event = events.moveEvents[i];
            int slot = GetSlot(event.bodyId);
            if (slot < 0) continue;
            float* out = data.data() + static_cast<size_t>(slot) * kBodyStateStride;
            out[0] = static_cast<float>(static_cast<double>(event.transform.p.x) - originX);
            out[1] = static_cast<float>(static_cast<double>(event.transform.p.y) - originY);
            out[2] = event.transform.q.c;
            out[3] = event.transform.q.s;
            b2Vec2 v = b2Body_GetLinearVelocity(event.bodyId);
            out[4] = v.x;
            out[5] = v.y;
            out[6] = b2Body_GetAngularVelocity(event.bodyId);
            out[7] = event.fellAsleep ? 0.0f : 1.0f;
            ++updated;
        }
        return updated;
    }

private:
    void unmap(int slot) {
        b2BodyId old = ids[slot];
        size_t index = static_cast<size_t>(old.index1);
        if (!B2_IS_NULL(old) && index < slotByIndex.size() && slotByIndex[index] == slot) {
            slotByIndex[index] = -1;
            // another slot may hold the same body
            for (int other = 0; other < static_cast<int>(ids.size()); ++other) {
                if (other != slot && B2_ID_EQUALS(ids[other], old)) {
                    slotByIndex[index] = other;
                    break;
                }
            }
        }
    }

    std::vector<b2BodyId> ids;
    std::vector<float> data;
    std::vector<int> slotByIndex;
    double originX = 0.0;
    double originY = 0.0;
};

// Move event record: f32 x, y, cos, sin (positions relative to the origin), b2BodyId (i32 index1,
// u16 world0, u16 generation), u32 user data, i32 fell asleep.
constexpr int kMoveEventBytes = 32;

int getBodyMoveEventsInto(b2WorldId worldId, uint32_t outPtr, int capacity, double originX, double originY) {
    b2BodyEvents events = b2World_GetBodyEvents(worldId);
    int count = events.moveCount < capacity ? events.moveCount : capacity;
    uint8_t* out = reinterpret_cast<uint8_t*>(static_cast<uintptr_t>(outPtr));
    for (int i = 0; i < count; ++i) {
        const b2BodyMoveEvent& event = events.moveEvents[i];
        uint8_t* record = out + static_cast<size_t>(i) * kMoveEventBytes;
        float f[4] = {
            static_cast<float>(static_cast<double>(event.transform.p.x) - originX),
            static_cast<float>(static_cast<double>(event.transform.p.y) - originY),
            event.transform.q.c,
            event.transform.q.s,
        };
        std::memcpy(record, f, sizeof(f));
        std::memcpy(record + 16, &event.bodyId, sizeof(b2BodyId));
        uint32_t userData = static_cast<uint32_t>(reinterpret_cast<uintptr_t>(event.userData));
        int32_t fellAsleep = event.fellAsleep ? 1 : 0;
        std::memcpy(record + 24, &userData, 4);
        std::memcpy(record + 28, &fellAsleep, 4);
    }
    return events.moveCount;
}

static_assert(sizeof(b2BodyId) == 8 && offsetof(b2BodyId, world0) == 4 && offsetof(b2BodyId, generation) == 6);

// ---------------------------------------------------------------------------------------------------------
// Particle buffer offsets
// ---------------------------------------------------------------------------------------------------------
enum ParticleBufferSlot {
    kParticleCount = 0,
    kPositions,
    kVelocities,
    kFlags,
    kGroupIndices,
    kWeights,
    kColors,
    kUserData,
    kExpirationTimes,
    kIndicesByExpirationTime,
    kContacts,
    kContactCount,
    kBodyContacts,
    kBodyContactCount,
    kPairs,
    kPairCount,
    kTriads,
    kTriadCount,
    kGumBonds,
    kGumBondCount,
    kParticleBufferSlotCount,
};

enum ParticleBufferFlag {
    kMutablePositions = 1,
    kMutableVelocities = 2,
    kRequestColors = 4,
    kRequestUserData = 8,
    kRequestExpirationTimes = 16,
    kRequestIndicesByExpirationTime = 32,
};

template <typename T>
int32_t offsetOf(const T* pointer) {
    return static_cast<int32_t>(reinterpret_cast<uintptr_t>(pointer));
}

int getParticleBufferOffsets(b2ParticleSystemId id, uint32_t outPtr, int flags) {
    int32_t* out = reinterpret_cast<int32_t*>(static_cast<uintptr_t>(outPtr));
    int count = b2ParticleSystem_GetParticleCount(id);
    out[kParticleCount] = count;
    out[kPositions] = offsetOf((flags & kMutablePositions) ? b2ParticleSystem_GetMutablePositions(id) : b2ParticleSystem_GetPositions(id));
    out[kVelocities] = offsetOf((flags & kMutableVelocities) ? b2ParticleSystem_GetMutableVelocities(id) : b2ParticleSystem_GetVelocities(id));
    out[kFlags] = offsetOf(b2ParticleSystem_GetFlags(id));
    out[kGroupIndices] = offsetOf(b2ParticleSystem_GetGroupIndices(id));
    out[kWeights] = offsetOf(b2ParticleSystem_GetWeights(id));
    out[kColors] = (flags & kRequestColors) ? offsetOf(b2ParticleSystem_GetColors(id)) : 0;
    out[kUserData] = (flags & kRequestUserData) ? offsetOf(b2ParticleSystem_GetParticleUserData(id)) : 0;
    out[kExpirationTimes] = (flags & kRequestExpirationTimes) ? offsetOf(b2ParticleSystem_GetExpirationTimes(id)) : 0;
    out[kIndicesByExpirationTime] = (flags & kRequestIndicesByExpirationTime) ? offsetOf(b2ParticleSystem_GetIndicesByExpirationTime(id)) : 0;
    out[kContacts] = offsetOf(b2ParticleSystem_GetContacts(id));
    out[kContactCount] = b2ParticleSystem_GetContactCount(id);
    out[kBodyContacts] = offsetOf(b2ParticleSystem_GetBodyContacts(id));
    out[kBodyContactCount] = b2ParticleSystem_GetBodyContactCount(id);
    out[kPairs] = offsetOf(b2ParticleSystem_GetPairs(id));
    out[kPairCount] = b2ParticleSystem_GetPairCount(id);
    out[kTriads] = offsetOf(b2ParticleSystem_GetTriads(id));
    out[kTriadCount] = b2ParticleSystem_GetTriadCount(id);
    out[kGumBonds] = offsetOf(b2ParticleSystem_GetGumBonds(id));
    out[kGumBondCount] = b2ParticleSystem_GetGumBondCount(id);
    return count;
}

EMSCRIPTEN_BINDINGS(hotpaths) {
    // ------------------------------------------------------------------------
    // Memory
    // ------------------------------------------------------------------------
    function("b2Scratch_GetPointer", +[]() -> uint32_t {
        return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(g_scratch));
    });
    function("b2Scratch_GetByteLength", +[]() -> int { return static_cast<int>(sizeof(g_scratch)); });
    function("b2Heap_GetPageCount", +[]() -> int { return static_cast<int>(__builtin_wasm_memory_size(0)); });
    function("b2Heap_RefreshViews", +[]() { b2js_refresh_heap_views(); });

    // ------------------------------------------------------------------------
    // World
    // ------------------------------------------------------------------------
    function("b2World_SetGravityXY", +[](b2WorldId worldId, float x, float y) {
        b2World_SetGravity(worldId, makeVec(x, y));
    });
    function("b2World_GetGravityInto", +[](b2WorldId worldId, uint32_t outPtr) {
        b2Vec2 g = b2World_GetGravity(worldId);
        double* out = outDoubles(outPtr);
        out[0] = g.x;
        out[1] = g.y;
    });
    // out: point x, y, normal x, y, fraction, shapeId index1, world0, generation, nodeVisits, leafVisits.
    // Nothing is written when nothing is hit.
    function("b2World_CastRayClosestXY", +[](b2WorldId worldId, double originX, double originY, float translationX,
                                             float translationY, const b2QueryFilter& filter, uint32_t outPtr) -> bool {
        b2RayResult result = b2World_CastRayClosest(worldId, makePos(originX, originY), makeVec(translationX, translationY), filter);
        if (!result.hit) return false;
        double* out = outDoubles(outPtr);
        out[0] = result.point.x;
        out[1] = result.point.y;
        out[2] = result.normal.x;
        out[3] = result.normal.y;
        out[4] = result.fraction;
        writeId(out + 5, result.shapeId.index1, result.shapeId.world0, result.shapeId.generation);
        out[8] = result.nodeVisits;
        out[9] = result.leafVisits;
        return true;
    });
    function("b2World_GetBodyMoveEventsInto", &getBodyMoveEventsInto);
    constant("B2_BODY_MOVE_EVENT_BYTES", kMoveEventBytes);

    // ------------------------------------------------------------------------
    // Body
    // ------------------------------------------------------------------------
    constant("B2_BODY_STATE_STRIDE", kBodyStateStride);
    function("b2Body_GetPositionInto", +[](b2BodyId bodyId, uint32_t outPtr) {
        b2Pos p = b2Body_GetPosition(bodyId);
        double* out = outDoubles(outPtr);
        out[0] = p.x;
        out[1] = p.y;
    });
    function("b2Body_GetRotationInto", +[](b2BodyId bodyId, uint32_t outPtr) {
        b2Rot q = b2Body_GetRotation(bodyId);
        double* out = outDoubles(outPtr);
        out[0] = q.c;
        out[1] = q.s;
    });
    function("b2Body_GetTransformInto", +[](b2BodyId bodyId, uint32_t outPtr) {
        b2WorldTransform xf = b2Body_GetTransform(bodyId);
        double* out = outDoubles(outPtr);
        out[0] = xf.p.x;
        out[1] = xf.p.y;
        out[2] = xf.q.c;
        out[3] = xf.q.s;
    });
    function("b2Body_GetLinearVelocityInto", +[](b2BodyId bodyId, uint32_t outPtr) {
        b2Vec2 v = b2Body_GetLinearVelocity(bodyId);
        double* out = outDoubles(outPtr);
        out[0] = v.x;
        out[1] = v.y;
    });
    // out: x, y, cos, sin, vx, vy, angular velocity, awake (1, 0, or -1 for an invalid id)
    function("b2Body_GetStateInto", +[](b2BodyId bodyId, uint32_t outPtr) {
        writeBodyState(outDoubles(outPtr), bodyId, 0.0, 0.0);
    });
    function("b2Body_GetWorldCenterInto", +[](b2BodyId bodyId, uint32_t outPtr) {
        b2Pos p = b2Body_GetWorldCenter(bodyId);
        double* out = outDoubles(outPtr);
        out[0] = p.x;
        out[1] = p.y;
    });
    function("b2Body_GetLocalCenterInto", +[](b2BodyId bodyId, uint32_t outPtr) {
        b2Vec2 p = b2Body_GetLocalCenter(bodyId);
        double* out = outDoubles(outPtr);
        out[0] = p.x;
        out[1] = p.y;
    });
    function("b2Body_GetWorldPointInto", +[](b2BodyId bodyId, float localX, float localY, uint32_t outPtr) {
        b2Pos p = b2Body_GetWorldPoint(bodyId, makeVec(localX, localY));
        double* out = outDoubles(outPtr);
        out[0] = p.x;
        out[1] = p.y;
    });
    function("b2Body_GetLocalPointInto", +[](b2BodyId bodyId, double worldX, double worldY, uint32_t outPtr) {
        b2Vec2 p = b2Body_GetLocalPoint(bodyId, makePos(worldX, worldY));
        double* out = outDoubles(outPtr);
        out[0] = p.x;
        out[1] = p.y;
    });
    function("b2Body_GetWorldVectorInto", +[](b2BodyId bodyId, float localX, float localY, uint32_t outPtr) {
        b2Vec2 v = b2Body_GetWorldVector(bodyId, makeVec(localX, localY));
        double* out = outDoubles(outPtr);
        out[0] = v.x;
        out[1] = v.y;
    });
    function("b2Body_GetLocalVectorInto", +[](b2BodyId bodyId, float worldX, float worldY, uint32_t outPtr) {
        b2Vec2 v = b2Body_GetLocalVector(bodyId, makeVec(worldX, worldY));
        double* out = outDoubles(outPtr);
        out[0] = v.x;
        out[1] = v.y;
    });
    function("b2Body_GetWorldPointVelocityInto", +[](b2BodyId bodyId, double worldX, double worldY, uint32_t outPtr) {
        b2Vec2 v = b2Body_GetWorldPointVelocity(bodyId, makePos(worldX, worldY));
        double* out = outDoubles(outPtr);
        out[0] = v.x;
        out[1] = v.y;
    });
    function("b2Body_GetLocalPointVelocityInto", +[](b2BodyId bodyId, float localX, float localY, uint32_t outPtr) {
        b2Vec2 v = b2Body_GetLocalPointVelocity(bodyId, makeVec(localX, localY));
        double* out = outDoubles(outPtr);
        out[0] = v.x;
        out[1] = v.y;
    });
    function("b2Body_SetLinearVelocityXY", +[](b2BodyId bodyId, float x, float y) {
        b2Body_SetLinearVelocity(bodyId, makeVec(x, y));
    });
    function("b2Body_SetTransformXY", +[](b2BodyId bodyId, double x, double y, float cosine, float sine) {
        b2Body_SetTransform(bodyId, makePos(x, y), makeRot(cosine, sine));
    });
    function("b2Body_SetTargetTransformXY", +[](b2BodyId bodyId, double x, double y, float cosine, float sine, float timeStep, bool wake) {
        b2WorldTransform target;
        target.p = makePos(x, y);
        target.q = makeRot(cosine, sine);
        b2Body_SetTargetTransform(bodyId, target, timeStep, wake);
    });
    function("b2Body_ApplyForceXY", +[](b2BodyId bodyId, float forceX, float forceY, double pointX, double pointY, bool wake) {
        b2Body_ApplyForce(bodyId, makeVec(forceX, forceY), makePos(pointX, pointY), wake);
    });
    function("b2Body_ApplyForceToCenterXY", +[](b2BodyId bodyId, float forceX, float forceY, bool wake) {
        b2Body_ApplyForceToCenter(bodyId, makeVec(forceX, forceY), wake);
    });
    function("b2Body_ApplyLinearImpulseXY", +[](b2BodyId bodyId, float impulseX, float impulseY, double pointX, double pointY, bool wake) {
        b2Body_ApplyLinearImpulse(bodyId, makeVec(impulseX, impulseY), makePos(pointX, pointY), wake);
    });
    function("b2Body_ApplyLinearImpulseToCenterXY", +[](b2BodyId bodyId, float impulseX, float impulseY, bool wake) {
        b2Body_ApplyLinearImpulseToCenter(bodyId, makeVec(impulseX, impulseY), wake);
    });

    class_<BodyStateBuffer>("BodyStateBuffer")
        .constructor<int>()
        .function("Add", &BodyStateBuffer::Add)
        .function("Set", &BodyStateBuffer::Set)
        .function("Remove", &BodyStateBuffer::Remove)
        .function("Clear", &BodyStateBuffer::Clear)
        .function("GetCount", &BodyStateBuffer::GetCount)
        .function("GetStride", &BodyStateBuffer::GetStride)
        .function("GetDataPointer", &BodyStateBuffer::GetDataPointer)
        .function("GetSlot", &BodyStateBuffer::GetSlot)
        .function("SetOrigin", &BodyStateBuffer::SetOrigin)
        .function("GetOriginX", &BodyStateBuffer::GetOriginX)
        .function("GetOriginY", &BodyStateBuffer::GetOriginY)
        .function("Update", &BodyStateBuffer::Update)
        .function("UpdateMoved", &BodyStateBuffer::UpdateMoved)
        .function("UpdateSlot", &BodyStateBuffer::UpdateSlot)
        ;

    // ------------------------------------------------------------------------
    // Shape
    // ------------------------------------------------------------------------
    function("b2Shape_ApplyWindXY", +[](b2ShapeId shapeId, float windX, float windY, float drag, float lift, bool wake) {
        b2Shape_ApplyWind(shapeId, makeVec(windX, windY), drag, lift, wake);
    });
    function("b2Shape_ApplyBuoyancyXY", +[](b2ShapeId shapeId, float normalX, float normalY, double surfaceX, double surfaceY,
                                            float density, float velocityX, float velocityY, float linearDrag, float angularDrag,
                                            bool wake) {
        b2Shape_ApplyBuoyancy(shapeId, makeVec(normalX, normalY), makePos(surfaceX, surfaceY), density,
                              makeVec(velocityX, velocityY), linearDrag, angularDrag, wake);
    });
    function("b2Shape_ApplyBuoyancyWithGravityXY", +[](b2ShapeId shapeId, float normalX, float normalY, double surfaceX,
                                                       double surfaceY, float density, float velocityX, float velocityY,
                                                       float linearDrag, float angularDrag, float gravityX, float gravityY,
                                                       bool wake) {
        b2Shape_ApplyBuoyancyWithGravity(shapeId, makeVec(normalX, normalY), makePos(surfaceX, surfaceY), density,
                                         makeVec(velocityX, velocityY), linearDrag, angularDrag, makeVec(gravityX, gravityY), wake);
    });

    // ------------------------------------------------------------------------
    // Joints
    // ------------------------------------------------------------------------
    // out: joint id index1, world0, generation
    function("b2CreatePogoJointInto", +[](b2WorldId worldId, const b2PogoJointDef& def, uint32_t outPtr) {
        b2JointId id = b2CreatePogoJoint(worldId, &def);
        writeId(outDoubles(outPtr), id.index1, id.world0, id.generation);
    });
    function("b2CreateMoverJointInto", +[](b2WorldId worldId, const b2MoverJointDef& def, uint32_t outPtr) {
        b2JointId id = b2CreateMoverJoint(worldId, &def);
        writeId(outDoubles(outPtr), id.index1, id.world0, id.generation);
    });
    function("b2CreateMotorJointInto", +[](b2WorldId worldId, const b2MotorJointDef& def, uint32_t outPtr) {
        b2JointId id = b2CreateMotorJoint(worldId, &def);
        writeId(outDoubles(outPtr), id.index1, id.world0, id.generation);
    });
    function("b2Joint_SetLocalFrameAXY", +[](b2JointId jointId, float x, float y, float cosine, float sine) {
        b2Joint_SetLocalFrameA(jointId, b2Transform{makeVec(x, y), makeRot(cosine, sine)});
    });
    function("b2Joint_SetLocalFrameBXY", +[](b2JointId jointId, float x, float y, float cosine, float sine) {
        b2Joint_SetLocalFrameB(jointId, b2Transform{makeVec(x, y), makeRot(cosine, sine)});
    });
    // out: force x, y, torque
    function("b2Joint_GetConstraintForceInto", +[](b2JointId jointId, uint32_t outPtr) {
        b2Vec2 f = b2Joint_GetConstraintForce(jointId);
        double* out = outDoubles(outPtr);
        out[0] = f.x;
        out[1] = f.y;
        out[2] = b2Joint_GetConstraintTorque(jointId);
    });
    // out: current length, current speed, impulse
    function("b2PogoJoint_GetStateInto", +[](b2JointId jointId, uint32_t outPtr) {
        double* out = outDoubles(outPtr);
        out[0] = b2PogoJoint_GetCurrentLength(jointId);
        out[1] = b2PogoJoint_GetCurrentSpeed(jointId);
        out[2] = b2PogoJoint_GetImpulse(jointId);
    });
    function("b2MoverJoint_SetLinearVelocityXY", +[](b2JointId jointId, float x, float y) {
        b2MoverJoint_SetLinearVelocity(jointId, makeVec(x, y));
    });
    function("b2MoverJoint_SetMaxVelocityForceXY", +[](b2JointId jointId, float x, float y) {
        b2MoverJoint_SetMaxVelocityForce(jointId, makeVec(x, y));
    });
    function("b2MotorJoint_SetLinearVelocityXY", +[](b2JointId jointId, float x, float y) {
        b2MotorJoint_SetLinearVelocity(jointId, makeVec(x, y));
    });

    // ------------------------------------------------------------------------
    // Particles
    // ------------------------------------------------------------------------
    enum_<ParticleBufferSlot>("b2ParticleBufferSlot", enum_value_type::number)
        .value("particleCount", kParticleCount)
        .value("positions", kPositions)
        .value("velocities", kVelocities)
        .value("flags", kFlags)
        .value("groupIndices", kGroupIndices)
        .value("weights", kWeights)
        .value("colors", kColors)
        .value("userData", kUserData)
        .value("expirationTimes", kExpirationTimes)
        .value("indicesByExpirationTime", kIndicesByExpirationTime)
        .value("contacts", kContacts)
        .value("contactCount", kContactCount)
        .value("bodyContacts", kBodyContacts)
        .value("bodyContactCount", kBodyContactCount)
        .value("pairs", kPairs)
        .value("pairCount", kPairCount)
        .value("triads", kTriads)
        .value("triadCount", kTriadCount)
        .value("gumBonds", kGumBonds)
        .value("gumBondCount", kGumBondCount)
        .value("slotCount", kParticleBufferSlotCount)
        ;
    enum_<ParticleBufferFlag>("b2ParticleBufferFlag", enum_value_type::number)
        .value("mutablePositions", kMutablePositions)
        .value("mutableVelocities", kMutableVelocities)
        .value("requestColors", kRequestColors)
        .value("requestUserData", kRequestUserData)
        .value("requestExpirationTimes", kRequestExpirationTimes)
        .value("requestIndicesByExpirationTime", kRequestIndicesByExpirationTime)
        ;
    function("b2ParticleSystem_GetBufferOffsets", &getParticleBufferOffsets);
    function("b2ParticleSystem_MarkPositionsDirty", +[](b2ParticleSystemId id) {
        b2ParticleSystem_GetMutablePositions(id);
    });
    function("b2ParticleSystem_MarkVelocitiesDirty", +[](b2ParticleSystemId id) {
        b2ParticleSystem_GetMutableVelocities(id);
    });
    // rgba: r | g << 8 | b << 16 | a << 24 (the byte order of the colors buffer)
    function("b2ParticleSystem_CreateParticleXY", +[](b2ParticleSystemId id, float x, float y, float vx, float vy,
                                                      uint32_t flags, uint32_t rgba, float lifetime) -> int {
        b2ParticleDef def = b2DefaultParticleDef();
        def.flags = flags;
        def.position = makeVec(x, y);
        def.velocity = makeVec(vx, vy);
        def.color = b2ParticleColor{static_cast<uint8_t>(rgba), static_cast<uint8_t>(rgba >> 8),
                                    static_cast<uint8_t>(rgba >> 16), static_cast<uint8_t>(rgba >> 24)};
        def.lifetime = lifetime;
        return b2ParticleSystem_CreateParticle(id, &def);
    });
    function("b2ParticleSystem_ApplyForceXY", +[](b2ParticleSystemId id, int index, float x, float y) {
        b2ParticleSystem_ApplyForce(id, index, makeVec(x, y));
    });
    function("b2ParticleSystem_ApplyLinearImpulseXY", +[](b2ParticleSystemId id, int index, float x, float y) {
        b2ParticleSystem_ApplyLinearImpulse(id, index, makeVec(x, y));
    });
    // out: center x, y, linear velocity x, y, angular velocity, mass, inertia
    function("b2ParticleGroup_GetStateInto", +[](b2ParticleGroupId groupId, uint32_t outPtr) {
        double* out = outDoubles(outPtr);
        b2Vec2 c = b2ParticleGroup_GetCenter(groupId);
        b2Vec2 v = b2ParticleGroup_GetLinearVelocity(groupId);
        out[0] = c.x;
        out[1] = c.y;
        out[2] = v.x;
        out[3] = v.y;
        out[4] = b2ParticleGroup_GetAngularVelocity(groupId);
        out[5] = b2ParticleGroup_GetMass(groupId);
        out[6] = b2ParticleGroup_GetInertia(groupId);
    });
    // out: x, y, cos, sin
    function("b2ParticleGroup_GetTransformInto", +[](b2ParticleGroupId groupId, uint32_t outPtr) {
        b2Transform xf = b2ParticleGroup_GetTransform(groupId);
        double* out = outDoubles(outPtr);
        out[0] = xf.p.x;
        out[1] = xf.p.y;
        out[2] = xf.q.c;
        out[3] = xf.q.s;
    });
    // out: cos, sin. Returns false (nothing written) when the group has no rotation (b2ParticleGroup_ComputeRotation)
    function("b2ParticleGroup_ComputeRotationInto", +[](b2ParticleGroupId groupId, uint32_t outPtr) -> bool {
        b2Rot q;
        if (!b2ParticleGroup_ComputeRotation(groupId, &q)) return false;
        double* out = outDoubles(outPtr);
        out[0] = q.c;
        out[1] = q.s;
        return true;
    });
    function("b2ParticleGroup_GetLinearVelocityFromPointInto", +[](b2ParticleGroupId groupId, float x, float y, uint32_t outPtr) {
        b2Vec2 v = b2ParticleGroup_GetLinearVelocityFromPoint(groupId, makeVec(x, y));
        double* out = outDoubles(outPtr);
        out[0] = v.x;
        out[1] = v.y;
    });
    function("b2ParticleGroup_ApplyForceXY", +[](b2ParticleGroupId groupId, float x, float y) {
        b2ParticleGroup_ApplyForce(groupId, makeVec(x, y));
    });
    function("b2ParticleGroup_ApplyLinearImpulseXY", +[](b2ParticleGroupId groupId, float x, float y) {
        b2ParticleGroup_ApplyLinearImpulse(groupId, makeVec(x, y));
    });

    // ------------------------------------------------------------------------
    // ...From: the floating point arguments of the XY variants, read as float64 from inPtr
    // ------------------------------------------------------------------------
    // [x, y]
    function("b2World_SetGravityFrom", +[](b2WorldId worldId, uint32_t inPtr) {
        const double* a = inDoubles(inPtr);
        b2World_SetGravity(worldId, makeVec(f(a[0]), f(a[1])));
    });
    // [originX, originY, translationX, translationY], results as b2World_CastRayClosestXY (outPtr may be inPtr)
    function("b2World_CastRayClosestFrom", +[](b2WorldId worldId, uint32_t inPtr, const b2QueryFilter& filter, uint32_t outPtr) -> bool {
        const double* a = inDoubles(inPtr);
        b2RayResult result = b2World_CastRayClosest(worldId, makePos(a[0], a[1]), makeVec(f(a[2]), f(a[3])), filter);
        if (!result.hit) return false;
        double* out = outDoubles(outPtr);
        out[0] = result.point.x;
        out[1] = result.point.y;
        out[2] = result.normal.x;
        out[3] = result.normal.y;
        out[4] = result.fraction;
        writeId(out + 5, result.shapeId.index1, result.shapeId.world0, result.shapeId.generation);
        out[8] = result.nodeVisits;
        out[9] = result.leafVisits;
        return true;
    });
    // point or vector [x, y] in, [x, y] out (outPtr may be inPtr)
    function("b2Body_GetWorldPointFrom", +[](b2BodyId bodyId, uint32_t inPtr, uint32_t outPtr) {
        const double* a = inDoubles(inPtr);
        b2Pos p = b2Body_GetWorldPoint(bodyId, makeVec(f(a[0]), f(a[1])));
        double* out = outDoubles(outPtr);
        out[0] = p.x;
        out[1] = p.y;
    });
    function("b2Body_GetLocalPointFrom", +[](b2BodyId bodyId, uint32_t inPtr, uint32_t outPtr) {
        const double* a = inDoubles(inPtr);
        b2Vec2 p = b2Body_GetLocalPoint(bodyId, makePos(a[0], a[1]));
        double* out = outDoubles(outPtr);
        out[0] = p.x;
        out[1] = p.y;
    });
    function("b2Body_GetWorldVectorFrom", +[](b2BodyId bodyId, uint32_t inPtr, uint32_t outPtr) {
        const double* a = inDoubles(inPtr);
        b2Vec2 v = b2Body_GetWorldVector(bodyId, makeVec(f(a[0]), f(a[1])));
        double* out = outDoubles(outPtr);
        out[0] = v.x;
        out[1] = v.y;
    });
    function("b2Body_GetLocalVectorFrom", +[](b2BodyId bodyId, uint32_t inPtr, uint32_t outPtr) {
        const double* a = inDoubles(inPtr);
        b2Vec2 v = b2Body_GetLocalVector(bodyId, makeVec(f(a[0]), f(a[1])));
        double* out = outDoubles(outPtr);
        out[0] = v.x;
        out[1] = v.y;
    });
    function("b2Body_GetWorldPointVelocityFrom", +[](b2BodyId bodyId, uint32_t inPtr, uint32_t outPtr) {
        const double* a = inDoubles(inPtr);
        b2Vec2 v = b2Body_GetWorldPointVelocity(bodyId, makePos(a[0], a[1]));
        double* out = outDoubles(outPtr);
        out[0] = v.x;
        out[1] = v.y;
    });
    function("b2Body_GetLocalPointVelocityFrom", +[](b2BodyId bodyId, uint32_t inPtr, uint32_t outPtr) {
        const double* a = inDoubles(inPtr);
        b2Vec2 v = b2Body_GetLocalPointVelocity(bodyId, makeVec(f(a[0]), f(a[1])));
        double* out = outDoubles(outPtr);
        out[0] = v.x;
        out[1] = v.y;
    });
    // [vx, vy]
    function("b2Body_SetLinearVelocityFrom", +[](b2BodyId bodyId, uint32_t inPtr) {
        const double* a = inDoubles(inPtr);
        b2Body_SetLinearVelocity(bodyId, makeVec(f(a[0]), f(a[1])));
    });
    // [angular velocity]
    function("b2Body_SetAngularVelocityFrom", +[](b2BodyId bodyId, uint32_t inPtr) {
        b2Body_SetAngularVelocity(bodyId, f(inDoubles(inPtr)[0]));
    });
    // [x, y, cos, sin]
    function("b2Body_SetTransformFrom", +[](b2BodyId bodyId, uint32_t inPtr) {
        const double* a = inDoubles(inPtr);
        b2Body_SetTransform(bodyId, makePos(a[0], a[1]), makeRot(f(a[2]), f(a[3])));
    });
    // [x, y, cos, sin, timeStep]
    function("b2Body_SetTargetTransformFrom", +[](b2BodyId bodyId, uint32_t inPtr, bool wake) {
        const double* a = inDoubles(inPtr);
        b2WorldTransform target;
        target.p = makePos(a[0], a[1]);
        target.q = makeRot(f(a[2]), f(a[3]));
        b2Body_SetTargetTransform(bodyId, target, f(a[4]), wake);
    });
    // [x, y, pointX, pointY]
    function("b2Body_ApplyForceFrom", +[](b2BodyId bodyId, uint32_t inPtr, bool wake) {
        const double* a = inDoubles(inPtr);
        b2Body_ApplyForce(bodyId, makeVec(f(a[0]), f(a[1])), makePos(a[2], a[3]), wake);
    });
    function("b2Body_ApplyLinearImpulseFrom", +[](b2BodyId bodyId, uint32_t inPtr, bool wake) {
        const double* a = inDoubles(inPtr);
        b2Body_ApplyLinearImpulse(bodyId, makeVec(f(a[0]), f(a[1])), makePos(a[2], a[3]), wake);
    });
    // [x, y]
    function("b2Body_ApplyForceToCenterFrom", +[](b2BodyId bodyId, uint32_t inPtr, bool wake) {
        const double* a = inDoubles(inPtr);
        b2Body_ApplyForceToCenter(bodyId, makeVec(f(a[0]), f(a[1])), wake);
    });
    function("b2Body_ApplyLinearImpulseToCenterFrom", +[](b2BodyId bodyId, uint32_t inPtr, bool wake) {
        const double* a = inDoubles(inPtr);
        b2Body_ApplyLinearImpulseToCenter(bodyId, makeVec(f(a[0]), f(a[1])), wake);
    });
    // [torque] / [impulse]
    function("b2Body_ApplyTorqueFrom", +[](b2BodyId bodyId, uint32_t inPtr, bool wake) {
        b2Body_ApplyTorque(bodyId, f(inDoubles(inPtr)[0]), wake);
    });
    function("b2Body_ApplyAngularImpulseFrom", +[](b2BodyId bodyId, uint32_t inPtr, bool wake) {
        b2Body_ApplyAngularImpulse(bodyId, f(inDoubles(inPtr)[0]), wake);
    });
    // [windX, windY, drag, lift]
    function("b2Shape_ApplyWindFrom", +[](b2ShapeId shapeId, uint32_t inPtr, bool wake) {
        const double* a = inDoubles(inPtr);
        b2Shape_ApplyWind(shapeId, makeVec(f(a[0]), f(a[1])), f(a[2]), f(a[3]), wake);
    });
    // [normalX, normalY, surfaceX, surfaceY, density, velocityX, velocityY, linearDrag, angularDrag]
    function("b2Shape_ApplyBuoyancyFrom", +[](b2ShapeId shapeId, uint32_t inPtr, bool wake) {
        const double* a = inDoubles(inPtr);
        b2Shape_ApplyBuoyancy(shapeId, makeVec(f(a[0]), f(a[1])), makePos(a[2], a[3]), f(a[4]), makeVec(f(a[5]), f(a[6])),
                              f(a[7]), f(a[8]), wake);
    });
    // [normalX, normalY, surfaceX, surfaceY, density, velocityX, velocityY, linearDrag, angularDrag, gravityX, gravityY]
    function("b2Shape_ApplyBuoyancyWithGravityFrom", +[](b2ShapeId shapeId, uint32_t inPtr, bool wake) {
        const double* a = inDoubles(inPtr);
        b2Shape_ApplyBuoyancyWithGravity(shapeId, makeVec(f(a[0]), f(a[1])), makePos(a[2], a[3]), f(a[4]),
                                         makeVec(f(a[5]), f(a[6])), f(a[7]), f(a[8]), makeVec(f(a[9]), f(a[10])), wake);
    });
    // [x, y, cos, sin]
    function("b2Joint_SetLocalFrameAFrom", +[](b2JointId jointId, uint32_t inPtr) {
        const double* a = inDoubles(inPtr);
        b2Joint_SetLocalFrameA(jointId, b2Transform{makeVec(f(a[0]), f(a[1])), makeRot(f(a[2]), f(a[3]))});
    });
    function("b2Joint_SetLocalFrameBFrom", +[](b2JointId jointId, uint32_t inPtr) {
        const double* a = inDoubles(inPtr);
        b2Joint_SetLocalFrameB(jointId, b2Transform{makeVec(f(a[0]), f(a[1])), makeRot(f(a[2]), f(a[3]))});
    });
    // [x, y]
    function("b2MoverJoint_SetLinearVelocityFrom", +[](b2JointId jointId, uint32_t inPtr) {
        const double* a = inDoubles(inPtr);
        b2MoverJoint_SetLinearVelocity(jointId, makeVec(f(a[0]), f(a[1])));
    });
    function("b2MoverJoint_SetMaxVelocityForceFrom", +[](b2JointId jointId, uint32_t inPtr) {
        const double* a = inDoubles(inPtr);
        b2MoverJoint_SetMaxVelocityForce(jointId, makeVec(f(a[0]), f(a[1])));
    });
    function("b2MotorJoint_SetLinearVelocityFrom", +[](b2JointId jointId, uint32_t inPtr) {
        const double* a = inDoubles(inPtr);
        b2MotorJoint_SetLinearVelocity(jointId, makeVec(f(a[0]), f(a[1])));
    });
    // A pogo joint from a definition whose varying members come from inPtr, for character controllers
    // that rebuild the joint every step: [localFrameA x, y, cos, sin, localFrameB x, y, cos, sin,
    // normal x, y, hertz, dampingRatio, restLength, maxTensionForce, maxCompressionForce, impulse,
    // velocity] (B2_POGO_JOINT_FROM_VALUES). The bodies, flags and user data come from def, which is not
    // modified. Writes the joint id [index1, world0, generation] at outPtr.
    function("b2CreatePogoJointFrom", +[](b2WorldId worldId, const b2PogoJointDef& def, uint32_t inPtr, uint32_t outPtr) {
        const double* a = inDoubles(inPtr);
        b2PogoJointDef d = def;
        d.base.localFrameA = b2Transform{makeVec(f(a[0]), f(a[1])), makeRot(f(a[2]), f(a[3]))};
        d.base.localFrameB = b2Transform{makeVec(f(a[4]), f(a[5])), makeRot(f(a[6]), f(a[7]))};
        d.normal = makeVec(f(a[8]), f(a[9]));
        d.hertz = f(a[10]);
        d.dampingRatio = f(a[11]);
        d.restLength = f(a[12]);
        d.maxTensionForce = f(a[13]);
        d.maxCompressionForce = f(a[14]);
        d.impulse = f(a[15]);
        d.velocity = f(a[16]);
        b2JointId id = b2CreatePogoJoint(worldId, &d);
        writeId(outDoubles(outPtr), id.index1, id.world0, id.generation);
    });
    constant("B2_POGO_JOINT_FROM_VALUES", 17);
    // [x, y, vx, vy, flags, rgba, lifetime]: all the arguments of b2ParticleSystem_CreateParticleXY, the
    // integers too (an rgba word with alpha >= 64 is not a small integer and would allocate as well)
    function("b2ParticleSystem_CreateParticleFrom", +[](b2ParticleSystemId id, uint32_t inPtr) -> int {
        const double* a = inDoubles(inPtr);
        b2ParticleDef def = b2DefaultParticleDef();
        uint32_t rgba = static_cast<uint32_t>(a[5]);
        def.flags = static_cast<uint32_t>(a[4]);
        def.position = makeVec(f(a[0]), f(a[1]));
        def.velocity = makeVec(f(a[2]), f(a[3]));
        def.color = b2ParticleColor{static_cast<uint8_t>(rgba), static_cast<uint8_t>(rgba >> 8),
                                    static_cast<uint8_t>(rgba >> 16), static_cast<uint8_t>(rgba >> 24)};
        def.lifetime = f(a[6]);
        return b2ParticleSystem_CreateParticle(id, &def);
    });
    // [x, y]
    function("b2ParticleSystem_ApplyForceFrom", +[](b2ParticleSystemId id, int index, uint32_t inPtr) {
        const double* a = inDoubles(inPtr);
        b2ParticleSystem_ApplyForce(id, index, makeVec(f(a[0]), f(a[1])));
    });
    function("b2ParticleSystem_ApplyLinearImpulseFrom", +[](b2ParticleSystemId id, int index, uint32_t inPtr) {
        const double* a = inDoubles(inPtr);
        b2ParticleSystem_ApplyLinearImpulse(id, index, makeVec(f(a[0]), f(a[1])));
    });
    function("b2ParticleGroup_ApplyForceFrom", +[](b2ParticleGroupId groupId, uint32_t inPtr) {
        const double* a = inDoubles(inPtr);
        b2ParticleGroup_ApplyForce(groupId, makeVec(f(a[0]), f(a[1])));
    });
    function("b2ParticleGroup_ApplyLinearImpulseFrom", +[](b2ParticleGroupId groupId, uint32_t inPtr) {
        const double* a = inDoubles(inPtr);
        b2ParticleGroup_ApplyLinearImpulse(groupId, makeVec(f(a[0]), f(a[1])));
    });
    // [x, y] in, [vx, vy] out (outPtr may be inPtr)
    function("b2ParticleGroup_GetLinearVelocityFromPointFrom", +[](b2ParticleGroupId groupId, uint32_t inPtr, uint32_t outPtr) {
        const double* a = inDoubles(inPtr);
        b2Vec2 v = b2ParticleGroup_GetLinearVelocityFromPoint(groupId, makeVec(f(a[0]), f(a[1])));
        double* out = outDoubles(outPtr);
        out[0] = v.x;
        out[1] = v.y;
    });
}
