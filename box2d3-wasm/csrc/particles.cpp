// Bindings for the particle system (LiquidFun for Box2D v3, see box2d/include/box2d/particle.h).
//
// Buffer getters return typed array views straight over wasm memory (zero copy). A view is only
// valid until the next b2World_Step, particle or group creation/destruction, or wasm heap growth,
// so fetch the views again every frame. See the README section "Particles" for the details.
#include <box2d/box2d.h>
#include <box2d/math_functions.h>
#include <box2cpp/box2cpp.h>
#include "particles.h"
#include <emscripten.h>
#include <emscripten/bind.h>
#include <algorithm>
#include <cstddef>
#include <vector>

using namespace emscripten;
using namespace b2;

namespace {

// Same convention as glue.cpp: user data pointers are plain integers from 0 to 2^32 - 1.
inline double userDataToNumber(const void* userData) {
    return static_cast<double>(reinterpret_cast<uintptr_t>(userData));
}

inline void* numberToUserData(double value) {
    return reinterpret_cast<void*>(static_cast<uintptr_t>(value));
}

// emscripten::val subtypes, so the generated TypeScript declarations name the real JS types.
EMSCRIPTEN_DECLARE_VAL_TYPE(Float32ArrayView);
EMSCRIPTEN_DECLARE_VAL_TYPE(Uint8ArrayView);
EMSCRIPTEN_DECLARE_VAL_TYPE(Uint32ArrayView);
EMSCRIPTEN_DECLARE_VAL_TYPE(Int32ArrayView);
EMSCRIPTEN_DECLARE_VAL_TYPE(ParticleQueryCallback);
EMSCRIPTEN_DECLARE_VAL_TYPE(ParticleCastCallback);
EMSCRIPTEN_DECLARE_VAL_TYPE(ParticleContactObject);
EMSCRIPTEN_DECLARE_VAL_TYPE(ParticleBodyContactObject);
EMSCRIPTEN_DECLARE_VAL_TYPE(ParticlePairObject);
EMSCRIPTEN_DECLARE_VAL_TYPE(ParticleTriadObject);
EMSCRIPTEN_DECLARE_VAL_TYPE(ParticleGroupIdArray);
EMSCRIPTEN_DECLARE_VAL_TYPE(PointArray);
EMSCRIPTEN_DECLARE_VAL_TYPE(PointsInput);

// The views below expose the C structs as 4 byte words. Guard the layout we document.
static_assert(sizeof(void*) == 4, "particle user data views assume wasm32");
static_assert(sizeof(b2ParticleColor) == 4);
static_assert(sizeof(b2Vec2) == 8);

constexpr int kContactWords = 6;
static_assert(sizeof(b2ParticleContact) == 4 * kContactWords);
static_assert(offsetof(b2ParticleContact, indexA) == 0 && offsetof(b2ParticleContact, indexB) == 4);
static_assert(offsetof(b2ParticleContact, flags) == 8 && offsetof(b2ParticleContact, weight) == 12);
static_assert(offsetof(b2ParticleContact, normal) == 16);

constexpr int kBodyContactWords = 7;
static_assert(sizeof(b2ParticleBodyContact) == 4 * kBodyContactWords);
static_assert(offsetof(b2ParticleBodyContact, particleIndex) == 0 && offsetof(b2ParticleBodyContact, shapeId) == 4);
static_assert(offsetof(b2ParticleBodyContact, weight) == 12 && offsetof(b2ParticleBodyContact, normal) == 16);
static_assert(offsetof(b2ParticleBodyContact, mass) == 24);
static_assert(offsetof(b2ShapeId, index1) == 0 && offsetof(b2ShapeId, world0) == 4 && offsetof(b2ShapeId, generation) == 6);

constexpr int kPairWords = 5;
static_assert(sizeof(b2ParticlePair) == 4 * kPairWords);
static_assert(offsetof(b2ParticlePair, flags) == 8 && offsetof(b2ParticlePair, strength) == 12);
static_assert(offsetof(b2ParticlePair, distance) == 16);

constexpr int kTriadWords = 15;
static_assert(sizeof(b2ParticleTriad) == 4 * kTriadWords);
static_assert(offsetof(b2ParticleTriad, flags) == 12 && offsetof(b2ParticleTriad, strength) == 16);
static_assert(offsetof(b2ParticleTriad, pa) == 20 && offsetof(b2ParticleTriad, pb) == 28 && offsetof(b2ParticleTriad, pc) == 36);
static_assert(offsetof(b2ParticleTriad, ka) == 44 && offsetof(b2ParticleTriad, s) == 56);

template <typename View, typename T>
View makeView(const T* data, int count) {
    if (data == nullptr || count <= 0) {
        // Still a view over wasm memory, so the type (and its buffer) match the non-empty case.
        static const T empty{};
        return View(val(typed_memory_view(0, &empty)));
    }
    return View(val(typed_memory_view(static_cast<size_t>(count), data)));
}

int particleCount(b2ParticleSystemId systemId) {
    return b2ParticleSystem_GetParticleCount(systemId);
}

Float32ArrayView positionsView(b2ParticleSystemId id) {
    return makeView<Float32ArrayView>(reinterpret_cast<const float*>(b2ParticleSystem_GetPositions(id)), 2 * particleCount(id));
}
Float32ArrayView velocitiesView(b2ParticleSystemId id) {
    return makeView<Float32ArrayView>(reinterpret_cast<const float*>(b2ParticleSystem_GetVelocities(id)), 2 * particleCount(id));
}
Float32ArrayView mutablePositionsView(b2ParticleSystemId id) {
    return makeView<Float32ArrayView>(reinterpret_cast<const float*>(b2ParticleSystem_GetMutablePositions(id)), 2 * particleCount(id));
}
Float32ArrayView mutableVelocitiesView(b2ParticleSystemId id) {
    return makeView<Float32ArrayView>(reinterpret_cast<const float*>(b2ParticleSystem_GetMutableVelocities(id)), 2 * particleCount(id));
}
Uint8ArrayView colorsView(b2ParticleSystemId id) {
    return makeView<Uint8ArrayView>(reinterpret_cast<const uint8_t*>(b2ParticleSystem_GetColors(id)), 4 * particleCount(id));
}
Uint32ArrayView flagsView(b2ParticleSystemId id) {
    return makeView<Uint32ArrayView>(b2ParticleSystem_GetFlags(id), particleCount(id));
}
Float32ArrayView weightsView(b2ParticleSystemId id) {
    return makeView<Float32ArrayView>(b2ParticleSystem_GetWeights(id), particleCount(id));
}
Uint32ArrayView userDataView(b2ParticleSystemId id) {
    return makeView<Uint32ArrayView>(reinterpret_cast<const uint32_t*>(b2ParticleSystem_GetParticleUserData(id)), particleCount(id));
}
Int32ArrayView groupIndicesView(b2ParticleSystemId id) {
    return makeView<Int32ArrayView>(b2ParticleSystem_GetGroupIndices(id), particleCount(id));
}
Int32ArrayView expirationTimesView(b2ParticleSystemId id) {
    return makeView<Int32ArrayView>(b2ParticleSystem_GetExpirationTimes(id), particleCount(id));
}
Int32ArrayView indicesByExpirationTimeView(b2ParticleSystemId id) {
    return makeView<Int32ArrayView>(b2ParticleSystem_GetIndicesByExpirationTime(id), particleCount(id));
}
Int32ArrayView contactsView(b2ParticleSystemId id) {
    return makeView<Int32ArrayView>(reinterpret_cast<const int32_t*>(b2ParticleSystem_GetContacts(id)),
        kContactWords * b2ParticleSystem_GetContactCount(id));
}
Int32ArrayView bodyContactsView(b2ParticleSystemId id) {
    return makeView<Int32ArrayView>(reinterpret_cast<const int32_t*>(b2ParticleSystem_GetBodyContacts(id)),
        kBodyContactWords * b2ParticleSystem_GetBodyContactCount(id));
}
Int32ArrayView pairsView(b2ParticleSystemId id) {
    return makeView<Int32ArrayView>(reinterpret_cast<const int32_t*>(b2ParticleSystem_GetPairs(id)),
        kPairWords * b2ParticleSystem_GetPairCount(id));
}
// Gum bonds: b2ParticlePair records like the pairs (distance is the rest length)
Int32ArrayView gumBondsView(b2ParticleSystemId id) {
    return makeView<Int32ArrayView>(reinterpret_cast<const int32_t*>(b2ParticleSystem_GetGumBonds(id)),
        kPairWords * b2ParticleSystem_GetGumBondCount(id));
}
Int32ArrayView triadsView(b2ParticleSystemId id) {
    return makeView<Int32ArrayView>(reinterpret_cast<const int32_t*>(b2ParticleSystem_GetTriads(id)),
        kTriadWords * b2ParticleSystem_GetTriadCount(id));
}

val pointObject(b2Vec2 v) {
    val point = val::object();
    point.set("x", v.x);
    point.set("y", v.y);
    return point;
}

// Per element copies of the structured buffers. Out of range indices return null.
ParticleContactObject contactAt(b2ParticleSystemId id, int index) {
    if (index < 0 || index >= b2ParticleSystem_GetContactCount(id)) return ParticleContactObject(val::null());
    const b2ParticleContact& c = b2ParticleSystem_GetContacts(id)[index];
    val result = val::object();
    result.set("indexA", c.indexA);
    result.set("indexB", c.indexB);
    result.set("flags", c.flags);
    result.set("weight", c.weight);
    result.set("normal", pointObject(c.normal));
    return ParticleContactObject(result);
}

ParticleBodyContactObject bodyContactAt(b2ParticleSystemId id, int index) {
    if (index < 0 || index >= b2ParticleSystem_GetBodyContactCount(id)) return ParticleBodyContactObject(val::null());
    const b2ParticleBodyContact& c = b2ParticleSystem_GetBodyContacts(id)[index];
    val result = val::object();
    result.set("particleIndex", c.particleIndex);
    result.set("shapeId", c.shapeId);
    result.set("weight", c.weight);
    result.set("normal", pointObject(c.normal));
    result.set("mass", c.mass);
    return ParticleBodyContactObject(result);
}

ParticlePairObject pairObject(const b2ParticlePair& p) {
    val result = val::object();
    result.set("indexA", p.indexA);
    result.set("indexB", p.indexB);
    result.set("flags", p.flags);
    result.set("strength", p.strength);
    result.set("distance", p.distance);
    return ParticlePairObject(result);
}

ParticlePairObject pairAt(b2ParticleSystemId id, int index) {
    if (index < 0 || index >= b2ParticleSystem_GetPairCount(id)) return ParticlePairObject(val::null());
    return pairObject(b2ParticleSystem_GetPairs(id)[index]);
}

ParticlePairObject gumBondAt(b2ParticleSystemId id, int index) {
    if (index < 0 || index >= b2ParticleSystem_GetGumBondCount(id)) return ParticlePairObject(val::null());
    return pairObject(b2ParticleSystem_GetGumBonds(id)[index]);
}

ParticleTriadObject triadAt(b2ParticleSystemId id, int index) {
    if (index < 0 || index >= b2ParticleSystem_GetTriadCount(id)) return ParticleTriadObject(val::null());
    const b2ParticleTriad& t = b2ParticleSystem_GetTriads(id)[index];
    val result = val::object();
    result.set("indexA", t.indexA);
    result.set("indexB", t.indexB);
    result.set("indexC", t.indexC);
    result.set("flags", t.flags);
    result.set("strength", t.strength);
    result.set("pa", pointObject(t.pa));
    result.set("pb", pointObject(t.pb));
    result.set("pc", pointObject(t.pc));
    result.set("ka", t.ka);
    result.set("kb", t.kb);
    result.set("kc", t.kc);
    result.set("s", t.s);
    return ParticleTriadObject(result);
}

ParticleGroupIdArray groupIds(b2ParticleSystemId id, int capacity) {
    val result = val::array();
    if (capacity <= 0) return ParticleGroupIdArray(result);
    std::vector<b2ParticleGroupId> ids(capacity);
    int count = b2ParticleSystem_GetParticleGroups(id, ids.data(), capacity);
    for (int i = 0; i < count; ++i) {
        result.set(i, ids[i]);
    }
    return ParticleGroupIdArray(result);
}

// JS query callbacks. They run on the calling (main) thread: particle queries never run in tasks.
bool particleQueryCallback(int particleIndex, void* context) {
    auto* callback = reinterpret_cast<val*>(context);
    return (*callback)(particleIndex).as<bool>();
}

float particleCastCallback(int particleIndex, b2Vec2 point, b2Vec2 normal, float fraction, void* context) {
    auto* callback = reinterpret_cast<val*>(context);
    return (*callback)(particleIndex, pointObject(point), pointObject(normal), fraction).as<float>();
}

void overlapAABB(b2ParticleSystemId id, const b2AABB& aabb, ParticleQueryCallback callback) {
    val fn = callback;
    b2ParticleSystem_OverlapAABB(id, aabb, particleQueryCallback, &fn);
}

void overlapShape(b2ParticleSystemId id, const b2ShapeProxy* proxy, const b2Transform& transform, ParticleQueryCallback callback) {
    val fn = callback;
    b2ParticleSystem_OverlapShape(id, proxy, transform, particleQueryCallback, &fn);
}

void castRay(b2ParticleSystemId id, const b2Vec2& origin, const b2Vec2& translation, ParticleCastCallback callback) {
    val fn = callback;
    b2ParticleSystem_CastRay(id, origin, translation, particleCastCallback, &fn);
}

std::vector<b2Vec2> readPoints(const val& points) {
    std::vector<b2Vec2> result;
    if (points.isNull() || points.isUndefined()) return result;
    int length = points["length"].as<int>();
    if (points["BYTES_PER_ELEMENT"].isUndefined()) {
        // an array of {x, y}
        result.resize(length);
        for (int i = 0; i < length; ++i) {
            val point = points[i];
            result[i] = b2Vec2{point["x"].as<float>(), point["y"].as<float>()};
        }
    } else {
        // a typed array (or array of numbers) of interleaved x, y
        std::vector<float> xy = convertJSArrayToNumberVector<float>(points);
        result.resize(xy.size() / 2);
        for (size_t i = 0; i < result.size(); ++i) {
            result[i] = b2Vec2{xy[2 * i], xy[2 * i + 1]};
        }
    }
    return result;
}

} // namespace

