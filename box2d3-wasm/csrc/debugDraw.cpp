#include <emscripten/val.h>
#include <emscripten/bind.h>
#include <vector>
#include <box2d/box2d.h>
#include <box2d/math_functions.h>
#include <algorithm>
#include <string_view>

enum DebugDrawCommandType {
    e_polygon = 0,
    e_solidPolygon = 1,
    e_circle = 2,
    e_solidCircle = 3,
    e_solidCapsule = 4,
    e_line = 5,
    e_transform = 6,
    e_point = 7,
    e_string = 8,
};

static constexpr size_t COMMAND_DATA_SIZE = 32;

// One particle system drawn by b2World_Draw. Its particles are [start, start + count) in the particle
// position (x, y relative to the draw origin) and color (r, g, b, a) buffers.
struct ParticleBatch {
    int start;
    int count;
    float radius;
    // false when the system has no color buffer: all its colors are set to the default color.
    bool hasColors;
};

EMSCRIPTEN_DECLARE_VAL_TYPE(ParticlePositionsView);
EMSCRIPTEN_DECLARE_VAL_TYPE(ParticleColorsView);

struct DebugDrawCommand {
    uint8_t commandType;
    uint32_t color;
    uint16_t vertexCount;
    float data[COMMAND_DATA_SIZE];
};

