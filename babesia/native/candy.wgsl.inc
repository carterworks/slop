
// ---- Babesia candy -------------------------------------------------------------------------
// fill       colour (linear, premultiplied) and opacity
// second_ink lamp position in window points, then the CANDY_* bits
// border.x   1 + 8 * lamp brightness
// See `sweet` in candy.blood, which packs these.
const CANDY_HOT: u32 = 1u;
const CANDY_PICKED: u32 = 2u;
const CANDY_TRAY: u32 = 4u;
const CANDY_SPILL: u32 = 8u;
const CANDY_FREE: u32 = 16u;
const CANDY_FLAT: u32 = 32u;

const LAMP_HEIGHT: f32 = 64.0;
const SPILL_REACH: f32 = 16.0;

// The pillow: a smooth outward normal that turns within `bevel` points of an edge.
fn candy_bevel(half_sz: vec2<f32>) -> f32 { return clamp(min(half_sz.x, half_sz.y) * 0.36, 1.6, 11.0); }

fn candy_edge(p: vec2<f32>, half_sz: vec2<f32>, bevel: f32) -> vec2<f32> {
    return exp(-(half_sz - p) / bevel) - exp(-(half_sz + p) / bevel);
}

// The lit surface of one sweet. `p` is measured from its centre and `inset` from its outline.
fn candy_shine(base: vec3<f32>, bits: u32, p: vec2<f32>, half_sz: vec2<f32>, inset: f32, to_lamp: vec2<f32>, lamp_on: f32) -> vec3<f32> {
    let small = min(half_sz.x, half_sz.y) * 2.0;
    let uv = p / max(half_sz * 2.0, vec2<f32>(1.0)) + 0.5;
    let bevel = candy_bevel(half_sz);
    let edge = candy_edge(p, half_sz, bevel);
    let lamp_r2 = dot(to_lamp, to_lamp);
    let lamp_near = lamp_on / (1.0 + lamp_r2 / 16000.0);
    let lamp_dir = normalize(vec3<f32>(to_lamp, LAMP_HEIGHT));

    let dome = p / max(half_sz, vec2<f32>(1.0));
    var lean = edge * 1.25 + dome * 0.10;
    if ((bits & CANDY_FLAT) != 0u) { lean = edge * 0.8; }
    let n = normalize(vec3<f32>(lean, 1.0));

    // Body: light enters at the top, scatters, and leaves saturated through the lower edge.
    let through = smoothstep(0.15, 1.0, uv.y);
    var c = base * mix(0.72, 0.98, through);
    c *= 0.62 + 0.38 * smoothstep(0.0, bevel * 1.1, inset);
    let sat = base * base * 1.5;
    c += sat * 0.30 * clamp(edge.y, 0.0, 1.0);
    c += sat * 0.12 * through;
    if ((bits & CANDY_HOT) != 0u) { c = c * 1.10 + base * 0.05; }

    // The room: one long softbox above and a dim window low on the right, mirrored in the gloss.
    let mirror = vec3<f32>(2.0 * n.z * n.xy, 2.0 * n.z * n.z - 1.0);
    let gloss = smoothstep(9.0, 26.0, small);
    let box = smoothstep(0.42, 0.56, -mirror.y) * smoothstep(0.98, 0.86, -mirror.y) * smoothstep(0.92, 0.40, abs(mirror.x + 0.12));
    let taper = mix(1.0, 0.45, smoothstep(0.1, 0.95, uv.x));
    c += vec3<f32>(0.95, 0.97, 1.0) * box * taper * mix(0.22, 0.62, gloss);
    let window = smoothstep(0.45, 0.62, mirror.y) * smoothstep(0.96, 0.80, mirror.y) * smoothstep(0.1, 0.7, mirror.x);
    c += (base + 0.25) * window * 0.22 * gloss;
    // A broad, faint sheen over the upper half, with a curved lower limit.
    let arc = uv.y + 0.05 * dome.x * dome.x;
    c += (base * 0.5 + 0.10) * smoothstep(0.62, 0.20, arc) * smoothstep(0.0, bevel * 1.4, inset) * 0.13 * gloss;
    let fresnel = pow(1.0 - clamp(n.z, 0.0, 1.0), 3.0);
    c += (base * 0.6 + 0.3) * fresnel * 0.5;

    // The pointer is a small lamp just above the table.
    let facing = max(dot(n, lamp_dir), 0.0);
    c += base * facing * lamp_near * 0.30;
    let halfway = normalize(lamp_dir + vec3<f32>(0.0, 0.0, 1.0));
    let sharp = pow(max(dot(n, halfway), 0.0), 220.0);
    let broad = pow(max(dot(n, halfway), 0.0), 26.0);
    c += vec3<f32>(1.0, 0.97, 0.90) * (sharp * 0.42 + broad * 0.075) * lamp_near * gloss;
    c += sat * exp(-lamp_r2 / 5200.0) * lamp_on * 0.22;

    if ((bits & CANDY_PICKED) != 0u) {
        c = mix(c, vec3<f32>(1.0), smoothstep(3.0, 2.2, inset));
        c = mix(c, vec3<f32>(0.02, 0.012, 0.04), smoothstep(3.0, 3.8, inset) * smoothstep(5.0, 4.2, inset));
    }
    return c;
}

