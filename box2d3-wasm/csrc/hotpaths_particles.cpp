// Zero-garbage helpers for the particle system, with the conventions of hotpaths.cpp (README:
// "Zero-garbage hot paths"). b2ParticleSystem_GetBufferOffsets writes int32 byte offsets and counts of all
// particle buffers in one call, replacing the typed array view getters.
#include "hotpaths.h"

#include <box2d/box2d.h>
#include <box2d/particle.h>
#include <emscripten/bind.h>
#include <cstdint>

using namespace emscripten;
using namespace hotpaths;

namespace {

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

} // namespace

EMSCRIPTEN_BINDINGS(hotpaths_particles) {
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