class DebugDrawCommandBuffer {
public:
    DebugDrawCommandBuffer(size_t maxCommands = 10000) : maxCommands(maxCommands) {
        // Box2D v3.2 always clips against drawingBounds, so start from its defaults (unbounded).
        debugDraw = b2DefaultDebugDraw();
        debugDraw.context = this;
        commands.reserve(maxCommands);

        debugDraw.drawShapes = true;
        debugDraw.drawJoints = true;

        // Polygon outlines arrive in local space; emit world space vertices so the renderer stays simple.
        debugDraw.DrawPolygonFcn = [](b2WorldTransform transform, const b2Vec2* vertices, int vertexCount, b2HexColor color, void* context) {
            auto* self = static_cast<DebugDrawCommandBuffer*>(context);
            if (self->commands.size() >= self->maxCommands) return;

            DebugDrawCommand cmd;
            cmd.commandType = DebugDrawCommandType::e_polygon;
            cmd.color = color;
            cmd.vertexCount = std::min((uint16_t)vertexCount, (uint16_t)(COMMAND_DATA_SIZE / 2));

            for (int i = 0; i < cmd.vertexCount; i++) {
                b2Pos p = b2TransformWorldPoint(transform, vertices[i]);
                cmd.data[i*2] = self->RelX(p.x);
                cmd.data[i*2+1] = self->RelY(p.y);
            }

            self->commands.push_back(cmd);
        };

        debugDraw.DrawSolidPolygonFcn = [](b2WorldTransform transform, const b2Vec2* vertices, int vertexCount, float radius, b2HexColor color, void* context) {
            auto* self = static_cast<DebugDrawCommandBuffer*>(context);
            if (self->commands.size() >= self->maxCommands) return;

            DebugDrawCommand cmd;
            cmd.commandType = DebugDrawCommandType::e_solidPolygon;
            cmd.color = color;

            const uint16_t maxVertices = (COMMAND_DATA_SIZE - 5) / 2; // reserve 4 floats for transform + 1 for radius
            cmd.vertexCount = std::min((uint16_t)vertexCount, maxVertices);

            cmd.data[0] = self->RelX(transform.p.x);
            cmd.data[1] = self->RelY(transform.p.y);
            cmd.data[2] = transform.q.s;
            cmd.data[3] = transform.q.c;
            cmd.data[4] = radius;

            for (int i = 0; i < cmd.vertexCount; i++) {
                cmd.data[i*2 + 5] = vertices[i].x;
                cmd.data[i*2 + 6] = vertices[i].y;
            }

            self->commands.push_back(cmd);
        };

        debugDraw.DrawCircleFcn = [](b2Pos center, float radius, b2HexColor color, void* context) {
            auto* self = static_cast<DebugDrawCommandBuffer*>(context);
            if (self->commands.size() >= self->maxCommands) return;

            DebugDrawCommand cmd;
            cmd.commandType = DebugDrawCommandType::e_circle;
            cmd.color = color;
            cmd.vertexCount = 1;
            cmd.data[0] = self->RelX(center.x);
            cmd.data[1] = self->RelY(center.y);
            cmd.data[2] = radius;

            self->commands.push_back(cmd);
        };

        // The circle center is local to the transform; emit it in world space with the body rotation.
        debugDraw.DrawSolidCircleFcn = [](b2WorldTransform transform, b2Vec2 center, float radius, b2HexColor color, void* context) {
            auto* self = static_cast<DebugDrawCommandBuffer*>(context);
            if (self->commands.size() >= self->maxCommands) return;

            b2Pos worldCenter = b2TransformWorldPoint(transform, center);

            DebugDrawCommand cmd;
            cmd.commandType = DebugDrawCommandType::e_solidCircle;
            cmd.color = color;
            cmd.vertexCount = 1;
            cmd.data[0] = self->RelX(worldCenter.x);
            cmd.data[1] = self->RelY(worldCenter.y);
            cmd.data[2] = transform.q.s;
            cmd.data[3] = transform.q.c;
            cmd.data[4] = radius;

            self->commands.push_back(cmd);
        };

        debugDraw.DrawSolidCapsuleFcn = [](b2Pos p1, b2Pos p2, float radius, b2HexColor color, void* context) {
            auto* self = static_cast<DebugDrawCommandBuffer*>(context);
            if (self->commands.size() >= self->maxCommands) return;

            DebugDrawCommand cmd;
            cmd.commandType = DebugDrawCommandType::e_solidCapsule;
            cmd.color = color;
            cmd.vertexCount = 2;
            cmd.data[0] = self->RelX(p1.x);
            cmd.data[1] = self->RelY(p1.y);
            cmd.data[2] = self->RelX(p2.x);
            cmd.data[3] = self->RelY(p2.y);
            cmd.data[4] = radius;

            self->commands.push_back(cmd);
        };

        debugDraw.DrawLineFcn = [](b2Pos p1, b2Pos p2, b2HexColor color, void* context) {
            auto* self = static_cast<DebugDrawCommandBuffer*>(context);
            if (self->commands.size() >= self->maxCommands) return;

            DebugDrawCommand cmd;
            cmd.commandType = DebugDrawCommandType::e_line;
            cmd.color = color;
            cmd.vertexCount = 2;
            cmd.data[0] = self->RelX(p1.x);
            cmd.data[1] = self->RelY(p1.y);
            cmd.data[2] = self->RelX(p2.x);
            cmd.data[3] = self->RelY(p2.y);

            self->commands.push_back(cmd);
        };

        debugDraw.DrawTransformFcn = [](b2WorldTransform transform, void* context) {
            auto* self = static_cast<DebugDrawCommandBuffer*>(context);
            if (self->commands.size() >= self->maxCommands) return;

            DebugDrawCommand cmd;
            cmd.commandType = DebugDrawCommandType::e_transform;
            cmd.vertexCount = 1;
            cmd.data[0] = self->RelX(transform.p.x);
            cmd.data[1] = self->RelY(transform.p.y);
            cmd.data[2] = transform.q.s;
            cmd.data[3] = transform.q.c;

            self->commands.push_back(cmd);
        };

        debugDraw.DrawPointFcn = [](b2Pos p, float size, b2HexColor color, void* context) {
            auto* self = static_cast<DebugDrawCommandBuffer*>(context);
            if (self->commands.size() >= self->maxCommands) return;

            DebugDrawCommand cmd;
            cmd.commandType = DebugDrawCommandType::e_point;
            cmd.color = color;
            cmd.vertexCount = 1;
            cmd.data[0] = self->RelX(p.x);
            cmd.data[1] = self->RelY(p.y);
            cmd.data[2] = size;

            self->commands.push_back(cmd);
        };

        debugDraw.DrawStringFcn = [](b2Pos p, const char* s, b2HexColor color, void* context) {
            auto* self = static_cast<DebugDrawCommandBuffer*>(context);
            if (self->commands.size() >= self->maxCommands) return;

            DebugDrawCommand cmd;
            cmd.commandType = DebugDrawCommandType::e_string;
            cmd.color = color;
            cmd.vertexCount = 1;

            cmd.data[0] = self->RelX(p.x);
            cmd.data[1] = self->RelY(p.y);

            std::string_view sv(s);
            auto dst = std::transform(sv.begin(),
                                   sv.begin() + std::min(sv.length(), size_t(COMMAND_DATA_SIZE - 2)),
                                   cmd.data + 2,
                                   [](char c) { return static_cast<float>(std::byte(c)); });

            self->commands.push_back(cmd);
        };

        // Particles arrive as a whole buffer per system. Copy the visible ones, relative to the draw
        // origin, so JS can render every particle of a frame from two typed array views.
        debugDraw.DrawParticlesFcn = [](const b2Vec2* centers, b2Pos origin, float radius, const b2ParticleColor* colors, int count, void* context) {
            auto* self = static_cast<DebugDrawCommandBuffer*>(context);
            if (count <= 0) return;

            // Cull against the drawing bounds, grown by the radius, in the system frame.
            b2AABB bounds = self->debugDraw.drawingBounds;
            bool cull = bounds.lowerBound.x <= bounds.upperBound.x && bounds.lowerBound.y <= bounds.upperBound.y;
            double lowerX = static_cast<double>(bounds.lowerBound.x) - origin.x - radius;
            double lowerY = static_cast<double>(bounds.lowerBound.y) - origin.y - radius;
            double upperX = static_cast<double>(bounds.upperBound.x) - origin.x + radius;
            double upperY = static_cast<double>(bounds.upperBound.y) - origin.y + radius;
            float offsetX = self->RelX(origin.x);
            float offsetY = self->RelY(origin.y);

            ParticleBatch batch{ static_cast<int>(self->particleCount), 0, radius, colors != nullptr };
            self->particlePositions.resize(2 * (self->particleCount + count));
            self->particleColors.resize(4 * (self->particleCount + count));
            float* positions = self->particlePositions.data() + 2 * self->particleCount;
            uint8_t* rgba = self->particleColors.data() + 4 * self->particleCount;
            int written = 0;
            for (int i = 0; i < count; ++i) {
                b2Vec2 c = centers[i];
                if (cull && (c.x < lowerX || upperX < c.x || c.y < lowerY || upperY < c.y)) continue;
                positions[2 * written] = offsetX + c.x;
                positions[2 * written + 1] = offsetY + c.y;
                if (colors != nullptr) {
                    rgba[4 * written] = colors[i].r;
                    rgba[4 * written + 1] = colors[i].g;
                    rgba[4 * written + 2] = colors[i].b;
                    rgba[4 * written + 3] = colors[i].a;
                } else {
                    // b2_colorBox2DBlue, as Box2D's fallback point drawing
                    rgba[4 * written] = 0x30;
                    rgba[4 * written + 1] = 0xAE;
                    rgba[4 * written + 2] = 0xBF;
                    rgba[4 * written + 3] = 0xFF;
                }
                ++written;
            }
            batch.count = written;
            self->particleCount += written;
            if (written > 0) {
                self->particleBatches.push_back(batch);
            }
        };

        // Bounds are drawn as a closed polygon outline.
        debugDraw.DrawBoundsFcn = [](b2AABB aabb, b2HexColor color, void* context) {
            auto* self = static_cast<DebugDrawCommandBuffer*>(context);
            if (self->commands.size() >= self->maxCommands) return;

            DebugDrawCommand cmd;
            cmd.commandType = DebugDrawCommandType::e_polygon;
            cmd.color = color;
            cmd.vertexCount = 4;
            cmd.data[0] = self->RelX(aabb.lowerBound.x);
            cmd.data[1] = self->RelY(aabb.lowerBound.y);
            cmd.data[2] = self->RelX(aabb.upperBound.x);
            cmd.data[3] = self->RelY(aabb.lowerBound.y);
            cmd.data[4] = self->RelX(aabb.upperBound.x);
            cmd.data[5] = self->RelY(aabb.upperBound.y);
            cmd.data[6] = self->RelX(aabb.lowerBound.x);
            cmd.data[7] = self->RelY(aabb.upperBound.y);

            self->commands.push_back(cmd);
        };
    }

