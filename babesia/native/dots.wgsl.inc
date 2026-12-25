// Every mark is a line with round ends: a dot is one of no length. Marks only add light, so where
// they overlap they get brighter and their order does not matter.
struct Frame { size: vec2f, sweep: f32, spare: f32 }
@group(0) @binding(0) var<uniform> frame: Frame;

struct Mark {
    @builtin(position) pos: vec4f,
    @location(0) at: vec2f,
    @location(1) @interpolate(flat) ends: vec4f,
    @location(2) @interpolate(flat) shape: vec3f,
    @location(3) @interpolate(flat) light: vec4f,
}

@vertex fn mark_vs(@builtin(vertex_index) corner: u32, @location(0) ends: vec4f, @location(1) shape: vec3f, @location(2) tint: vec4f) -> Mark {
    let a = ends.xy;
    let b = ends.zw;
    let run = b - a;
    let len = length(run);
    let along = select(vec2f(1.0, 0.0), run / max(len, 1e-4), len > 1e-4);
    let across = vec2f(-along.y, along.x);
    let reach = shape.x * 0.5 + max(shape.y, 0.0) + 1.0;
    let u = vec2f(f32(corner & 1u), f32(corner >> 1u));
    let at = a + along * mix(-reach, len + reach, u.x) + across * mix(-reach, reach, u.y);
    // A band of light that runs across the window while a disk is read.
    let w = fract((a.x * 0.6 + a.y) * 0.00045 - frame.sweep);
    let band = select(0.0, smoothstep(0.90, 0.985, w) * (1.0 - smoothstep(0.985, 1.0, w)), frame.sweep > 0.0);
    var m: Mark;
    m.pos = vec4f(at.x / frame.size.x * 2.0 - 1.0, 1.0 - at.y / frame.size.y * 2.0, 0.0, 1.0);
    m.at = at;
    m.ends = ends;
    m.shape = shape;
    m.light = vec4f(mix(tint.rgb, vec3f(0.85, 0.97, 1.0), band * 0.7), tint.a * (1.0 + band * 0.6));
    return m;
}

@fragment fn mark_fs(m: Mark) -> @location(0) vec4f {
    let run = m.ends.zw - m.ends.xy;
    let t = clamp(dot(m.at - m.ends.xy, run) / max(dot(run, run), 1e-6), 0.0, 1.0);
    let d = distance(m.at, m.ends.xy + run * t);
    let pixel = max(length(dpdx(m.at)), 1e-4);
    let r = m.shape.x * 0.5;
    // A mark thinner than a pixel gets dimmer, not thinner, or it would flicker as it moves.
    let core = clamp((r - d) / pixel + 0.5, 0.0, 1.0) * min(1.0, m.shape.x / pixel);
    let halo = m.shape.z * pow(max(0.0, 1.0 - d / (r + max(m.shape.y, 0.01))), 2.5);
    let c = clamp(m.light.rgb * m.light.a * (core + halo), vec3f(0.0), vec3f(1.0));
    // The target stores sRGB and blends linear light.
    let light = select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
    return vec4f(light, 0.0);
}
