// Shared by the zero-garbage helper files (hotpaths.cpp and any other file that registers helpers with
// the same conventions, see hotpaths.cpp).
#pragma once

#include <box2d/box2d.h>
#include <box2d/math_functions.h>
#include <cstdint>

namespace hotpaths {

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

// Byte offset of a pointer into wasm memory
template <typename T>
int32_t offsetOf(const T* pointer) {
    return static_cast<int32_t>(reinterpret_cast<uintptr_t>(pointer));
}

} // namespace hotpaths