    b2DebugDraw* GetDebugDraw() { return &debugDraw; }
    void ClearCommands() {
        commands.clear();
        particleBatches.clear();
        particleCount = 0;
    }

    // Particles drawn since the last ClearCommands. The views alias wasm memory: read them before
    // the next b2World_Draw or ClearCommands (or wasm heap growth).
    int GetParticleBatchCount() const { return static_cast<int>(particleBatches.size()); }
    ParticleBatch GetParticleBatch(int index) const {
        if (index < 0 || index >= static_cast<int>(particleBatches.size())) return ParticleBatch{ 0, 0, 0.0f, false };
        return particleBatches[index];
    }
    int GetParticleCount() const { return static_cast<int>(particleCount); }
    // x, y per particle, relative to the origin (SetOrigin)
    ParticlePositionsView GetParticlePositions() const {
        return ParticlePositionsView(emscripten::val(emscripten::typed_memory_view(2 * particleCount, particlePositions.data())));
    }
    // r, g, b, a per particle
    ParticleColorsView GetParticleColors() const {
        return ParticleColorsView(emscripten::val(emscripten::typed_memory_view(4 * particleCount, particleColors.data())));
    }

    // World positions are emitted relative to this origin. Set it near the camera, so positions far
    // from the world origin keep their precision when they are narrowed to floats (large worlds).
    void SetOrigin(double x, double y) {
        originX = x;
        originY = y;
    }
    double GetOriginX() const { return originX; }
    double GetOriginY() const { return originY; }

