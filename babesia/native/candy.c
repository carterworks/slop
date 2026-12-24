// The UI library only supports custom materials on Metal. On Linux, a quad with a material reaches
// the stock WGSL `quad_fs` and falls through to the plain-rect path. The linker sends the
// library's one shader compile through here (`--wrap=wgpuDeviceCreateShaderModule`), and a branch
// for each of our two materials is added to the source on its way to wgpu. This avoids forking the library.
#if defined(__linux__) && defined(UI_LINUX_HAS_WGPU)
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <webgpu/webgpu.h>

static const char candy_wgsl[] = {
#embed "candy.wgsl.inc" suffix(, )
    0};

// Last line of `quad_fs` before the plain-rect path, with coverage and corner radius computed.
static const char anchor[] = "    // 1. Wallace analytical Gaussian box shadow (drawn outside and behind the box).";
static const char branch[] =
    "    if (q.kind == 65u) { return candy(q, in.pos.xy, in.pt, p, half_sz, rad, d, fill_cov * clip_cov); }\n"
    "    if (q.kind == 66u) { return candy_slab(q, in.pos.xy, in.pt, clip_cov); }\n";

static uint32_t ready = 0;

uint32_t babesia_candy_ready(void) { return ready; }

WGPUShaderModule __real_wgpuDeviceCreateShaderModule(WGPUDevice device, const WGPUShaderModuleDescriptor *desc);

WGPUShaderModule __wrap_wgpuDeviceCreateShaderModule(WGPUDevice device, const WGPUShaderModuleDescriptor *desc) {
    const WGPUShaderSourceWGSL *wgsl = (const WGPUShaderSourceWGSL *)desc->nextInChain;
    if (!wgsl || wgsl->chain.sType != WGPUSType_ShaderSourceWGSL || !wgsl->code.data) {
        return __real_wgpuDeviceCreateShaderModule(device, desc);
    }
    const char *code = wgsl->code.data;
    size_t len = wgsl->code.length == WGPU_STRLEN ? strlen(code) : wgsl->code.length;
    const char *at = memmem(code, len, anchor, sizeof anchor - 1);
    size_t candy = strlen(candy_wgsl), extra = sizeof branch - 1;
    char *out = at ? malloc(len + extra + candy + 1) : NULL;
    if (!out) { return __real_wgpuDeviceCreateShaderModule(device, desc); }

    size_t head = (size_t)(at - code);
    memcpy(out, code, head);
    memcpy(out + head, branch, extra);
    memcpy(out + head + extra, at, len - head);
    memcpy(out + len + extra, candy_wgsl, candy + 1);

    WGPUShaderSourceWGSL source = *wgsl;
    source.code = (WGPUStringView){out, len + extra + candy};
    WGPUShaderModuleDescriptor patched = *desc;
    patched.nextInChain = (WGPUChainedStruct *)&source.chain;
    WGPUShaderModule module = __real_wgpuDeviceCreateShaderModule(device, &patched);
    free(out);
    ready = module != NULL;
    return module;
}
#else
unsigned babesia_candy_ready(void) { return 0; }
#endif
