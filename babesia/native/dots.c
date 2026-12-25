// The UI library draws at most 4096 rectangles per frame and has no custom materials on Linux, but
// the dots are ten times as many. So the linker sends three of the library's calls through here
// (`--wrap` in `nix/clang.nix`): two tell us the device and the format of the picture, and at the
// end of its one render pass we add a single instanced draw. This avoids forking the library.
#include <stddef.h>
#include <stdint.h>
#if defined(__linux__) && defined(UI_LINUX_HAS_WGPU)
#include <string.h>
#include <webgpu/webgpu.h>

static const char wgsl[] = {
#embed "dots.wgsl.inc" suffix(, )
    0};

// The same as `Spark` in `dots.blood`.
typedef struct { float ends[4]; float wide, halo, soft; uint8_t tint[4]; } Spark;
_Static_assert(sizeof(Spark) == 32, "Spark");

static WGPUDevice device;
static WGPUQueue queue;
static WGPURenderPipeline pipeline;
static WGPUBindGroup group;
static WGPUBuffer frame, sparks;
static uint64_t room;
static uint32_t count;

WGPURenderPipeline __real_wgpuDeviceCreateRenderPipeline(WGPUDevice dev, const WGPURenderPipelineDescriptor *desc);
void __real_wgpuRenderPassEncoderEnd(WGPURenderPassEncoder pass);
void __real_wgpuDeviceRelease(WGPUDevice dev);

static WGPUBuffer buffer(WGPUBufferUsage usage, uint64_t size) {
    WGPUBufferDescriptor d = WGPU_BUFFER_DESCRIPTOR_INIT;
    d.usage = usage | WGPUBufferUsage_CopyDst;
    d.size = size;
    return wgpuDeviceCreateBuffer(device, &d);
}

static void forget(void) {
    if (sparks) wgpuBufferRelease(sparks);
    if (frame) wgpuBufferRelease(frame);
    if (group) wgpuBindGroupRelease(group);
    if (pipeline) wgpuRenderPipelineRelease(pipeline);
    if (queue) wgpuQueueRelease(queue);
    sparks = NULL, frame = NULL, group = NULL, pipeline = NULL, queue = NULL, device = NULL;
    room = 0, count = 0;
}