    float RelX(double x) const { return static_cast<float>(x - originX); }
    float RelY(double y) const { return static_cast<float>(y - originY); }
    size_t GetMaxCommands() const { return maxCommands; }

    uintptr_t GetCommandsData() const {
        return reinterpret_cast<uintptr_t>(commands.data());
    }

    size_t GetCommandsSize() const {
        return commands.size();
    }

    size_t GetCommandStride() const {
        return sizeof(DebugDrawCommand);
    }

private:
    b2DebugDraw debugDraw;
    std::vector<DebugDrawCommand> commands;
    size_t maxCommands;
    std::vector<ParticleBatch> particleBatches;
    std::vector<float> particlePositions;
    std::vector<uint8_t> particleColors;
    size_t particleCount = 0;
    double originX = 0.0;
    double originY = 0.0;
};

EMSCRIPTEN_BINDINGS(debug_draw_buffer) {
    emscripten::register_type<ParticlePositionsView>("Float32Array");
    emscripten::register_type<ParticleColorsView>("Uint8Array");

    emscripten::class_<DebugDrawCommandBuffer>("DebugDrawCommandBuffer")
        .constructor()
        .constructor<size_t>()
        .function("GetDebugDraw", &DebugDrawCommandBuffer::GetDebugDraw, emscripten::allow_raw_pointers())
        .function("GetCommandsData", &DebugDrawCommandBuffer::GetCommandsData)
        .function("GetCommandsSize", &DebugDrawCommandBuffer::GetCommandsSize)
        .function("GetCommandStride", &DebugDrawCommandBuffer::GetCommandStride)
        .function("ClearCommands", &DebugDrawCommandBuffer::ClearCommands)
        .function("SetOrigin", &DebugDrawCommandBuffer::SetOrigin)
        .function("GetOriginX", &DebugDrawCommandBuffer::GetOriginX)
        .function("GetOriginY", &DebugDrawCommandBuffer::GetOriginY)
        .function("GetParticleBatchCount", &DebugDrawCommandBuffer::GetParticleBatchCount)
        .function("GetParticleBatch", &DebugDrawCommandBuffer::GetParticleBatch)
        .function("GetParticleCount", &DebugDrawCommandBuffer::GetParticleCount)
        .function("GetParticlePositions", &DebugDrawCommandBuffer::GetParticlePositions)
        .function("GetParticleColors", &DebugDrawCommandBuffer::GetParticleColors)
        ;

    emscripten::value_object<ParticleBatch>("ParticleBatch")
        .field("start", &ParticleBatch::start)
        .field("count", &ParticleBatch::count)
        .field("radius", &ParticleBatch::radius)
        .field("hasColors", &ParticleBatch::hasColors)
        ;

    emscripten::enum_<DebugDrawCommandType>("DebugDrawCommandType")
        .value("e_polygon", DebugDrawCommandType::e_polygon)
        .value("e_solidPolygon", DebugDrawCommandType::e_solidPolygon)
        .value("e_circle", DebugDrawCommandType::e_circle)
        .value("e_solidCircle", DebugDrawCommandType::e_solidCircle)
        .value("e_solidCapsule", DebugDrawCommandType::e_solidCapsule)
        .value("e_line", DebugDrawCommandType::e_line)
        .value("e_transform", DebugDrawCommandType::e_transform)
        .value("e_point", DebugDrawCommandType::e_point)
        .value("e_string", DebugDrawCommandType::e_string)
        ;
}