fn candy(q: QuadInst, frag: vec2<f32>, pt: vec2<f32>, p: vec2<f32>, half_sz: vec2<f32>, rad: f32, d: f32, cov: f32) -> vec4<f32> {
    let fill = f16x4(q.fill);
    let ink = f16x4(q.second_ink);
    let bits = u32(ink.z + 0.5);
    let alpha = fill.w;
    let base = fill.rgb / max(alpha, 1e-4);
    let lamp_on = clamp((f16x4(q.border).x - 1.0) / 8.0, 0.0, 1.0);
    let from_corner = pt - q.rect.xy;
    let to_lamp = ink.xy - pt;
    let lamp_r2 = dot(to_lamp, to_lamp);

    // Coloured light that a sweet throws on the tray around it. Zero alpha, so it only adds.
    if ((bits & CANDY_SPILL) != 0u) {
        let inner = half_sz - vec2<f32>(SPILL_REACH);
        let sd = sdf_rrect(p - vec2<f32>(0.0, 2.0), inner, 9.0, true);
        if (sd >= SPILL_REACH || cov <= 0.0005) { discard; }
        let fall = exp(-max(sd, 0.0) / 4.5) * smoothstep(SPILL_REACH, 5.0, sd);
        let near = 1.0 + 1.6 * lamp_on * exp(-lamp_r2 / 14000.0);
        let glow = base * (fall * 0.17 * near * alpha);
        return vec4<f32>(max(glow + ign_dither(frag) * 0.08, vec3<f32>(0.0)), 0.0);
    }
    if (cov * alpha <= 0.0005) { discard; }

    let size = half_sz * 2.0;
    let inset = max(-d, 0.0);
    let uv = from_corner / size;
    let hot = (bits & CANDY_HOT) != 0u;
    let lamp_near = lamp_on / (1.0 + lamp_r2 / 16000.0);
    let lamp_dir = normalize(vec3<f32>(to_lamp, LAMP_HEIGHT));

    let bevel = candy_bevel(half_sz);
    let edge = candy_edge(p, half_sz, bevel);

    if ((bits & (CANDY_TRAY | CANDY_FREE)) != 0u) {
        // A tray is pressed into the table, so its walls lean the other way.
        let n = normalize(vec3<f32>(-edge * 0.9, 1.0));
        var c = vec3<f32>(0.0105, 0.0085, 0.021) + base * 0.030;
        c *= 0.80 + 0.35 * uv.y;
        c *= 0.55 + 0.45 * smoothstep(0.0, 9.0, from_corner.y + inset * 0.4);
        if ((bits & CANDY_FREE) != 0u) { c *= 0.75; }
        if (hot) { c += base * 0.030 + 0.004; }
        let lit = max(dot(n, lamp_dir), 0.0);
        c += (base * 0.10 + vec3<f32>(0.022, 0.020, 0.028)) * lit * lamp_near;
        // Light catches the lower lip.
        let lip = smoothstep(2.2, 0.4, inset);
        c += (base * 0.20 + 0.02) * lip * smoothstep(0.35, 1.0, uv.y + edge.y * 0.2);
        c += base * 0.35 * lip * lamp_near;
        if ((bits & CANDY_PICKED) != 0u) { c = mix(c, vec3<f32>(0.95), smoothstep(2.6, 1.8, inset)); }
        let a = cov * alpha;
        let o = vec4<f32>(c * a, a);
        return vec4<f32>(ign_dither_srgb(frag, o), a);
    }

    let c = candy_shine(base, bits, p, half_sz, inset, to_lamp, lamp_on);
    let a = cov * alpha;
    return vec4<f32>(ign_dither_srgb(frag, vec4<f32>(c * a, a)), a);
}

// ---- Slabs: sweets that lie on a tilted plate ----------------------------------------------
// The quad is the bounding box of a parallelogram, so its size gives back the untilted size.
// fill       as above
// second_ink skew, slope, then what is drawn; negative when picked:
//              0 + lamp            the face of a sweet     (lamp brightness in 0..255)
//            512 + lamp            the face of a tray
//           1024 + height + lamp   the side below a face   (8 * height in quarter points, lamp in 0..7)
// border.x   1 + lamp x
// radii.x    1 + lamp y
// See `slab` in candy.blood, which packs these.
fn candy_slab_sd(at: vec2<f32>, skew: f32, slope: f32, det: f32, half_sz: vec2<f32>, rad: f32) -> f32 {
    let p = vec2<f32>(at.x - skew * at.y, at.y + slope * at.x) / det;
    return sdf_rrect(p, half_sz, rad, true);
}