namespace {

b2ParticleGroupId createGroup(b2ParticleSystemId id, const ParticleGroupDef& def) {
    b2ParticleGroupDef resolved = def.Resolve();
    return b2CreateParticleGroup(id, &resolved);
}

} // namespace

JsParticleSystem* JsParticleSystem::Create(World& world, const b2ParticleSystemDef& def) {
    auto* system = new JsParticleSystem();
    static_cast<ParticleSystem&>(*system) = world.CreateParticleSystem(Tags::OwningHandle{}, def);
    return system;
}

JsParticleGroup* JsParticleGroup::Wrap(b2ParticleGroupId groupId) {
    auto* group = new JsParticleGroup();
    group->id = groupId;
    return group;
}

// Pointers to the b2ParticleGroupDef members, typed as members of the derived ParticleGroupDef.
#define GROUP_FIELD(NAME) static_cast<decltype(b2ParticleGroupDef::NAME) ParticleGroupDef::*>(&b2ParticleGroupDef::NAME)
#define B2_SYSTEM_FN(NAME) function("b2ParticleSystem_" #NAME, &b2ParticleSystem_##NAME)
#define B2_SYSTEM_PROPERTY(NAME) B2_SYSTEM_FN(Set##NAME); B2_SYSTEM_FN(Get##NAME)

