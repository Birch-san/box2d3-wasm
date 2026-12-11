// Types shared by the particle bindings (particles.cpp) and the World class binding (glue.cpp).
#pragma once

#include <box2d/box2d.h>
#include <box2cpp/box2cpp.h>
#include <vector>

// b2ParticleGroupDef with storage for the explicit positions (the C struct only holds a pointer).
// SetPositions copies the points, Resolve hands them to Box2D at creation.
struct ParticleGroupDef : b2ParticleGroupDef {
    ParticleGroupDef() : b2ParticleGroupDef(b2DefaultParticleGroupDef()) {}

    std::vector<b2Vec2> positionStorage;

    b2ParticleGroupDef Resolve() const {
        b2ParticleGroupDef def = *this;
        def.positions = positionStorage.empty() ? nullptr : positionStorage.data();
        def.positionCount = static_cast<int>(positionStorage.size());
        return def;
    }
};

// Particle systems and groups created through the class API destroy their Box2D object when the JS
// object is deleted, like Body and Shape. Box2D also destroys them implicitly (destroying the world
// destroys its systems, joining destroys groupB, an empty group is destroyed unless it has
// b2_particleGroupCanBeEmpty), so the destructors skip objects that are no longer valid.
struct JsParticleSystem : b2::ParticleSystem {
    ~JsParticleSystem() {
        if (*this && !IsValid()) id = {};
    }

    static JsParticleSystem* Create(b2::World& world, const b2ParticleSystemDef& def);
};

struct JsParticleGroup : b2::ParticleGroup {
    ~JsParticleGroup() {
        if (*this && !IsValid()) id = {};
    }

    static JsParticleGroup* Wrap(b2ParticleGroupId groupId);
};