fn candy_slab(q: QuadInst, frag: vec2<f32>, pt: vec2<f32>, clip_cov: f32) -> vec4<f32> {
    let fill = f16x4(q.fill);
    let ink = f16x4(q.second_ink);
    let skew = ink.x;
    let slope = ink.y;
    let code = u32(abs(ink.z) + 0.5);
    let side = code >= 1024u;
    let height = select(0.0, f32((code - 1024u) >> 3u) * 0.25, side);
    let lamp_on = select(f32(code & 255u) / 255.0, f32(code & 7u) / 7.0, side);
    let lamp = vec2<f32>(f16x4(q.border).x, f16x4(q.radii).x) - 1.0;
    let alpha = fill.w;
    let base = fill.rgb / max(alpha, 1e-4);

    let bw = q.rect.z;
    let bh = q.rect.w - height;
    let k = abs(skew);
    let s = abs(slope);
    let size = vec2<f32>(bw - k * bh, bh - s * bw) / (1.0 - k * s);
    let half_sz = max(size * 0.5, vec2<f32>(0.2));
    let rad = min(min(half_sz.x, half_sz.y) * 0.34, 7.0);
    let det = 1.0 + skew * slope;
    let at = pt - q.rect.xy - vec2<f32>(bw, bh) * 0.5;
    let aa = 0.5 / max(u.scale, 1.0);

    if (side) {
        // The side is the face swept straight down. The distance is convex along the sweep.
        var lo = 0.0;
        var hi = height;
        for (var i = 0; i < 7; i++) {
            let a = mix(lo, hi, 1.0 / 3.0);
            let b = mix(lo, hi, 2.0 / 3.0);
            if (candy_slab_sd(at - vec2<f32>(0.0, a), skew, slope, det, half_sz, rad) < candy_slab_sd(at - vec2<f32>(0.0, b), skew, slope, det, half_sz, rad)) { hi = b; } else { lo = a; }
        }
        let down = (lo + hi) * 0.5;
        let cov = clamp(0.5 - candy_slab_sd(at - vec2<f32>(0.0, down), skew, slope, det, half_sz, rad) / (2.0 * aa), 0.0, 1.0) * clip_cov;
        if (cov * alpha <= 0.0005) { discard; }
        // How far below the rim of the face this point is.
        var top = 0.0;
        var far = height;
        for (var i = 0; i < 6; i++) {
            let m = (top + far) * 0.5;
            if (candy_slab_sd(at - vec2<f32>(0.0, m), skew, slope, det, half_sz, rad) < 0.0) { far = m; } else { top = m; }
        }
        let deep = clamp(far / max(height, 0.5), 0.0, 1.0);
        let to_lamp = lamp - pt;
        let near = lamp_on / (1.0 + dot(to_lamp, to_lamp) / 9000.0);
        var c = base * mix(0.50, 0.17, deep) + base * base * 0.35 * smoothstep(0.55, 1.0, deep);
        c += (base * 0.55 + 0.10) * exp(-deep * height * 0.9);
        c += base * near * 0.40 * (1.0 - 0.5 * deep);
        let a = cov * alpha;
        return vec4<f32>(ign_dither_srgb(frag, vec4<f32>(c * a, a)), a);
    }

    let p = vec2<f32>(at.x - skew * at.y, at.y + slope * at.x) / det;
    let d = sdf_rrect(p, half_sz, rad, true);
    let cov = clamp(0.5 - d / (2.0 * aa), 0.0, 1.0) * clip_cov;
    if (cov * alpha <= 0.0005) { discard; }
    let inset = max(-d, 0.0);
    let to_lamp = lamp - pt;
    var c: vec3<f32>;
    if (code >= 512u) {
        let near = lamp_on / (1.0 + dot(to_lamp, to_lamp) / 16000.0);
        c = vec3<f32>(0.0105, 0.0085, 0.021) + base * 0.085;
        c += base * 0.40 * smoothstep(1.6, 0.3, inset);
        c += (base * 0.12 + 0.012) * near;
        if (ink.z < 0.0) { c = mix(c, vec3<f32>(0.95), smoothstep(2.6, 1.8, inset)); }
    } else {
        c = candy_shine(base, select(0u, CANDY_PICKED, ink.z < 0.0), p, half_sz, inset, to_lamp, lamp_on);
    }
    let a = cov * alpha;
    return vec4<f32>(ign_dither_srgb(frag, vec4<f32>(c * a, a)), a);
}