EMSCRIPTEN_BINDINGS(particles) {
    register_type<Float32ArrayView>("Float32Array");
    register_type<Uint8ArrayView>("Uint8Array");
    register_type<Uint32ArrayView>("Uint32Array");
    register_type<Int32ArrayView>("Int32Array");
    register_type<ParticleQueryCallback>("b2ParticleQueryFcn",
        "(particleIndex: number) => boolean");
    register_type<ParticleCastCallback>("b2ParticleCastResultFcn",
        "(particleIndex: number, point: {x: number, y: number}, normal: {x: number, y: number}, fraction: number) => number");
    register_type<ParticleContactObject>("b2ParticleContact",
        "{indexA: number, indexB: number, flags: number, weight: number, normal: {x: number, y: number}} | null");
    register_type<ParticleBodyContactObject>("b2ParticleBodyContact",
        "{particleIndex: number, shapeId: b2ShapeId, weight: number, normal: {x: number, y: number}, mass: number} | null");
    register_type<ParticlePairObject>("b2ParticlePair",
        "{indexA: number, indexB: number, flags: number, strength: number, distance: number} | null");
    register_type<ParticleTriadObject>("b2ParticleTriad",
        "{indexA: number, indexB: number, indexC: number, flags: number, strength: number, pa: {x: number, y: number}, pb: {x: number, y: number}, pc: {x: number, y: number}, ka: number, kb: number, kc: number, s: number} | null");
    register_type<ParticleGroupIdArray>("b2ParticleGroupId[]");
    register_type<PointArray>("{x: number, y: number}[]");
    register_type<PointsInput>("{x: number, y: number}[] | Float32Array | number[]");

    // Number of 4 byte words per element in the structured buffer views.
    constant("B2_PARTICLE_CONTACT_WORDS", kContactWords);
    constant("B2_PARTICLE_BODY_CONTACT_WORDS", kBodyContactWords);
    constant("B2_PARTICLE_PAIR_WORDS", kPairWords);
    constant("B2_PARTICLE_TRIAD_WORDS", kTriadWords);

    // ------------------------------------------------------------------------
    // Flags, ids and definitions
    // ------------------------------------------------------------------------
    // Plain numbers, combine them with |.
    enum_<b2ParticleFlag>("b2ParticleFlag", enum_value_type::number)
        .value("b2_waterParticle", b2_waterParticle)
        .value("b2_zombieParticle", b2_zombieParticle)
        .value("b2_wallParticle", b2_wallParticle)
        .value("b2_springParticle", b2_springParticle)
        .value("b2_elasticParticle", b2_elasticParticle)
        .value("b2_viscousParticle", b2_viscousParticle)
        .value("b2_powderParticle", b2_powderParticle)
        .value("b2_tensileParticle", b2_tensileParticle)
        .value("b2_colorMixingParticle", b2_colorMixingParticle)
        .value("b2_barrierParticle", b2_barrierParticle)
        .value("b2_staticPressureParticle", b2_staticPressureParticle)
        .value("b2_reactiveParticle", b2_reactiveParticle)
        .value("b2_repulsiveParticle", b2_repulsiveParticle)
        .value("b2_gumParticle", b2_gumParticle)
        .value("b2_adhesiveParticle", b2_adhesiveParticle)
        ;

    enum_<b2ParticleGroupFlag>("b2ParticleGroupFlag", enum_value_type::number)
        .value("b2_solidParticleGroup", b2_solidParticleGroup)
        .value("b2_rigidParticleGroup", b2_rigidParticleGroup)
        .value("b2_particleGroupCanBeEmpty", b2_particleGroupCanBeEmpty)
        ;

    value_object<b2ParticleSystemId>("b2ParticleSystemId")
        .field("index1", &b2ParticleSystemId::index1)
        .field("world0", &b2ParticleSystemId::world0)
        .field("generation", &b2ParticleSystemId::generation)
        ;

    value_object<b2ParticleGroupId>("b2ParticleGroupId")
        .field("index1", &b2ParticleGroupId::index1)
        .field("world0", &b2ParticleGroupId::world0)
        .field("generation", &b2ParticleGroupId::generation)
        ;

    class_<b2ParticleColor>("b2ParticleColor")
        .constructor()
        .constructor(+[](uint8_t r, uint8_t g, uint8_t b, uint8_t a) -> b2ParticleColor { return b2ParticleColor{r, g, b, a}; })
        .property("r", &b2ParticleColor::r)
        .property("g", &b2ParticleColor::g)
        .property("b", &b2ParticleColor::b)
        .property("a", &b2ParticleColor::a)
        .function("Set", +[](b2ParticleColor& self, uint8_t r, uint8_t g, uint8_t b, uint8_t a) -> b2ParticleColor& {
            self = b2ParticleColor{r, g, b, a};
            return self;
        }, return_value_policy::reference())
        ;

    function("b2DefaultParticleSystemDef", &b2DefaultParticleSystemDef);
    class_<b2ParticleSystemDef>("b2ParticleSystemDef")
        .constructor()
        .constructor<const b2ParticleSystemDef&>()
        .property("origin", &b2ParticleSystemDef::origin, return_value_policy::reference())
        .property("radius", &b2ParticleSystemDef::radius)
        .property("density", &b2ParticleSystemDef::density)
        .property("gravityScale", &b2ParticleSystemDef::gravityScale)
        .property("pressureStrength", &b2ParticleSystemDef::pressureStrength)
        .property("dampingStrength", &b2ParticleSystemDef::dampingStrength)
        .property("elasticStrength", &b2ParticleSystemDef::elasticStrength)
        .property("springStrength", &b2ParticleSystemDef::springStrength)
        .property("viscousStrength", &b2ParticleSystemDef::viscousStrength)
        .property("surfaceTensionPressureStrength", &b2ParticleSystemDef::surfaceTensionPressureStrength)
        .property("surfaceTensionNormalStrength", &b2ParticleSystemDef::surfaceTensionNormalStrength)
        .property("repulsiveStrength", &b2ParticleSystemDef::repulsiveStrength)
        .property("powderStrength", &b2ParticleSystemDef::powderStrength)
        .property("ejectionStrength", &b2ParticleSystemDef::ejectionStrength)
        .property("staticPressureStrength", &b2ParticleSystemDef::staticPressureStrength)
        .property("staticPressureRelaxation", &b2ParticleSystemDef::staticPressureRelaxation)
        .property("staticPressureIterations", &b2ParticleSystemDef::staticPressureIterations)
        .property("colorMixingStrength", &b2ParticleSystemDef::colorMixingStrength)
        .property("lifetimeGranularity", &b2ParticleSystemDef::lifetimeGranularity)
        .property("destroyByAge", &b2ParticleSystemDef::destroyByAge)
        .property("maxCount", &b2ParticleSystemDef::maxCount)
        .property("strictContactCheck", &b2ParticleSystemDef::strictContactCheck)
        .property("gumStrength", &b2ParticleSystemDef::gumStrength)
        .property("gumBreakStretch", &b2ParticleSystemDef::gumBreakStretch)
        .property("gumPlasticity", &b2ParticleSystemDef::gumPlasticity)
        .property("gumMaxBonds", &b2ParticleSystemDef::gumMaxBonds)
        .property("gumBondDistance", &b2ParticleSystemDef::gumBondDistance)
        .property("adhesionStrength", &b2ParticleSystemDef::adhesionStrength)
        .property("iterationCount", &b2ParticleSystemDef::iterationCount)
        .property("filter", &b2ParticleSystemDef::filter, return_value_policy::reference())
        .property("userData",
            +[](const b2ParticleSystemDef& self) { return userDataToNumber(self.userData); },
            +[](b2ParticleSystemDef& self, double value) { self.userData = numberToUserData(value); })
        .property("internalValue", &b2ParticleSystemDef::internalValue)
        ;

    function("b2DefaultParticleDef", &b2DefaultParticleDef);
    class_<b2ParticleDef>("b2ParticleDef")
        .constructor()
        .constructor<const b2ParticleDef&>()
        .property("flags", &b2ParticleDef::flags)
        .property("position", &b2ParticleDef::position, return_value_policy::reference())
        .property("velocity", &b2ParticleDef::velocity, return_value_policy::reference())
        .property("color", &b2ParticleDef::color, return_value_policy::reference())
        .property("lifetime", &b2ParticleDef::lifetime)
        .property("userData",
            +[](const b2ParticleDef& self) { return userDataToNumber(self.userData); },
            +[](b2ParticleDef& self, double value) { self.userData = numberToUserData(value); })
        .property("groupId", &b2ParticleDef::groupId)
        .property("internalValue", &b2ParticleDef::internalValue)
        ;

    // Returns a b2ParticleGroupDef that owns its explicit positions (see SetPositions).
    function("b2DefaultParticleGroupDef", +[]() -> ParticleGroupDef { return ParticleGroupDef(); });
    class_<ParticleGroupDef>("b2ParticleGroupDef")
        .constructor()
        .constructor<const ParticleGroupDef&>()
        .property("flags", GROUP_FIELD(flags))
        .property("groupFlags", GROUP_FIELD(groupFlags))
        .property("position", GROUP_FIELD(position), return_value_policy::reference())
        .property("rotation", GROUP_FIELD(rotation), return_value_policy::reference())
        .property("linearVelocity", GROUP_FIELD(linearVelocity), return_value_policy::reference())
        .property("angularVelocity", GROUP_FIELD(angularVelocity))
        .property("color", GROUP_FIELD(color), return_value_policy::reference())
        .property("strength", GROUP_FIELD(strength))
        // Convex region to fill, in group local coordinates. count = 0 means none. See b2MakeProxy,
        // b2MakePolygonProxy and b2ShapeProxy.SetPoints.
        .property("shape", GROUP_FIELD(shape), return_value_policy::reference())
        .property("stride", GROUP_FIELD(stride))
        // Explicit particle positions in group local coordinates: an array of {x, y} or a
        // Float32Array (or number array) of interleaved x, y. The points are copied.
        .function("SetPositions", +[](ParticleGroupDef& self, const PointsInput& points) {
            self.positionStorage = readPoints(points);
            self.positionCount = static_cast<int>(self.positionStorage.size());
        })
        .function("GetPositions", +[](const ParticleGroupDef& self) -> PointArray {
            val result = val::array();
            for (size_t i = 0; i < self.positionStorage.size(); ++i) {
                result.set(i, pointObject(self.positionStorage[i]));
            }
            return PointArray(result);
        })
        .property("positionCount", +[](const ParticleGroupDef& self) { return static_cast<int>(self.positionStorage.size()); })
        .property("lifetime", GROUP_FIELD(lifetime))
        .property("userData",
            +[](const ParticleGroupDef& self) { return userDataToNumber(self.userData); },
            +[](ParticleGroupDef& self, double value) { self.userData = numberToUserData(value); })
        .property("groupId", GROUP_FIELD(groupId))
        .property("internalValue", GROUP_FIELD(internalValue))
        ;

    // Proxy helpers for group shapes and the shape based particle functions.
    function("b2MakePolygonProxy", +[](const b2Polygon& polygon) -> b2ShapeProxy {
        return b2MakeProxy(polygon.vertices, polygon.count, polygon.radius);
    });
    function("b2ShapeProxy_SetPoints", +[](b2ShapeProxy& proxy, const PointsInput& points) {
        std::vector<b2Vec2> list = readPoints(points);
        int count = std::min(static_cast<int>(list.size()), B2_MAX_POLYGON_VERTICES);
        for (int i = 0; i < count; ++i) {
            proxy.points[i] = list[i];
        }
        proxy.count = count;
    });

    function("b2CalculateParticleIterations", &b2CalculateParticleIterations);

    // ------------------------------------------------------------------------
    // Particle system (C API)
    // ------------------------------------------------------------------------
    function("b2CreateParticleSystem", &b2CreateParticleSystem, allow_raw_pointers());
    function("b2DestroyParticleSystem", &b2DestroyParticleSystem);
    B2_SYSTEM_FN(IsValid);
    B2_SYSTEM_FN(GetWorld);
    B2_SYSTEM_FN(GetOrigin);
    B2_SYSTEM_FN(SetPaused);
    B2_SYSTEM_FN(IsPaused);
    B2_SYSTEM_PROPERTY(Radius);
    B2_SYSTEM_PROPERTY(Density);
    B2_SYSTEM_PROPERTY(GravityScale);
    B2_SYSTEM_PROPERTY(PressureStrength);
    B2_SYSTEM_PROPERTY(DampingStrength);
    B2_SYSTEM_PROPERTY(IterationCount);
    B2_SYSTEM_PROPERTY(MaxParticleCount);
    B2_SYSTEM_PROPERTY(Filter);
    B2_SYSTEM_PROPERTY(ElasticStrength);
    B2_SYSTEM_PROPERTY(SpringStrength);
    B2_SYSTEM_PROPERTY(ViscousStrength);
    B2_SYSTEM_PROPERTY(SurfaceTensionPressureStrength);
    B2_SYSTEM_PROPERTY(SurfaceTensionNormalStrength);
    B2_SYSTEM_PROPERTY(RepulsiveStrength);
    B2_SYSTEM_PROPERTY(PowderStrength);
    B2_SYSTEM_PROPERTY(EjectionStrength);
    B2_SYSTEM_PROPERTY(StaticPressureStrength);
    B2_SYSTEM_PROPERTY(StaticPressureRelaxation);
    B2_SYSTEM_PROPERTY(StaticPressureIterations);
    B2_SYSTEM_PROPERTY(ColorMixingStrength);
    B2_SYSTEM_PROPERTY(StrictContactCheck);
    B2_SYSTEM_PROPERTY(DestructionByAge);
    B2_SYSTEM_PROPERTY(GumStrength);
    B2_SYSTEM_PROPERTY(GumBreakStretch);
    B2_SYSTEM_PROPERTY(GumPlasticity);
    B2_SYSTEM_PROPERTY(GumMaxBonds);
    B2_SYSTEM_PROPERTY(GumBondDistance);
    B2_SYSTEM_PROPERTY(AdhesionStrength);
    function("b2ParticleSystem_SetUserData", +[](b2ParticleSystemId id, double value) { b2ParticleSystem_SetUserData(id, numberToUserData(value)); });
    function("b2ParticleSystem_GetUserData", +[](b2ParticleSystemId id) { return userDataToNumber(b2ParticleSystem_GetUserData(id)); });

    // Particles. Indices are only valid until the next step or particle creation/destruction.
    function("b2ParticleSystem_CreateParticle", &b2ParticleSystem_CreateParticle, allow_raw_pointers());
    B2_SYSTEM_FN(DestroyParticle);
    B2_SYSTEM_FN(DestroyOldestParticle);
    function("b2ParticleSystem_DestroyParticlesInShape", +[](b2ParticleSystemId id, const b2ShapeProxy& proxy, const b2Transform& transform) {
        return b2ParticleSystem_DestroyParticlesInShape(id, &proxy, transform);
    });
    B2_SYSTEM_FN(GetParticleCount);
    B2_SYSTEM_FN(SetParticleFlags);
    B2_SYSTEM_FN(GetParticleFlags);
    B2_SYSTEM_FN(GetParticleGroup);
    B2_SYSTEM_FN(GetParticlePosition);
    B2_SYSTEM_FN(SetParticlePosition);
    B2_SYSTEM_FN(GetParticleVelocity);
    B2_SYSTEM_FN(SetParticleVelocity);
    B2_SYSTEM_FN(SetParticleLifetime);
    B2_SYSTEM_FN(GetParticleLifetime);
    B2_SYSTEM_FN(ExpirationTimeToLifetime);
    B2_SYSTEM_FN(GetAllParticleFlags);
    B2_SYSTEM_FN(GetAllGroupFlags);
    B2_SYSTEM_FN(ApplyForce);
    B2_SYSTEM_FN(ApplyForceRange);
    B2_SYSTEM_FN(ApplyLinearImpulse);
    B2_SYSTEM_FN(ApplyLinearImpulseRange);
    B2_SYSTEM_FN(ComputeAABB);
    B2_SYSTEM_FN(ComputeCollisionEnergy);

    // Stable references to particles across steps.
    B2_SYSTEM_FN(GetParticleHandle);
    B2_SYSTEM_FN(GetParticleIndex);
    B2_SYSTEM_FN(ReleaseParticleHandle);

    // Zero copy buffer views. Fetch them again after every step, particle or group creation or
    // destruction, and wasm heap growth.
    function("b2ParticleSystem_GetPositions", &positionsView);
    function("b2ParticleSystem_GetVelocities", &velocitiesView);
    function("b2ParticleSystem_GetMutablePositions", &mutablePositionsView);
    function("b2ParticleSystem_GetMutableVelocities", &mutableVelocitiesView);
    function("b2ParticleSystem_GetColors", &colorsView);
    function("b2ParticleSystem_GetFlags", &flagsView);
    function("b2ParticleSystem_GetWeights", &weightsView);
    function("b2ParticleSystem_GetParticleUserData", &userDataView);
    function("b2ParticleSystem_GetGroupIndices", &groupIndicesView);
    function("b2ParticleSystem_GetExpirationTimes", &expirationTimesView);
    function("b2ParticleSystem_GetIndicesByExpirationTime", &indicesByExpirationTimeView);
    function("b2ParticleSystem_GetContacts", &contactsView);
    function("b2ParticleSystem_GetBodyContacts", &bodyContactsView);
    function("b2ParticleSystem_GetPairs", &pairsView);
    function("b2ParticleSystem_GetTriads", &triadsView);
    // Gum bonds, B2_PARTICLE_PAIR_WORDS words each: indexA, indexB, flags, strength and distance (the
    // rest length) as float32 bits. Read the endpoints at words 0 and 1 to draw gum strings.
    function("b2ParticleSystem_GetGumBonds", &gumBondsView);
    B2_SYSTEM_FN(GetGumBondCount);
    function("b2ParticleSystem_GetGumBond", &gumBondAt);
    B2_SYSTEM_FN(GetContactCount);
    B2_SYSTEM_FN(GetBodyContactCount);
    B2_SYSTEM_FN(GetPairCount);
    B2_SYSTEM_FN(GetTriadCount);
    // Copies of single elements of the structured buffers (null when out of range).
    function("b2ParticleSystem_GetContact", &contactAt);
    function("b2ParticleSystem_GetBodyContact", &bodyContactAt);
    function("b2ParticleSystem_GetPair", &pairAt);
    function("b2ParticleSystem_GetTriad", &triadAt);

    // Queries. The callbacks run synchronously on the calling thread.
    function("b2ParticleSystem_OverlapAABB", &overlapAABB);
    function("b2ParticleSystem_OverlapShape", &overlapShape, allow_raw_pointers());
    function("b2ParticleSystem_CastRay", &castRay);

    // ------------------------------------------------------------------------
    // Particle groups (C API)
    // ------------------------------------------------------------------------
    function("b2CreateParticleGroup", &createGroup);
    function("b2DestroyParticleGroup", &b2DestroyParticleGroup);
    function("b2JoinParticleGroups", &b2JoinParticleGroups);
    function("b2SplitParticleGroup", &b2SplitParticleGroup);
    B2_SYSTEM_FN(GetParticleGroupCount);
    function("b2ParticleSystem_GetParticleGroups", &groupIds);
    function("b2ParticleGroup_IsValid", &b2ParticleGroup_IsValid);
    function("b2ParticleGroup_GetParticleSystem", &b2ParticleGroup_GetParticleSystem);
    function("b2ParticleGroup_GetParticleCount", &b2ParticleGroup_GetParticleCount);
    function("b2ParticleGroup_GetFlags", &b2ParticleGroup_GetFlags);
    function("b2ParticleGroup_SetFlags", &b2ParticleGroup_SetFlags);
    function("b2ParticleGroup_SetUserData", +[](b2ParticleGroupId id, double value) { b2ParticleGroup_SetUserData(id, numberToUserData(value)); });
    function("b2ParticleGroup_GetUserData", +[](b2ParticleGroupId id) { return userDataToNumber(b2ParticleGroup_GetUserData(id)); });
    function("b2ParticleGroup_GetMass", &b2ParticleGroup_GetMass);
    function("b2ParticleGroup_GetInertia", &b2ParticleGroup_GetInertia);
    function("b2ParticleGroup_GetCenter", &b2ParticleGroup_GetCenter);
    function("b2ParticleGroup_GetLinearVelocity", &b2ParticleGroup_GetLinearVelocity);
    function("b2ParticleGroup_GetAngularVelocity", &b2ParticleGroup_GetAngularVelocity);
    function("b2ParticleGroup_GetLinearVelocityFromPoint", &b2ParticleGroup_GetLinearVelocityFromPoint);
    function("b2ParticleGroup_GetTransform", &b2ParticleGroup_GetTransform);
    function("b2ParticleGroup_ApplyForce", &b2ParticleGroup_ApplyForce);
    function("b2ParticleGroup_ApplyLinearImpulse", &b2ParticleGroup_ApplyLinearImpulse);
    function("b2ParticleGroup_DestroyParticles", &b2ParticleGroup_DestroyParticles);
    function("b2ParticleGroup_GetAllParticleFlags", &b2ParticleGroup_GetAllParticleFlags);
    function("b2StoreParticleSystemId", +[](b2ParticleSystemId id) -> uint64_t {
        return (static_cast<uint64_t>(static_cast<uint32_t>(id.index1)) << 32) | (static_cast<uint64_t>(id.world0) << 16) | id.generation;
    });
    function("b2LoadParticleSystemId", +[](uint64_t x) -> b2ParticleSystemId {
        return b2ParticleSystemId{static_cast<int32_t>(x >> 32), static_cast<uint16_t>(x >> 16), static_cast<uint16_t>(x)};
    });
    function("b2StoreParticleGroupId", +[](b2ParticleGroupId id) -> uint64_t {
        return (static_cast<uint64_t>(static_cast<uint32_t>(id.index1)) << 32) | (static_cast<uint64_t>(id.world0) << 16) | id.generation;
    });
    function("b2LoadParticleGroupId", +[](uint64_t x) -> b2ParticleGroupId {
        return b2ParticleGroupId{static_cast<int32_t>(x >> 32), static_cast<uint16_t>(x >> 16), static_cast<uint16_t>(x)};
    });

    // ------------------------------------------------------------------------
    // Class API (box2cpp). Create systems with World.CreateParticleSystem and groups with
    // ParticleSystem.CreateParticleGroup. Methods that return other objects return ids, which
    // work with the C API functions.
    // ------------------------------------------------------------------------
    class_<BasicParticleSystemInterface<ParticleSystem, false>>("BasicParticleSystemInterface");
    class_<JsParticleSystem, base<BasicParticleSystemInterface<ParticleSystem, false>>>("ParticleSystem")
        .constructor<>()
        .function("GetId", +[](const JsParticleSystem& self) -> b2ParticleSystemId { return self.Handle(); })
        .function("Destroy", &ParticleSystem::Destroy)
        .function("IsValid", &ParticleSystem::IsValid)
        .function("GetWorld", +[](const JsParticleSystem& self) { return b2ParticleSystem_GetWorld(self.Handle()); })
        .function("GetOrigin", &ParticleSystem::GetOrigin)
        .function("SetPaused", &ParticleSystem::SetPaused)
        .function("IsPaused", &ParticleSystem::IsPaused)
        .function("SetRadius", &ParticleSystem::SetRadius)
        .function("GetRadius", &ParticleSystem::GetRadius)
        .function("SetDensity", &ParticleSystem::SetDensity)
        .function("GetDensity", &ParticleSystem::GetDensity)
        .function("SetGravityScale", &ParticleSystem::SetGravityScale)
        .function("GetGravityScale", &ParticleSystem::GetGravityScale)
        .function("SetPressureStrength", &ParticleSystem::SetPressureStrength)
        .function("GetPressureStrength", &ParticleSystem::GetPressureStrength)
        .function("SetDampingStrength", &ParticleSystem::SetDampingStrength)
        .function("GetDampingStrength", &ParticleSystem::GetDampingStrength)
        .function("SetIterationCount", &ParticleSystem::SetIterationCount)
        .function("GetIterationCount", &ParticleSystem::GetIterationCount)
        .function("SetMaxParticleCount", &ParticleSystem::SetMaxParticleCount)
        .function("GetMaxParticleCount", &ParticleSystem::GetMaxParticleCount)
        .function("SetFilter", &ParticleSystem::SetFilter)
        .function("GetFilter", &ParticleSystem::GetFilter)
        .function("SetElasticStrength", &ParticleSystem::SetElasticStrength)
        .function("GetElasticStrength", &ParticleSystem::GetElasticStrength)
        .function("SetSpringStrength", &ParticleSystem::SetSpringStrength)
        .function("GetSpringStrength", &ParticleSystem::GetSpringStrength)
        .function("SetViscousStrength", &ParticleSystem::SetViscousStrength)
        .function("GetViscousStrength", &ParticleSystem::GetViscousStrength)
        .function("SetSurfaceTensionPressureStrength", &ParticleSystem::SetSurfaceTensionPressureStrength)
        .function("GetSurfaceTensionPressureStrength", &ParticleSystem::GetSurfaceTensionPressureStrength)
        .function("SetSurfaceTensionNormalStrength", &ParticleSystem::SetSurfaceTensionNormalStrength)
        .function("GetSurfaceTensionNormalStrength", &ParticleSystem::GetSurfaceTensionNormalStrength)
        .function("SetRepulsiveStrength", &ParticleSystem::SetRepulsiveStrength)
        .function("GetRepulsiveStrength", &ParticleSystem::GetRepulsiveStrength)
        .function("SetPowderStrength", &ParticleSystem::SetPowderStrength)
        .function("GetPowderStrength", &ParticleSystem::GetPowderStrength)
        .function("SetEjectionStrength", &ParticleSystem::SetEjectionStrength)
        .function("GetEjectionStrength", &ParticleSystem::GetEjectionStrength)
        .function("SetStaticPressureStrength", &ParticleSystem::SetStaticPressureStrength)
        .function("GetStaticPressureStrength", &ParticleSystem::GetStaticPressureStrength)
        .function("SetStaticPressureRelaxation", &ParticleSystem::SetStaticPressureRelaxation)
        .function("GetStaticPressureRelaxation", &ParticleSystem::GetStaticPressureRelaxation)
        .function("SetStaticPressureIterations", &ParticleSystem::SetStaticPressureIterations)
        .function("GetStaticPressureIterations", &ParticleSystem::GetStaticPressureIterations)
        .function("SetColorMixingStrength", &ParticleSystem::SetColorMixingStrength)
        .function("GetColorMixingStrength", &ParticleSystem::GetColorMixingStrength)
        .function("SetStrictContactCheck", &ParticleSystem::SetStrictContactCheck)
        .function("GetStrictContactCheck", &ParticleSystem::GetStrictContactCheck)
        .function("SetDestructionByAge", &ParticleSystem::SetDestructionByAge)
        .function("GetDestructionByAge", &ParticleSystem::GetDestructionByAge)
        // Gum and adhesion (not in the generated box2cpp interface yet)
        .function("SetGumStrength", +[](JsParticleSystem& self, float value) { b2ParticleSystem_SetGumStrength(self.Handle(), value); })
        .function("GetGumStrength", +[](const JsParticleSystem& self) { return b2ParticleSystem_GetGumStrength(self.Handle()); })
        .function("SetGumBreakStretch", +[](JsParticleSystem& self, float value) { b2ParticleSystem_SetGumBreakStretch(self.Handle(), value); })
        .function("GetGumBreakStretch", +[](const JsParticleSystem& self) { return b2ParticleSystem_GetGumBreakStretch(self.Handle()); })
        .function("SetGumPlasticity", +[](JsParticleSystem& self, float value) { b2ParticleSystem_SetGumPlasticity(self.Handle(), value); })
        .function("GetGumPlasticity", +[](const JsParticleSystem& self) { return b2ParticleSystem_GetGumPlasticity(self.Handle()); })
        .function("SetGumMaxBonds", +[](JsParticleSystem& self, int value) { b2ParticleSystem_SetGumMaxBonds(self.Handle(), value); })
        .function("GetGumMaxBonds", +[](const JsParticleSystem& self) { return b2ParticleSystem_GetGumMaxBonds(self.Handle()); })
        .function("SetGumBondDistance", +[](JsParticleSystem& self, float value) { b2ParticleSystem_SetGumBondDistance(self.Handle(), value); })
        .function("GetGumBondDistance", +[](const JsParticleSystem& self) { return b2ParticleSystem_GetGumBondDistance(self.Handle()); })
        .function("SetAdhesionStrength", +[](JsParticleSystem& self, float value) { b2ParticleSystem_SetAdhesionStrength(self.Handle(), value); })
        .function("GetAdhesionStrength", +[](const JsParticleSystem& self) { return b2ParticleSystem_GetAdhesionStrength(self.Handle()); })
        .function("GetGumBonds", +[](const JsParticleSystem& self) { return gumBondsView(self.Handle()); })
        .function("GetGumBondCount", +[](const JsParticleSystem& self) { return b2ParticleSystem_GetGumBondCount(self.Handle()); })
        .function("GetGumBond", +[](const JsParticleSystem& self, int index) { return gumBondAt(self.Handle(), index); })
        .function("SetUserData", +[](JsParticleSystem& self, double value) { self.SetUserData(numberToUserData(value)); })
        .function("GetUserData", +[](const JsParticleSystem& self) { return userDataToNumber(self.GetUserData()); })
        .function("CreateParticle", &ParticleSystem::CreateParticle)
        .function("DestroyParticle", &ParticleSystem::DestroyParticle)
        .function("DestroyOldestParticle", &ParticleSystem::DestroyOldestParticle)
        .function("DestroyParticlesInShape", &ParticleSystem::DestroyParticlesInShape)
        .function("GetParticleCount", &ParticleSystem::GetParticleCount)
        .function("SetParticleFlags", &ParticleSystem::SetParticleFlags)
        .function("GetParticleFlags", &ParticleSystem::GetParticleFlags)
        .function("GetParticleGroup", +[](const JsParticleSystem& self, int index) { return b2ParticleSystem_GetParticleGroup(self.Handle(), index); })
        .function("GetParticlePosition", &ParticleSystem::GetParticlePosition)
        .function("SetParticlePosition", &ParticleSystem::SetParticlePosition)
        .function("GetParticleVelocity", &ParticleSystem::GetParticleVelocity)
        .function("SetParticleVelocity", &ParticleSystem::SetParticleVelocity)
        .function("SetParticleLifetime", &ParticleSystem::SetParticleLifetime)
        .function("GetParticleLifetime", &ParticleSystem::GetParticleLifetime)
        .function("ExpirationTimeToLifetime", &ParticleSystem::ExpirationTimeToLifetime)
        .function("GetAllParticleFlags", &ParticleSystem::GetAllParticleFlags)
        .function("GetAllGroupFlags", &ParticleSystem::GetAllGroupFlags)
        .function("ApplyForce", &ParticleSystem::ApplyForce)
        .function("ApplyForceRange", &ParticleSystem::ApplyForceRange)
        .function("ApplyLinearImpulse", &ParticleSystem::ApplyLinearImpulse)
        .function("ApplyLinearImpulseRange", &ParticleSystem::ApplyLinearImpulseRange)
        .function("ComputeAABB", &ParticleSystem::ComputeAABB)
        .function("ComputeCollisionEnergy", &ParticleSystem::ComputeCollisionEnergy)
        .function("GetParticleHandle", &ParticleSystem::GetParticleHandle)
        .function("GetParticleIndex", &ParticleSystem::GetParticleIndex)
        .function("ReleaseParticleHandle", &ParticleSystem::ReleaseParticleHandle)
        .function("GetPositions", +[](const JsParticleSystem& self) { return positionsView(self.Handle()); })
        .function("GetVelocities", +[](const JsParticleSystem& self) { return velocitiesView(self.Handle()); })
        .function("GetMutablePositions", +[](JsParticleSystem& self) { return mutablePositionsView(self.Handle()); })
        .function("GetMutableVelocities", +[](JsParticleSystem& self) { return mutableVelocitiesView(self.Handle()); })
        .function("GetColors", +[](const JsParticleSystem& self) { return colorsView(self.Handle()); })
        .function("GetFlags", +[](const JsParticleSystem& self) { return flagsView(self.Handle()); })
        .function("GetWeights", +[](const JsParticleSystem& self) { return weightsView(self.Handle()); })
        .function("GetParticleUserData", +[](const JsParticleSystem& self) { return userDataView(self.Handle()); })
        .function("GetGroupIndices", +[](const JsParticleSystem& self) { return groupIndicesView(self.Handle()); })
        .function("GetExpirationTimes", +[](const JsParticleSystem& self) { return expirationTimesView(self.Handle()); })
        .function("GetIndicesByExpirationTime", +[](const JsParticleSystem& self) { return indicesByExpirationTimeView(self.Handle()); })
        .function("GetContacts", +[](const JsParticleSystem& self) { return contactsView(self.Handle()); })
        .function("GetBodyContacts", +[](const JsParticleSystem& self) { return bodyContactsView(self.Handle()); })
        .function("GetPairs", +[](const JsParticleSystem& self) { return pairsView(self.Handle()); })
        .function("GetTriads", +[](const JsParticleSystem& self) { return triadsView(self.Handle()); })
        .function("GetContactCount", &ParticleSystem::GetContactCount)
        .function("GetBodyContactCount", &ParticleSystem::GetBodyContactCount)
        .function("GetPairCount", &ParticleSystem::GetPairCount)
        .function("GetTriadCount", &ParticleSystem::GetTriadCount)
        .function("GetContact", +[](const JsParticleSystem& self, int index) { return contactAt(self.Handle(), index); })
        .function("GetBodyContact", +[](const JsParticleSystem& self, int index) { return bodyContactAt(self.Handle(), index); })
        .function("GetPair", +[](const JsParticleSystem& self, int index) { return pairAt(self.Handle(), index); })
        .function("GetTriad", +[](const JsParticleSystem& self, int index) { return triadAt(self.Handle(), index); })
        .function("OverlapAABB", +[](const JsParticleSystem& self, const b2AABB& aabb, ParticleQueryCallback callback) {
            overlapAABB(self.Handle(), aabb, callback);
        })
        .function("OverlapShape", +[](const JsParticleSystem& self, const b2ShapeProxy& proxy, const b2Transform& transform, ParticleQueryCallback callback) {
            overlapShape(self.Handle(), &proxy, transform, callback);
        })
        .function("CastRay", +[](const JsParticleSystem& self, const b2Vec2& origin, const b2Vec2& translation, ParticleCastCallback callback) {
            castRay(self.Handle(), origin, translation, callback);
        })
        .function("CreateParticleGroup", +[](JsParticleSystem& self, const ParticleGroupDef& def) -> JsParticleGroup* {
            return JsParticleGroup::Wrap(createGroup(self.Handle(), def));
        }, allow_raw_pointers())
        .function("GetParticleGroupCount", &ParticleSystem::GetParticleGroupCount)
        .function("GetParticleGroups", +[](const JsParticleSystem& self) {
            return groupIds(self.Handle(), self.GetParticleGroupCount());
        })
        .function("GetPointer", +[](const JsParticleSystem& self) -> val {
            return val(self.Handle().index1);
        })
        ;

    class_<BasicParticleGroupInterface<ParticleGroup, false>>("BasicParticleGroupInterface");
    class_<JsParticleGroup, base<BasicParticleGroupInterface<ParticleGroup, false>>>("ParticleGroup")
        .constructor<>()
        .function("GetId", +[](const JsParticleGroup& self) -> b2ParticleGroupId { return self.Handle(); })
        .function("Destroy", &ParticleGroup::Destroy)
        .function("IsValid", &ParticleGroup::IsValid)
        .function("GetParticleSystem", +[](const JsParticleGroup& self) { return b2ParticleGroup_GetParticleSystem(self.Handle()); })
        .function("GetParticleCount", &ParticleGroup::GetParticleCount)
        .function("GetFlags", &ParticleGroup::GetFlags)
        .function("SetFlags", &ParticleGroup::SetFlags)
        .function("SetUserData", +[](JsParticleGroup& self, double value) { self.SetUserData(numberToUserData(value)); })
        .function("GetUserData", +[](const JsParticleGroup& self) { return userDataToNumber(self.GetUserData()); })
        .function("GetMass", &ParticleGroup::GetMass)
        .function("GetInertia", &ParticleGroup::GetInertia)
        .function("GetCenter", &ParticleGroup::GetCenter)
        .function("GetLinearVelocity", &ParticleGroup::GetLinearVelocity)
        .function("GetAngularVelocity", &ParticleGroup::GetAngularVelocity)
        .function("GetLinearVelocityFromPoint", &ParticleGroup::GetLinearVelocityFromPoint)
        .function("GetTransform", &ParticleGroup::GetTransform)
        .function("ApplyForce", &ParticleGroup::ApplyForce)
        .function("ApplyLinearImpulse", &ParticleGroup::ApplyLinearImpulse)
        .function("DestroyParticles", &ParticleGroup::DestroyParticles)
        .function("GetAllParticleFlags", &ParticleGroup::GetAllParticleFlags)
        // b2JoinParticleGroups(this, other): other's particles move here and other is destroyed.
        .function("Join", +[](JsParticleGroup& self, const JsParticleGroup& other) {
            b2JoinParticleGroups(self.Handle(), other.Handle());
        })
        .function("JoinId", +[](JsParticleGroup& self, b2ParticleGroupId other) {
            b2JoinParticleGroups(self.Handle(), other);
        })
        // b2SplitParticleGroup: the largest component stays in this group.
        .function("Split", +[](JsParticleGroup& self) {
            b2SplitParticleGroup(self.Handle());
        })
        .function("GetPointer", +[](const JsParticleGroup& self) -> val {
            return val(self.Handle().index1);
        })
        ;
}
