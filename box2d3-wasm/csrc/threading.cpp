// TaskSystem.cpp
#include <box2d/box2d.h>
#include <emscripten.h>
#include <emscripten/bind.h>
#include "threading.h"
#include "TaskScheduler.h"

using namespace emscripten;
using namespace enki;

static void* SchedulePhysicsTask(b2TaskCallbackFcn* task, void* taskContext, void* userContext)
{
    TaskSystem* system = static_cast<TaskSystem*>(userContext);

    if (system->activeTaskCount < TaskSystem::MAX_TASKS)
    {
        PhysicsTask& physicsTask = system->tasks[system->activeTaskCount];
        physicsTask.m_SetSize = 1;
        physicsTask.m_MinRange = 1;
        physicsTask.taskCallback = task;
        physicsTask.taskData = taskContext;

        system->taskScheduler->AddTaskSetToPipe(&physicsTask);
        ++system->activeTaskCount;
        return &physicsTask;
    }
    else
    {
        // Returning nullptr tells Box2D the work already ran serially.
        task(taskContext);
        return nullptr;
    }
}

#ifdef __EMSCRIPTEN_PTHREADS__
// Emscripten internals (system/lib/pthread/threading_internal.h), used here exactly as
// emscripten's own futex wait uses them.
extern "C" int _emscripten_thread_supports_atomics_wait(void);
extern "C" void _emscripten_yield(double now);

// Clock-free sched_yield. musl's version is `_emscripten_yield(emscripten_get_now())`: one JS call
// returning a double (a boxed HeapNumber, i.e. JS garbage) per yield. Box2D's spin loops (b2Yield in
// the solver and particle workers, which the main thread runs too when it runs a task of a batch
// inline) yield thousands of times per step. Passing 0 means "time unknown": _emscripten_yield only
// needs the time for itimer/alarm timers, which then read the clock themselves (this is what
// emscripten's futex wait passes). Processing of calls proxied to the main thread is unchanged.
extern "C" int sched_yield(void)
{
    _emscripten_yield(0.0);
    return 0;
}
#endif

static void WaitForPhysicsTask(void* taskPtr, void* userContext)
{
    if (taskPtr != nullptr)
    {
        PhysicsTask* physicsTask = static_cast<PhysicsTask*>(taskPtr);
        TaskSystem* system = static_cast<TaskSystem*>(userContext);

#ifdef __EMSCRIPTEN_PTHREADS__
        if (!_emscripten_thread_supports_atomics_wait())
        {
            // The main browser thread cannot block. enkiTS's WaitforTask spins a little, then waits
            // on a semaphore, which emscripten emulates on this thread with a busy loop that calls
            // emscripten_get_now() (a JS call returning a boxed double) on every iteration: JS garbage
            // proportional to the time spent waiting for workers. Spin here instead, doing what
            // that loop does minus the clock: help run pending tasks (as WaitforTask does) and
            // service calls proxied to the main thread plus crashed-thread detection
            // (_emscripten_yield), so a worker blocked on a synchronous proxied call cannot deadlock.
            while (!physicsTask->GetIsComplete())
            {
                // With a null task enkiTS tries to run one pending task and returns.
                system->taskScheduler->WaitforTask(nullptr);
                _emscripten_yield(0.0);
            }
            return;
        }
#endif

        system->taskScheduler->WaitforTask(physicsTask);
    }
}

EMSCRIPTEN_BINDINGS(threading) {
    class_<TaskSystem>("TaskSystem")
        .constructor<int>()
        .function("GetActiveTaskCount", &TaskSystem::GetActiveTaskCount)
        .function("GetTotalThreadCount", &TaskSystem::GetTotalThreadCount)
        .function("ClearTasks", &TaskSystem::ClearTasks)
        ;

    function("b2CreateThreadedWorld", optional_override([](
        b2WorldDef& originalDef,
        TaskSystem& system
    ) -> b2WorldId
    {
        b2WorldDef def = originalDef;
        def.enqueueTask = &SchedulePhysicsTask;
        def.finishTask = &WaitForPhysicsTask;
        def.userTaskContext = &system;
        def.workerCount = system.GetTotalThreadCount() - 1;

        return b2CreateWorld(&def);
    }));
}