static void prepare(WGPUDevice dev, WGPUTextureFormat format) {
    forget();
    device = dev;
    WGPUShaderSourceWGSL source = WGPU_SHADER_SOURCE_WGSL_INIT;
    source.code = (WGPUStringView){wgsl, strlen(wgsl)};
    WGPUShaderModuleDescriptor md = WGPU_SHADER_MODULE_DESCRIPTOR_INIT;
    md.nextInChain = &source.chain;
    WGPUShaderModule module = wgpuDeviceCreateShaderModule(dev, &md);
    if (!module) return;

    WGPUVertexAttribute at[3] = {
        {.format = WGPUVertexFormat_Float32x4, .offset = 0, .shaderLocation = 0},
        {.format = WGPUVertexFormat_Float32x3, .offset = offsetof(Spark, wide), .shaderLocation = 1},
        {.format = WGPUVertexFormat_Unorm8x4, .offset = offsetof(Spark, tint), .shaderLocation = 2},
    };
    WGPUVertexBufferLayout layout = WGPU_VERTEX_BUFFER_LAYOUT_INIT;
    layout.arrayStride = sizeof(Spark);
    layout.stepMode = WGPUVertexStepMode_Instance;
    layout.attributeCount = 3;
    layout.attributes = at;
    WGPUBlendComponent add = {.operation = WGPUBlendOperation_Add, .srcFactor = WGPUBlendFactor_One, .dstFactor = WGPUBlendFactor_One};
    WGPUBlendState blend = {.color = add, .alpha = add};
    WGPUColorTargetState target = WGPU_COLOR_TARGET_STATE_INIT;
    target.format = format;
    target.blend = &blend;
    target.writeMask = WGPUColorWriteMask_All;
    WGPUFragmentState frag = WGPU_FRAGMENT_STATE_INIT;
    frag.module = module;
    frag.entryPoint = (WGPUStringView){"mark_fs", WGPU_STRLEN};
    frag.targetCount = 1;
    frag.targets = &target;
    WGPURenderPipelineDescriptor pd = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
    pd.vertex.module = module;
    pd.vertex.entryPoint = (WGPUStringView){"mark_vs", WGPU_STRLEN};
    pd.vertex.bufferCount = 1;
    pd.vertex.buffers = &layout;
    pd.primitive.topology = WGPUPrimitiveTopology_TriangleStrip;
    pd.multisample.count = 1;
    pd.multisample.mask = 0xFFFFFFFFu;
    pd.fragment = &frag;
    pipeline = __real_wgpuDeviceCreateRenderPipeline(dev, &pd);
    wgpuShaderModuleRelease(module);
    if (!pipeline) return;

    queue = wgpuDeviceGetQueue(dev);
    frame = buffer(WGPUBufferUsage_Uniform, 16);
    WGPUBindGroupLayout gl = wgpuRenderPipelineGetBindGroupLayout(pipeline, 0);
    WGPUBindGroupEntry entry = WGPU_BIND_GROUP_ENTRY_INIT;
    entry.binding = 0;
    entry.buffer = frame;
    entry.size = 16;
    WGPUBindGroupDescriptor gd = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    gd.layout = gl;
    gd.entryCount = 1;
    gd.entries = &entry;
    group = wgpuDeviceCreateBindGroup(dev, &gd);
    wgpuBindGroupLayoutRelease(gl);
}

WGPURenderPipeline __wrap_wgpuDeviceCreateRenderPipeline(WGPUDevice dev, const WGPURenderPipelineDescriptor *desc) {
    // The library makes its pipelines right after a device, and again after it lost one.
    if (dev != device && desc->fragment && desc->fragment->targetCount) prepare(dev, desc->fragment->targets[0].format);
    return __real_wgpuDeviceCreateRenderPipeline(dev, desc);
}

void __wrap_wgpuDeviceRelease(WGPUDevice dev) {
    // A later device can get the same address.
    if (dev == device) forget();
    __real_wgpuDeviceRelease(dev);
}

void __wrap_wgpuRenderPassEncoderEnd(WGPURenderPassEncoder pass) {
    if (group && sparks && count) {
        wgpuRenderPassEncoderSetPipeline(pass, pipeline);
        wgpuRenderPassEncoderSetBindGroup(pass, 0, group, 0, NULL);
        wgpuRenderPassEncoderSetVertexBuffer(pass, 0, sparks, 0, WGPU_WHOLE_SIZE);
        wgpuRenderPassEncoderDraw(pass, 4, count, 0, 0);
    }
    __real_wgpuRenderPassEncoderEnd(pass);
}

uint32_t babesia_dots_ready(void) { return group != NULL; }

// The marks of the next frame, for a window of `w` by `h` points.
void babesia_dots_show(const Spark *list, size_t n, float w, float h, float sweep) {
    if (!group) return;
    uint64_t size = n * sizeof(Spark);
    if (size > room) {
        if (sparks) wgpuBufferRelease(sparks);
        room = size + size / 2;
        sparks = buffer(WGPUBufferUsage_Vertex, room);
    }
    count = sparks ? (uint32_t)n : 0;
    if (count) wgpuQueueWriteBuffer(queue, sparks, 0, list, size);
    float u[4] = {w, h, sweep, 0};
    wgpuQueueWriteBuffer(queue, frame, 0, u, sizeof u);
}
#else
uint32_t babesia_dots_ready(void) { return 0; }
void babesia_dots_show(const void *list, size_t n, float w, float h, float sweep) { (void)list, (void)n, (void)w, (void)h, (void)sweep; }
#endif
