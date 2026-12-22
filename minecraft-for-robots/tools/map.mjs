#!/usr/bin/env node
// Renders isometric ball PNG frames of a Minecraft world and encodes them into a
// timelapse video. Zero dependencies: only node and ffmpeg are required, so the
// NixOS module can run it straight from the flake without a build step.
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { connect } from "node:net"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { deflateSync, gunzipSync, inflateSync } from "node:zlib"
import { eventsBefore, FEED_KINDS, MILESTONES, readTimeline } from "./timeline.mjs"

const AIR = new Set(["air", "cave_air", "void_air"])

// ---------------------------------------------------------------------------
// NBT

const TAG = {
  End: 0,
  Byte: 1,
  Short: 2,
  Int: 3,
  Long: 4,
  Float: 5,
  Double: 6,
  ByteArray: 7,
  String: 8,
  List: 9,
  Compound: 10,
  IntArray: 11,
  LongArray: 12,
}

export function parseNbt(buffer) {
  let offset = 0
  const u8 = () => buffer[offset++]
  const i16 = () => {
    const value = buffer.readInt16BE(offset)
    offset += 2
    return value
  }
  const i32 = () => {
    const value = buffer.readInt32BE(offset)
    offset += 4
    return value
  }
  const i64 = () => {
    const value = buffer.readBigInt64BE(offset)
    offset += 8
    return value
  }
  const f32 = () => {
    const value = buffer.readFloatBE(offset)
    offset += 4
    return value
  }
  const f64 = () => {
    const value = buffer.readDoubleBE(offset)
    offset += 8
    return value
  }
  const string = () => {
    const length = buffer.readUInt16BE(offset)
    offset += 2
    const value = buffer.toString("utf8", offset, offset + length)
    offset += length
    return value
  }

  function payload(tag) {
    switch (tag) {
      case TAG.Byte:
        return buffer.readInt8(offset++)
      case TAG.Short:
        return i16()
      case TAG.Int:
        return i32()
      case TAG.Long:
        return i64()
      case TAG.Float:
        return f32()
      case TAG.Double:
        return f64()
      case TAG.ByteArray: {
        const length = i32()
        const value = Buffer.from(buffer.subarray(offset, offset + length))
        offset += length
        return value
      }
      case TAG.String:
        return string()
      case TAG.List: {
        const type = u8()
        const length = i32()
        const value = []
        for (let i = 0; i < length; i++) value.push(payload(type))
        return value
      }
      case TAG.Compound: {
        const value = {}
        for (;;) {
          const type = u8()
          if (type === TAG.End) return value
          const name = string()
          value[name] = payload(type)
        }
      }
      case TAG.IntArray: {
        const length = i32()
        const value = []
        for (let i = 0; i < length; i++) value.push(i32())
        return value
      }
      case TAG.LongArray: {
        const length = i32()
        const value = []
        for (let i = 0; i < length; i++) value.push(i64())
        return value
      }
      default:
        throw new Error(`unsupported NBT tag ${tag}`)
    }
  }

  const root = u8()
  if (root === TAG.End) return {}
  string()
  return payload(root)
}

function readNbtFile(path) {
  const raw = readFileSync(path)
  const data = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw
  return parseNbt(data)
}

function playerDataDirectory(world) {
  for (const dir of [join(world, "playerdata"), join(world, "players", "data")]) {
    if (existsSync(dir)) return dir
  }
  return join(world, "playerdata")
}

function regionDirectory(world) {
  for (const dir of [join(world, "region"), join(world, "dimensions", "minecraft", "overworld", "region")]) {
    if (existsSync(dir)) return dir
  }
  return join(world, "region")
}

// ---------------------------------------------------------------------------
// Region / chunk format

function openRegion(path) {
  if (!existsSync(path)) return null
  const buffer = readFileSync(path)
  return {
    chunk(cx, cz) {
      const key = (cx & 31) | ((cz & 31) << 5)
      const header = key * 4
      const sector = buffer.readUIntBE(header, 3)
      const count = buffer[header + 3]
      if (sector === 0 || count === 0) return null
      const start = sector * 4096
      const length = buffer.readUInt32BE(start)
      const compression = buffer[start + 4]
      const payload = buffer.subarray(start + 5, start + 4 + length)
      try {
        const raw =
          compression === 1
            ? gunzipSync(payload)
            : compression === 2
              ? inflateSync(payload)
              : compression === 3
                ? payload
                : null
        return raw ? parseNbt(raw) : null
      } catch {
        return null
      }
    },
  }
}

function blockName(entry) {
  const name =
    typeof entry === "string" ? entry : (entry?.Name ?? entry?.name ?? entry?.id ?? entry?.[""] ?? "")
  return name.replace(/^minecraft:/, "")
}

function sectionDecoder(section) {
  const states = section.block_states ?? section
  const rawPalette = states.palette ?? states.Palette ?? []
  const palette = rawPalette.map(blockName)
  if (palette.length === 0 || palette.every((name) => AIR.has(name))) return null

  const data = states.data ?? states.BlockStates
  const size = palette.length
  if (size === 1 || !Array.isArray(data) || data.length === 0) {
    return () => palette[0] ?? "air"
  }

  const bits = Math.max(4, 32 - Math.clz32(size - 1))
  const mask = 2 ** bits - 1
  const perLong = Math.floor(64 / bits)
  const lows = new Uint32Array(data.length)
  const highs = new Uint32Array(data.length)
  for (let i = 0; i < data.length; i++) {
    const value = data[i]
    lows[i] = Number(value & 0xffffffffn)
    highs[i] = Number((value >> 32n) & 0xffffffffn)
  }

  return (index) => {
    const word = Math.floor(index / perLong)
    const shift = (index % perLong) * bits
    let value
    if (shift + bits <= 32) value = (lows[word] >>> shift) & mask
    else if (shift >= 32) value = (highs[word] >>> (shift - 32)) & mask
    else value = ((lows[word] >>> shift) | (highs[word] << (32 - shift))) & mask
    return palette[value] ?? "air"
  }
}

// ---------------------------------------------------------------------------
// Block colors

const BLOCKS = {
  stone: 0x8b8b8b,
  cobblestone: 0x8a8a8a,
  cobbled_deepslate: 0x6b6b6e,
  deepslate: 0x5c5c60,
  tuff: 0x70737a,
  andesite: 0x9a9a9a,
  diorite: 0xb9b9b9,
  granite: 0xa4706a,
  gravel: 0x8b8783,
  bedrock: 0x3a3a3a,
  obsidian: 0x2b2036,
  crying_obsidian: 0x3a2050,
  coal_ore: 0x777777,
  iron_ore: 0xa08f7a,
  copper_ore: 0xa07b62,
  gold_ore: 0xa89a5c,
  redstone_ore: 0x9a6a6a,
  lapis_ore: 0x6a7a9a,
  diamond_ore: 0x6f9f9f,
  emerald_ore: 0x6f9f7a,
  raw_iron_block: 0xa08f7a,
  raw_copper_block: 0xa07b62,
  raw_gold_block: 0xa89a5c,
  iron_block: 0xb9b9b9,
  copper_block: 0x9a7a62,
  gold_block: 0xd9c25c,
  diamond_block: 0x6fd9d9,
  emerald_block: 0x6fd98a,
  lapis_block: 0x3f5fb9,
  netherite_block: 0x4a3a3a,
  dirt: 0x8a5f3c,
  coarse_dirt: 0x7a5535,
  rooted_dirt: 0x8a6644,
  podzol: 0x6b4a2b,
  grass_block: 0x5f9e3d,
  moss_block: 0x5c8a37,
  sand: 0xd9cf8a,
  red_sand: 0xc06a2b,
  sandstone: 0xd9cd8f,
  red_sandstone: 0xb45f2b,
  clay: 0x9aa3b0,
  water: 0x3a9be0,
  lava: 0xd95f1a,
  snow: 0xf2f6f6,
  snow_block: 0xf2f6f6,
  powder_snow: 0xf2f6f6,
  ice: 0x9ac9e8,
  packed_ice: 0x8fb9de,
  blue_ice: 0x7aa6d9,
  oak_log: 0x7a5a35,
  birch_log: 0xd9d0b0,
  spruce_log: 0x5a4028,
  jungle_log: 0x8a6a3c,
  acacia_log: 0x8a5a38,
  dark_oak_log: 0x4a3520,
  mangrove_log: 0x6a4a3a,
  cherry_log: 0x9a6a62,
  pale_oak_log: 0xbfb4a0,
  oak_planks: 0xb08a52,
  birch_planks: 0xd9cf9f,
  spruce_planks: 0x7a5a34,
  jungle_planks: 0xa8774f,
  acacia_planks: 0xb4622f,
  dark_oak_planks: 0x54391c,
  mangrove_planks: 0x7a3b2b,
  cherry_planks: 0xd9a6a0,
  pale_oak_planks: 0xc4b8a2,
  bamboo_planks: 0xc4a85f,
  oak_leaves: 0x3f7a2a,
  birch_leaves: 0x6a9a3f,
  spruce_leaves: 0x2f5a2a,
  jungle_leaves: 0x2f8a2a,
  acacia_leaves: 0x4a7a2a,
  dark_oak_leaves: 0x2a5a22,
  mangrove_leaves: 0x2f6a2a,
  cherry_leaves: 0xd98fa5,
  pale_oak_leaves: 0x9aa87a,
  azalea_leaves: 0x4a7a3a,
  flowering_azalea_leaves: 0x8a6a8a,
  glass: 0xbfe0e8,
  terracotta: 0x9a6a4a,
  red_terracotta: 0x9a4a32,
  orange_terracotta: 0xa05a30,
  brick: 0x9a5a48,
  bricks: 0x9a5a48,
  quartz_block: 0xe8e2d6,
  calcite: 0xd9d6cd,
  netherrack: 0x6a2a2a,
  soul_sand: 0x4a3a2f,
  soul_soil: 0x4a3a2f,
  basalt: 0x4a4a50,
  blackstone: 0x2f282c,
  crimson_nylium: 0x8a2f3a,
  warped_nylium: 0x2f6a62,
  glowstone: 0xd9b45c,
  torch: 0xd9b45c,
  lantern: 0xd9b45c,
  campfire: 0xd97a2a,
  chest: 0x9a7a3a,
  crafting_table: 0xa87a4a,
  furnace: 0x7a7a7a,
  bookshelf: 0x8a6a3a,
  farmland: 0x6a4a2a,
  wheat: 0xd9c25c,
  short_grass: 0x6a9e3f,
  grass: 0x6a9e3f,
  tall_grass: 0x6a9e3f,
  fern: 0x5f9e3d,
  large_fern: 0x5f9e3d,
  dandelion: 0xd9c94a,
  poppy: 0xb03030,
  red_tulip: 0xb03030,
  orange_tulip: 0xd97a2a,
  white_tulip: 0xe8e8e8,
  pink_tulip: 0xd98fa5,
  oxeye_daisy: 0xe8e8e8,
  cornflower: 0x3a5ad9,
  lily_pad: 0x3a7a2a,
  cactus: 0x3a7a3a,
  sugar_cane: 0x8abf5c,
  bamboo: 0x8aa84a,
  melon: 0x6a9a3a,
  pumpkin: 0xd98a2a,
  hay_block: 0xd9b45c,
  moss_carpet: 0x5c8a37,
}

// Dye colours for the sixteen dyed block families. A grey fallback made every
// wool, concrete and terracotta block the same colour, which erased the
// block-art patterns bots build.
const DYE = {
  white: 0xe8e8e8,
  black: 0x2a2a2a,
  red: 0xa03030,
  blue: 0x35358a,
  green: 0x3a6a30,
  yellow: 0xd9c94a,
  orange: 0xd97a2a,
  purple: 0x7a3a9a,
  pink: 0xd98fa5,
  lime: 0x6abf3a,
  cyan: 0x3a8a8a,
  light_blue: 0x6a9ad9,
  magenta: 0xa04a9a,
  brown: 0x6a4a2a,
  gray: 0x5a5a5a,
  light_gray: 0x9a9a9a,
}

function shade(color, factor) {
  const r = Math.min(255, Math.round(((color >> 16) & 0xff) * factor))
  const g = Math.min(255, Math.round(((color >> 8) & 0xff) * factor))
  const b = Math.min(255, Math.round((color & 0xff) * factor))
  return (r << 16) | (g << 8) | b
}

function colorOf(name) {
  const known = BLOCKS[name]
  if (known !== undefined) return known
  if (name.endsWith("_leaves")) return 0x3f7a2a
  if (name.endsWith("_log") || name.endsWith("_wood") || name.endsWith("_stem") || name.endsWith("_hyphae")) {
    return 0x6a4a2f
  }
  if (name.endsWith("_planks")) return 0xb08a52
  if (name.endsWith("_wool") || name.endsWith("_concrete") || name.endsWith("_terracotta") || name.endsWith("_carpet")) {
    const dye = DYE[name.slice(0, name.lastIndexOf("_"))]
    if (dye === undefined) return 0x8a8a8a
    return shade(dye, name.endsWith("_terracotta") ? 0.8 : 1)
  }
  if (name.includes("water")) return 0x3a9be0
  if (name.includes("lava")) return 0xd95f1a
  if (name.includes("snow") || name.includes("ice")) return 0xd9e8f2
  if (name.includes("sand")) return 0xd9cf8a
  if (name.includes("dirt") || name.includes("mud")) return 0x7a5535
  if (name.includes("deepslate")) return 0x5c5c60
  if (name.includes("grass") || name.includes("fern") || name.includes("vine") || name.includes("moss")) return 0x5f9e3d
  if (name.includes("flower") || name.includes("tulip") || name.includes("rose")) return 0x8a4a7a
  if (name.includes("ore")) return 0x7a7a7a
  if (name.includes("cobble") || name.includes("stone")) return 0x8a8a8a
  if (name.includes("glass")) return 0xbfe0e8
  if (name.includes("nether") || name.includes("crimson") || name.includes("warped")) return 0x6a2a3a
  if (name.includes("copper")) return 0x8a9a72
  if (name.includes("brick")) return 0x9a5a48
  if (name.includes("quartz") || name.includes("calcite")) return 0xe8e2d6
  if (name.includes("blackstone") || name.includes("basalt")) return 0x3a3a40
  if (name.includes("obsidian") || name.includes("bedrock")) return 0x332a3a
  if (name.includes("wood") || name.includes("plank")) return 0xb08a52
  if (name.includes("gold")) return 0xd9c25c
  if (name.includes("iron")) return 0xb9b9b9
  return hashColor(name)
}

function hashColor(name) {
  let hash = 2166136261
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const hue = ((hash >>> 0) % 360) / 360
  const sat = 0.18 + (((hash >>> 9) % 100) / 100) * 0.2
  return hsvToRgb(hue, sat, 0.48)
}

function hsvToRgb(h, s, v) {
  const i = Math.floor(h * 6)
  const f = h * 6 - i
  const p = v * (1 - s)
  const q = v * (1 - f * s)
  const t = v * (1 - (1 - f) * s)
  const [r, g, b] = [
    [v, t, p],
    [q, v, p],
    [p, v, t],
    [p, q, v],
    [t, p, v],
    [v, p, q],
  ][i % 6]
  return (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255)
}

// ---------------------------------------------------------------------------
// PNG output

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer) {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, "ascii"), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

export function encodePng(width, height, rgba) {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw, { level: 6 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ])
}

// Decodes the RGBA, filter-0 PNGs this file writes. Terrain layers are kept in
// that shape so a run video can replay the world as each snapshot saw it.
export function decodePng(buffer) {
  let offset = 8
  let width = 0
  let height = 0
  const chunks = []
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString("ascii", offset + 4, offset + 8)
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    if (type === "IHDR") {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      if (data[8] !== 8 || data[9] !== 6) throw new Error("unsupported png: expected 8-bit rgba")
    } else if (type === "IDAT") {
      chunks.push(data)
    }
    offset += 12 + length
  }
  const raw = inflateSync(Buffer.concat(chunks))
  const stride = width * 4
  const rgba = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    if (raw[y * (stride + 1)] !== 0) throw new Error("unsupported png: expected filter 0")
    raw.copy(rgba, y * stride, y * (stride + 1) + 1, (y + 1) * (stride + 1))
  }
  return { width, height, rgba }
}

class Image {
  constructor(width, height, background = 0x10141b) {
    this.width = width
    this.height = height
    this.data = Buffer.alloc(width * height * 4)
    this.fill(background)
  }

  fill(color) {
    const r = (color >> 16) & 0xff
    const g = (color >> 8) & 0xff
    const b = color & 0xff
    for (let i = 0; i < this.data.length; i += 4) {
      this.data[i] = r
      this.data[i + 1] = g
      this.data[i + 2] = b
      this.data[i + 3] = 255
    }
  }

  blend(x, y, color, alpha = 1) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return
    const i = (y * this.width + x) * 4
    const r = (color >> 16) & 0xff
    const g = (color >> 8) & 0xff
    const b = color & 0xff
    this.data[i] = this.data[i] * (1 - alpha) + r * alpha
    this.data[i + 1] = this.data[i + 1] * (1 - alpha) + g * alpha
    this.data[i + 2] = this.data[i + 2] * (1 - alpha) + b * alpha
    this.data[i + 3] = 255
  }

  rect(x, y, width, height, color, alpha = 1) {
    for (let dy = 0; dy < height; dy++) {
      for (let dx = 0; dx < width; dx++) this.blend(x + dx, y + dy, color, alpha)
    }
  }

  line(x0, y0, x1, y1, color, alpha = 1, thickness = 1) {
    const dx = Math.abs(x1 - x0)
    const dy = Math.abs(y1 - y0)
    const steps = Math.max(dx, dy)
    for (let i = 0; i <= steps; i++) {
      const t = steps === 0 ? 0 : i / steps
      const x = Math.round(x0 + (x1 - x0) * t)
      const y = Math.round(y0 + (y1 - y0) * t)
      this.rect(x - Math.floor(thickness / 2), y - Math.floor(thickness / 2), thickness, thickness, color, alpha)
    }
  }

  disc(cx, cy, radius, color, alpha = 1, hole = 0) {
    const reach = Math.ceil(radius) + 1
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const distance = Math.hypot(dx, dy)
        const cover = clamp01(radius + 0.5 - distance) * (hole > 0 ? clamp01(distance - hole + 0.5) : 1)
        if (cover > 0) this.blend(cx + dx, cy + dy, color, alpha * cover)
      }
    }
  }

  softEllipse(cx, cy, rx, ry, color, alpha) {
    for (let dy = -Math.ceil(ry); dy <= ry; dy++) {
      for (let dx = -Math.ceil(rx); dx <= rx; dx++) {
        const distance = (dx / rx) ** 2 + (dy / ry) ** 2
        if (distance < 1) this.blend(Math.round(cx + dx), Math.round(cy + dy), color, alpha * (1 - distance) ** 2)
      }
    }
  }

  roundRect(x, y, width, height, radius, color, alpha = 1) {
    for (let dy = 0; dy < height; dy++) {
      for (let dx = 0; dx < width; dx++) {
        const [px, py] = [dx + 0.5, dy + 0.5]
        const corner = Math.hypot(
          px - Math.max(radius, Math.min(width - radius, px)),
          py - Math.max(radius, Math.min(height - radius, py)),
        )
        const cover = clamp01(radius + 0.5 - corner)
        if (cover > 0) this.blend(x + dx, y + dy, color, alpha * cover)
      }
    }
  }
}

const clamp01 = (value) => Math.max(0, Math.min(1, value))
const rgb = (color) => [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff]
const hex = (channels) => {
  const [r, g, b] = channels.map((value) => Math.round(Math.max(0, Math.min(255, value))))
  return (r << 16) | (g << 8) | b
}

function mix(a, b, t) {
  const [from, to] = [rgb(a), rgb(b)]
  return hex(from.map((value, i) => value + (to[i] - value) * t))
}

// Block colours a little more saturated, then lifted toward cream, so the
// world reads like painted toy blocks.
function toyColor(color) {
  const channels = rgb(color)
  const luma = 0.299 * channels[0] + 0.587 * channels[1] + 0.114 * channels[2]
  return mix(hex(channels.map((value) => luma + (value - luma) * 1.25)), 0xfff4e6, 0.12)
}

// Text and outlines on the light panels: a deep violet reads softer than black.
const INK = 0x2e2648

// ---------------------------------------------------------------------------
// Text

const GLYPHS = {
  " ": [0, 0, 0, 0, 0, 0, 0],
  A: [0b01110, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
  B: [0b11110, 0b10001, 0b10001, 0b11110, 0b10001, 0b10001, 0b11110],
  C: [0b01110, 0b10001, 0b10000, 0b10000, 0b10000, 0b10001, 0b01110],
  D: [0b11100, 0b10010, 0b10001, 0b10001, 0b10001, 0b10010, 0b11100],
  E: [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b11111],
  F: [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000],
  G: [0b01110, 0b10001, 0b10000, 0b10111, 0b10001, 0b10001, 0b01111],
  H: [0b10001, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
  I: [0b01110, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  J: [0b00111, 0b00010, 0b00010, 0b00010, 0b00010, 0b10010, 0b01100],
  K: [0b10001, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010, 0b10001],
  L: [0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b11111],
  M: [0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001],
  N: [0b10001, 0b11001, 0b10101, 0b10011, 0b10001, 0b10001, 0b10001],
  O: [0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  P: [0b11110, 0b10001, 0b10001, 0b11110, 0b10000, 0b10000, 0b10000],
  Q: [0b01110, 0b10001, 0b10001, 0b10001, 0b10101, 0b10010, 0b01101],
  R: [0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001],
  S: [0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110],
  T: [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
  U: [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  V: [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01010, 0b00100],
  W: [0b10001, 0b10001, 0b10001, 0b10101, 0b10101, 0b10101, 0b01010],
  X: [0b10001, 0b10001, 0b01010, 0b00100, 0b01010, 0b10001, 0b10001],
  Y: [0b10001, 0b10001, 0b01010, 0b00100, 0b00100, 0b00100, 0b00100],
  Z: [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b10000, 0b11111],
  0: [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110],
  1: [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  2: [0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111],
  3: [0b11111, 0b00010, 0b00100, 0b00110, 0b00001, 0b10001, 0b01110],
  4: [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
  5: [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
  6: [0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110],
  7: [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
  8: [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
  9: [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100],
  ".": [0, 0, 0, 0, 0, 0b01100, 0b01100],
  ",": [0, 0, 0, 0, 0b01100, 0b00100, 0b01000],
  ":": [0, 0b01100, 0b01100, 0, 0b01100, 0b01100, 0],
  "-": [0, 0, 0, 0b11111, 0, 0, 0],
  "_": [0, 0, 0, 0, 0, 0, 0b11111],
  "/": [0b00001, 0b00010, 0b00010, 0b00100, 0b01000, 0b01000, 0b10000],
  "+": [0, 0b00100, 0b00100, 0b11111, 0b00100, 0b00100, 0],
  "!": [0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0, 0b00100],
  "'": [0b00100, 0b00100, 0, 0, 0, 0, 0],
  ">": [0b01000, 0b00100, 0b00010, 0b00001, 0b00010, 0b00100, 0b01000],
  "%": [0b11001, 0b11010, 0b00010, 0b00100, 0b01000, 0b01011, 0b10011],
  "(": [0b00010, 0b00100, 0b01000, 0b01000, 0b01000, 0b00100, 0b00010],
  ")": [0b01000, 0b00100, 0b00010, 0b00010, 0b00010, 0b00100, 0b01000],
}

function drawText(image, text, x, y, color, scale = 1, shadow = 0x000000, alpha = 1) {
  const label = text.toUpperCase()
  let cursor = x
  for (const char of label) {
    const glyph = GLYPHS[char] ?? GLYPHS["?"]
    if (!glyph) {
      cursor += 4 * scale
      continue
    }
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (!(glyph[row] & (1 << (4 - col)))) continue
        const px = cursor + col * scale
        const py = y + row * scale
        if (shadow !== null) image.rect(px + scale, py + scale, scale, scale, shadow, 0.65 * alpha)
        image.rect(px, py, scale, scale, color, alpha)
      }
    }
    cursor += 6 * scale
  }
  return cursor
}

function textWidth(text, scale = 1) {
  return text.length * 6 * scale - scale
}

function wrapText(text, maxChars) {
  const words = String(text).toUpperCase().split(/\s+/).filter(Boolean)
  const lines = []
  let line = ""
  for (const word of words) {
    if (word.length > maxChars) {
      if (line) {
        lines.push(line)
        line = ""
      }
      for (let i = 0; i < word.length; i += maxChars) lines.push(word.slice(i, i + maxChars))
      continue
    }
    if (!line) line = word
    else if (line.length + 1 + word.length <= maxChars) line += ` ${word}`
    else {
      lines.push(line)
      line = word
    }
  }
  if (line) lines.push(line)
  return lines
}

const DIRT = [0x6b4a2b, 0x5c3f24, 0x7a5535, 0x4a3320, 0x87613c]

function dirtBackground(image, width) {
  const tile = Math.max(6, Math.round(width / 80))
  for (let y = 0; y < width; y += tile) {
    for (let x = 0; x < width; x += tile) {
      const hash = (((x / tile) * 73856093) ^ ((y / tile) * 19349663)) >>> 0
      image.rect(x, y, tile, tile, DIRT[hash % DIRT.length])
    }
  }
  image.rect(0, 0, width, width, 0x000000, 0.58)
}

// A Minecraft-menu style card: dirt background, pixel font, drop shadows.
export function renderCard(options) {
  const width = options.width ?? 960
  const image = new Image(width, width, 0x141814)
  dirtBackground(image, width)
  image.rect(0, 0, width, 6, 0x5f9e3d, 0.95)
  image.rect(0, width - 6, width, 6, 0x5f9e3d, 0.95)

  const margin = Math.round(width * 0.07)
  const eyebrowScale = width >= 480 ? 2 : 1
  const bodyScale = width >= 480 ? 3 : 2
  let y = Math.round(width * 0.16)

  const eyebrow = String(options.eyebrow ?? "").trim()
  if (eyebrow) {
    drawText(image, eyebrow, margin, y, 0x86d94a, eyebrowScale, 0x000000)
    y += 10 * eyebrowScale + 16
  }

  const title = String(options.title ?? "").trim()
  let titleScale = 6
  const titleMax = (scale) => Math.max(8, Math.floor((width - margin * 2) / (6 * scale)))
  let titleLines = wrapText(title, titleMax(titleScale))
  while (
    titleScale > 2 &&
    (titleLines.length > 3 || titleLines.some((line) => textWidth(line, titleScale) > width - margin * 2))
  ) {
    titleScale--
    titleLines = wrapText(title, titleMax(titleScale))
  }
  const titleLineHeight = Math.round(10 * titleScale)
  for (const line of titleLines) {
    drawText(image, line, margin, y, 0xffffff, titleScale, 0x000000)
    y += titleLineHeight
  }
  y += Math.round(width * 0.05)

  for (const [index, line] of (options.body ?? []).entries()) {
    drawText(image, line, margin, y, index === 0 ? 0xffffff : 0xc8d0d8, bodyScale, 0x000000)
    y += Math.round(10 * bodyScale) + 6
  }

  const footer = String(options.footer ?? "").trim()
  if (footer) {
    drawText(image, footer, margin, width - margin - 7 * eyebrowScale, 0x9aa4ae, eyebrowScale, 0x000000)
  }

  mkdirSync(dirname(options.out), { recursive: true })
  const temporary = `${options.out}.tmp`
  writeFileSync(temporary, encodePng(width, width, image.data))
  renameSync(temporary, options.out)
}

// ---------------------------------------------------------------------------
// World frame

function readPlayers(world, usercache) {
  const cache = new Map()
  if (usercache && existsSync(usercache)) {
    try {
      for (const entry of JSON.parse(readFileSync(usercache, "utf8"))) {
        if (typeof entry?.name === "string" && typeof entry?.uuid === "string") {
          cache.set(entry.uuid.toLowerCase().replaceAll("-", ""), entry.name)
        }
      }
    } catch {
      // A missing or half-written cache only costs us names.
    }
  }

  const dir = playerDataDirectory(world)
  if (!existsSync(dir)) return []
  const players = []
  let saveTime = 0
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".dat"))) {
    const path = join(dir, file)
    let stat
    try {
      stat = statSync(path)
    } catch {
      continue
    }
    saveTime = Math.max(saveTime, stat.mtimeMs)
    let data
    try {
      data = readNbtFile(path)
    } catch {
      continue
    }
    const pos = data.Pos
    if (!Array.isArray(pos) || pos.length < 3) continue
    const uuid = file.slice(0, -4).toLowerCase().replaceAll("-", "")
    const dimension = typeof data.Dimension === "string" ? data.Dimension : "minecraft:overworld"
    players.push({
      uuid,
      name: cache.get(uuid) ?? offlineName(uuid),
      x: Number(pos[0]),
      y: Number(pos[1]),
      z: Number(pos[2]),
      health: Number.isFinite(data.Health) ? data.Health : 20,
      xp: Number.isFinite(data.XpLevel) ? data.XpLevel : 0,
      dimension,
      mtime: stat.mtimeMs,
    })
  }
  const onlineWindow = 60_000
  for (const player of players) player.online = saveTime - player.mtime < onlineWindow
  return players
}

function offlineName(uuid) {
  return `player_${uuid.slice(0, 6)}`
}

function playerColor(name) {
  const digest = createHash("md5").update(name).digest()
  const hue = digest[0] / 255
  const sat = 0.55 + (digest[1] / 255) * 0.2
  return hsvToRgb(hue, sat, 0.95)
}

function loadBounds(statePath) {
  if (!existsSync(statePath)) return null
  try {
    const state = JSON.parse(readFileSync(statePath, "utf8"))
    const centered = [state.centerX, state.centerY, state.centerZ, state.blocks].every(Number.isFinite)
    return centered && Object.hasOwn(BALL_ANGLES, state.angle) ? { ...state, anchor: true } : null
  } catch {
    return null
  }
}

const CENTRAL_FRACTION = 0.7

function updateBounds(state, players, { spawn, blocks, maxBlocks }) {
  const online = players.filter((player) => player.online && player.dimension === "minecraft:overworld")
  const mean = (axis) => online.reduce((sum, player) => sum + player[axis], 0) / online.length

  // Anchor on the first online bots, not the level spawn: a run can start far
  // from it. Then grow only as the farthest bot moves away, keeping every
  // marker inside the central 70% of the ball.
  const { centerX, centerY, centerZ } =
    state ??
    (online.length > 0
      ? { centerX: mean("x"), centerY: mean("y"), centerZ: mean("z") }
      : { centerX: spawn.x, centerY: spawn.y, centerZ: spawn.z })
  const reach = Math.max(
    0,
    ...online.map((player) => Math.hypot(player.x - centerX, player.y - centerY, player.z - centerZ)),
  )
  const size = Math.max(64, Math.ceil((2 * reach) / CENTRAL_FRACTION / 64) * 64)
  return {
    centerX,
    centerY,
    centerZ,
    blocks: Math.min(maxBlocks, Math.max(blocks, state?.blocks ?? 0, size)),
    angle: state?.angle,
    anchor: state !== null || online.length > 0,
  }
}

// Proto-chunks at the edge of the explored area are listed in the region file
// before their terrain exists; only these stages already hold real blocks.
const GENERATED = new Set(["carvers", "features", "initialize_light", "light", "spawn", "full"])

const WORLD_FLOOR = -64

// Always waterlogged, so drawing them as cubes would wall off the seafloor.
const UNDERWATER = new Set(["seagrass", "tall_seagrass", "kelp", "kelp_plant", "bubble_column"])

function voxelOf(name) {
  if (AIR.has(name)) return [0, 0]
  if (UNDERWATER.has(name)) return voxelOf("water")
  return [colorOf(name), name === "water" || name.includes("glass") || name.endsWith("ice") ? 2 : 1]
}

const MAX_CUBES = 192

export function ballVoxels(world, ball, maxCubes = MAX_CUBES) {
  const n = Math.min(ball.blocks, maxCubes)
  const step = ball.blocks / n
  const x0 = Math.floor(ball.centerX - ball.blocks / 2)
  const y0 = Math.floor(ball.centerY - ball.blocks / 2)
  const z0 = Math.floor(ball.centerZ - ball.blocks / 2)
  const colors = new Uint32Array(n * n * n)
  const kinds = new Uint8Array(n * n * n)

  const regionDir = regionDirectory(world)
  const regions = new Map()
  const chunks = new Map()
  const blocks = new Map()
  const chunkSections = (cx, cz) => {
    const key = `${cx},${cz}`
    if (chunks.has(key)) return chunks.get(key)
    const regionKey = `${cx >> 5},${cz >> 5}`
    if (!regions.has(regionKey)) regions.set(regionKey, openRegion(join(regionDir, `r.${regionKey.replace(",", ".")}.mca`)))
    const chunk = regions.get(regionKey)?.chunk(cx, cz)
    const status = String(chunk?.Status ?? "full").replace(/^minecraft:/, "")
    // Pre-1.18 chunks the server has not rewritten yet use another layout;
    // filling them like missing chunks beats punching a hole through the ball.
    const sections = Array.isArray(chunk?.sections) && GENERATED.has(status) ? new Map() : null
    for (const section of sections ? chunk.sections : []) {
      if (!Number.isFinite(section?.Y)) continue
      let read
      sections.set(section.Y, (index) => (read ??= sectionDecoder(section) ?? (() => "air"))(index))
    }
    chunks.set(key, sections)
    return sections
  }

  const half = n / 2
  for (let k = 0; k < n; k++) {
    const bz = Math.floor(z0 + (k + 0.5) * step)
    for (let i = 0; i < n; i++) {
      const reach = half * half - (i + 0.5 - half) ** 2 - (k + 0.5 - half) ** 2
      if (reach < 0) continue
      const span = Math.sqrt(reach)
      const bx = Math.floor(x0 + (i + 0.5) * step)
      const sections = chunkSections(bx >> 4, bz >> 4)
      const column = (bz & 15) * 16 + (bx & 15)
      for (let j = Math.max(0, Math.ceil(half - 0.5 - span)); j <= Math.min(n - 1, half - 0.5 + span); j++) {
        const by = Math.floor(y0 + (j + 0.5) * step)
        let name = by < 63 && by >= WORLD_FLOOR ? "stone" : "air"
        if (sections) name = sections.get(by >> 4)?.((by & 15) * 256 + column) ?? "air"
        let block = blocks.get(name)
        if (!block) blocks.set(name, (block = voxelOf(name)))
        const index = (j * n + k) * n + i
        colors[index] = block[0]
        kinds[index] = block[1]
      }
    }
  }
  return { n, step, x0, y0, z0, colors, kinds }
}

// Camera position as signs of x (east) and z (south).
export const BALL_ANGLES = { NE: [1, -1], SE: [1, 1], SW: [-1, 1], NW: [-1, -1] }

export function chooseAngle({ n, kinds }) {
  const sums = Object.fromEntries(Object.keys(BALL_ANGLES).map((angle) => [angle, 0]))
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      let top = n - 1
      while (top >= 0 && kinds[(top * n + k) * n + i] !== 1) top--
      sums[`${k < n / 2 ? "N" : "S"}${i < n / 2 ? "W" : "E"}`] += top
    }
  }
  return Object.keys(sums).reduce((best, angle) => (sums[angle] < sums[best] ? angle : best))
}

// 30 degrees of elevation is what makes the ground grid run at a 2:1 pixel
// slope; the projection stays a true orthographic one, so the ball is a circle.
const ELEVATION = Math.PI / 6

function ballBasis(angle) {
  const [east, south] = BALL_ANGLES[angle]
  const flat = Math.cos(ELEVATION) / Math.SQRT2
  const lift = Math.sin(ELEVATION)
  const view = [-east * flat, -lift, -south * flat]
  const right = [south / Math.SQRT2, 0, -east / Math.SQRT2]
  const up = [-right[2] * view[1], right[2] * view[0] - right[0] * view[2], right[0] * view[1]]
  return { view, right, up }
}

export function projectBall(ball, width, angle) {
  const { view, right, up } = ballBasis(angle)
  const hud = 8 + 16 * (width >= 480 ? 2 : 1)
  // Room below the ball for its drop shadow.
  const margin = Math.round(width * 0.07)
  const scale = ((width - hud) / 2 - margin) / (ball.blocks / 2)
  const centerX = width / 2
  const centerY = hud + (width - hud) / 2
  return (x, y, z) => {
    const dx = x - ball.centerX
    const dy = y - ball.centerY
    const dz = z - ball.centerZ
    return {
      px: centerX + scale * (dx * right[0] + dz * right[2]),
      py: centerY - scale * (dx * up[0] + dy * up[1] + dz * up[2]),
      depth: dx * view[0] + dy * view[1] + dz * view[2],
    }
  }
}

const MOODS = {
  day: { top: 0x8ccaf2, bottom: 0xffe0c8, shadow: 0x6a7aa8, cloud: 0xffffff, tint: [1.03, 1.02, 1] },
  golden: { top: 0xdcb4cc, bottom: 0xffe0c0, shadow: 0x8a6a8a, cloud: 0xfff0ea, tint: [1.02, 0.985, 0.96] },
  night: { top: 0x3a3a7a, bottom: 0x8c7ec4, shadow: 0x2a245a, cloud: 0x7e78bc, tint: [0.8, 0.8, 0.95] },
}

const smoothstep = (from, to, value) => {
  const t = clamp01((value - from) / (to - from))
  return t * t * (3 - 2 * t)
}

// dayLight is a clamped sine, so the sun height can be read back from it. Dawn
// and dusk share the golden mood: the tweened video only carries the light.
function moodOf(light) {
  const sun = (light - 0.62) / 0.38
  const day = smoothstep(0, 0.35, sun)
  const night = smoothstep(-0.2, -0.42, sun)
  return { day, golden: Math.max(0, 1 - day - night), night }
}

function blendMood(mood, key) {
  return [0, 1, 2].map((channel) =>
    Object.keys(MOODS).reduce((sum, name) => {
      const value = MOODS[name][key]
      return sum + mood[name] * (Array.isArray(value) ? value[channel] : rgb(value)[channel])
    }, 0),
  )
}

function paintSky(image, mood) {
  const [top, bottom] = [blendMood(mood, "top"), blendMood(mood, "bottom")]
  for (let y = 0; y < image.height; y++) {
    const t = y / (image.height - 1)
    image.rect(0, y, image.width, 1, hex(top.map((value, i) => value + (bottom[i] - value) * t)))
  }
  // Hashed positions, so the stars hold still from frame to frame.
  for (let star = 1; star <= 220; star++) {
    const hash = Math.imul(star, 2654435761) >>> 0
    const y = (Math.imul(hash, 40503) >>> 0) % image.height
    const alpha = mood.night * (0.5 + ((hash >>> 20) % 50) / 100)
    image.disc(hash % image.width, y, hash % 5 ? 0.7 : 1.8, 0xfff6d8, alpha)
  }
}

const CLOUDS = 12
const CLOUD_CELL = 0.022
const CLOUD_SIDE = 0.84
// Fraction of the frame width per second of video.
const CLOUD_SPEED = 0.01

function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

// Flat slabs of square cells like Minecraft's clouds, each row a span that
// narrows toward the top, with a shaded underside so they read as blocks.
// Rows are stratified so the clouds fill the whole height of the sky; they
// wrap around the frame width as they drift.
function paintClouds(image, mood, drift) {
  const { width, height } = image
  const face = blendMood(mood, "cloud")
  const colors = [hex(face), hex(face.map((value) => value * CLOUD_SIDE))]
  const alpha = 0.9 - 0.4 * mood.night
  const cell = Math.max(2, Math.round(width * CLOUD_CELL))
  const side = Math.max(1, Math.round(cell * 0.45))
  const cover = [new Float32Array(width * height), new Float32Array(width * height)]
  const fill = (layer, x0, x1, y0, y1) => {
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(width, Math.ceil(x1)); x++) {
        const value = Math.min(x + 1, x1) - Math.max(x, x0)
        const pixel = y * width + x
        if (value > cover[layer][pixel]) cover[layer][pixel] = value
      }
    }
  }
  for (let cloud = 0; cloud < CLOUDS; cloud++) {
    const random = seeded(cloud + 1)
    const columns = 4 + Math.floor(random() * 7)
    const rows = 2 + Math.floor(random() * 2)
    const top = Math.round(height * (0.07 + (0.82 * (cloud + random() * 0.6)) / CLOUDS))
    const left = (((random() * width - drift) % width) + width) % width
    const spans = Array.from({ length: rows }, (_, row) => {
      const inset = row === 0 ? 1 + Math.floor(random() * 2) : Math.floor(random() * 2)
      return [inset, Math.max(inset + 1, columns - inset - Math.floor(random() * 2))]
    })
    for (const shift of [-width, 0, width]) {
      spans.forEach(([from, to], row) => {
        const [x0, x1, y0] = [left + shift + from * cell, left + shift + to * cell, top + row * cell]
        fill(0, x0, x1, y0, y0 + cell)
        fill(1, x0, x1, y0 + cell, y0 + cell + side)
      })
    }
  }
  for (let pixel = 0; pixel < width * height; pixel++) {
    const layer = cover[0][pixel] > 0 ? 0 : cover[1][pixel] > 0 ? 1 : -1
    if (layer >= 0) image.blend(pixel % width, Math.floor(pixel / width), colors[layer], alpha * cover[layer][pixel])
  }
}

// Ends at zero so the last tweened frame matches the still final frame; the
// still before the tween is on screen for a single frame.
function cloudDrift(seconds, duration, width) {
  return CLOUD_SPEED * width * (seconds - duration)
}

const SIDE_SHADES = [0.93, 0.83]
const AO = [0.84, 0.9, 0.95, 1]
const BEVEL = 0.07
const TRANSLUCENT_ALPHA = 0.74
// Faces where the ball's surface cuts through the world: warm clay, lit as
// one smooth sphere so the stepped cut does not stripe the underside.
const CRUST = { color: 0xc48a62, mix: 0.45, ambient: 0.68, diffuse: 0.4, relief: 0.25 }
// Screen right, up and toward the viewer: light from the upper left.
const SUN = [-0.45, 0.65, 0.6].map((value, _, all) => value / Math.hypot(...all))

export function renderBall(voxels, { ball, width, angle, light = 1 }) {
  const { n, step, x0, y0, z0, colors, kinds } = voxels
  const [east, south] = BALL_ANGLES[angle]
  const project = projectBall(ball, width, angle)
  const mood = moodOf(light)
  const tint = blendMood(mood, "tint")
  const image = new Image(width, width)
  paintSky(image, mood)
  paintClouds(image, mood, 0)
  const depth = new Float32Array(width * width).fill(Infinity)
  const covered = new Uint8Array(width * width)
  const origin = project(x0, y0, z0)
  const axes = [project(x0 + step, y0, z0), project(x0, y0 + step, z0), project(x0, y0, z0 + step)].map((p) => [
    p.px - origin.px,
    p.py - origin.py,
    p.depth - origin.depth,
  ])
  const kindAt = (i, j, k) => (i < 0 || j < 0 || k < 0 || i >= n || j >= n || k >= n ? 0 : kinds[(j * n + k) * n + i])
  const half = n / 2
  const outside = (i, j, k) => (i + 0.5 - half) ** 2 + (j + 0.5 - half) ** 2 + (k + 0.5 - half) ** 2 > half * half

  const { view, right, up } = ballBasis(angle)
  const crustShade = (i, j, k) => {
    const normal = [i + 0.5 - half, j + 0.5 - half, k + 0.5 - half].map((value) => value / half)
    const along = (axis) => normal[0] * axis[0] + normal[1] * axis[1] + normal[2] * axis[2]
    const lambert = Math.max(0, along(right) * SUN[0] + along(up) * SUN[1] - along(view) * SUN[2])
    return CRUST.ambient + CRUST.diffuse * lambert
  }
  const tones = new Map()
  const toneOf = (color) => {
    let tone = tones.get(color)
    if (!tone) {
      const toy = toyColor(color)
      tones.set(color, (tone = [toy, mix(toy, CRUST.color, CRUST.mix)]))
    }
    return tone
  }

  const face = (normal, u, v, shade) => {
    const [a, b] = [axes[u.indexOf(1)], axes[v.indexOf(1)]]
    const det = a[0] * b[1] - a[1] * b[0]
    const offset = normal.map((value) => (value > 0 ? 1 : 0))
    const occluders = [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ].map(([du, dv]) =>
      [
        [du, 0],
        [0, dv],
        [du, dv],
      ].map(([su, sv]) => normal.map((value, axis) => value + su * u[axis] + sv * v[axis])),
    )
    // Which end of each face axis lies toward the light, and how far 1.2px is.
    const bevel = {
      sLit: a[0] + a[1] > 0,
      tLit: b[0] + b[1] > 0,
      s: 1.2 / Math.hypot(a[0], a[1]),
      t: 1.2 / Math.hypot(b[0], b[1]),
    }
    return { normal, a, b, det, offset, occluders, shade, bevel }
  }
  const top = face([0, 1, 0], [1, 0, 0], [0, 0, 1], 1)
  const sides = [face([east, 0, 0], [0, 0, 1], [0, 1, 0], 0), face([0, 0, south], [1, 0, 0], [0, 1, 0], 0)]
  // Light comes from the screen's upper left, whichever way the camera faces.
  for (const side of sides) {
    const facing = side.normal[0] * axes[0][0] + side.normal[2] * axes[2][0]
    side.shade = facing < 0 ? SIDE_SHADES[0] : SIDE_SHADES[1]
  }
  const faces = [top, ...sides]
  const unoccluded = [1, 1, 1, 1]

  const paint = (i, j, k, kind, color, f) => {
    const corner = [i + f.offset[0], j + f.offset[1], k + f.offset[2]]
    const ox = origin.px + corner[0] * axes[0][0] + corner[1] * axes[1][0] + corner[2] * axes[2][0]
    const oy = origin.py + corner[0] * axes[0][1] + corner[1] * axes[1][1] + corner[2] * axes[2][1]
    const od = origin.depth + corner[0] * axes[0][2] + corner[1] * axes[1][2] + corner[2] * axes[2][2]
    const cut = outside(i + f.normal[0], j + f.normal[1], k + f.normal[2])
    const ao = cut
      ? unoccluded
      : f.occluders.map(([side1, side2, diagonal]) => {
          const s1 = kindAt(i + side1[0], j + side1[1], k + side1[2]) === 1 ? 1 : 0
          const s2 = kindAt(i + side2[0], j + side2[1], k + side2[2]) === 1 ? 1 : 0
          const s3 = kindAt(i + diagonal[0], j + diagonal[1], k + diagonal[2]) === 1 ? 1 : 0
          return AO[s1 && s2 ? 0 : 3 - s1 - s2 - s3]
        })
    const grain = 0.985 + ((((i * 374761393) ^ (j * 1440662683) ^ (k * 668265263)) >>> 0) % 7) * 0.005
    const [toy, crust] = toneOf(color)
    const tone = cut && kind === 1 ? crust : toy
    const factor = (cut ? crustShade(i, j, k) * (1 + (f.shade - 1) * CRUST.relief) : f.shade) * grain
    const r = ((tone >> 16) & 0xff) * factor * tint[0]
    const g = ((tone >> 8) & 0xff) * factor * tint[1]
    const b = (tone & 0xff) * factor * tint[2]
    const alpha = kind === 1 ? 1 : TRANSLUCENT_ALPHA
    // Only convex top edges catch the bevel, so flat ground stays calm and
    // steps read like stacked toy blocks.
    const open =
      f === top && kind === 1 && !cut
        ? [kindAt(i - 1, j, k), kindAt(i + 1, j, k), kindAt(i, j, k - 1), kindAt(i, j, k + 1)].map((at) => at !== 1)
        : null
    const xs = [ox, ox + f.a[0], ox + f.b[0], ox + f.a[0] + f.b[0]]
    const ys = [oy, oy + f.a[1], oy + f.b[1], oy + f.a[1] + f.b[1]]
    const left = Math.max(0, Math.floor(Math.min(...xs)))
    const rightmost = Math.min(width - 1, Math.ceil(Math.max(...xs)))
    const upper = Math.max(0, Math.floor(Math.min(...ys)))
    const lower = Math.min(width - 1, Math.ceil(Math.max(...ys)))
    for (let py = upper; py <= lower; py++) {
      const qy = py + 0.5 - oy
      for (let px = left; px <= rightmost; px++) {
        const qx = px + 0.5 - ox
        const s = (qx * f.b[1] - qy * f.b[0]) / f.det
        const t = (f.a[0] * qy - f.a[1] * qx) / f.det
        if (s < 0 || s >= 1 || t < 0 || t >= 1) continue
        let shadeAo = (ao[0] * (1 - s) + ao[1] * s) * (1 - t) + (ao[2] * (1 - s) + ao[3] * s) * t
        if (open) {
          const { bevel } = f
          const [s0, s1] = [open[0] && s < bevel.s, open[1] && s > 1 - bevel.s]
          const [t0, t1] = [open[2] && t < bevel.t, open[3] && t > 1 - bevel.t]
          if ((bevel.sLit ? s0 : s1) || (bevel.tLit ? t0 : t1)) shadeAo *= 1 + BEVEL
          else if ((bevel.sLit ? s1 : s0) || (bevel.tLit ? t1 : t0)) shadeAo *= 1 - BEVEL / 2
        }
        const pixel = py * width + px
        const at = pixel * 4
        image.data[at] = image.data[at] * (1 - alpha) + Math.min(255, r * shadeAo) * alpha
        image.data[at + 1] = image.data[at + 1] * (1 - alpha) + Math.min(255, g * shadeAo) * alpha
        image.data[at + 2] = image.data[at + 2] * (1 - alpha) + Math.min(255, b * shadeAo) * alpha
        covered[pixel] = 1
        if (kind === 1) depth[pixel] = od + s * f.a[2] + t * f.b[2]
      }
    }
  }

  // Back to front: along any view ray each coordinate changes monotonically,
  // so nesting the axes far-to-near is a valid painter's order for grid cubes.
  const order = (sign) => (sign > 0 ? [...Array(n).keys()] : [...Array(n).keys()].reverse())
  const xs = order(east)
  const zs = order(south)
  for (let j = 0; j < n; j++) {
    for (const k of zs) {
      for (const i of xs) {
        const index = (j * n + k) * n + i
        const kind = kinds[index]
        if (kind === 0) continue
        for (const f of faces) {
          const neighbour = kindAt(i + f.normal[0], j + f.normal[1], k + f.normal[2])
          if (neighbour === 1 || (kind === 2 && neighbour === 2)) continue
          paint(i, j, k, kind, colors[index], f)
        }
      }
    }
  }
  dropShadow(image, covered, hex(blendMood(mood, "shadow")))
  return { image, depth }
}

// Sized from what was drawn, so a flat world floats over a flat shadow. It
// stays inside the frame and only shows where `under` is not. A ball lifted
// by `lift` (-1..1 of its bob) casts a slightly smaller, fainter shadow.
function dropShadow(image, covered, color, lift = 0, under = covered) {
  const { width } = image
  let [minX, maxX, maxY] = [width, -1, -1]
  for (let pixel = 0; pixel < covered.length; pixel++) {
    if (!covered[pixel]) continue
    const x = pixel % width
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    maxY = Math.floor(pixel / width)
  }
  if (maxX <= minX) return
  const restingRy = ((maxX - minX) / 2) * 0.17
  const cy = Math.min(maxY + 0.55 * restingRy, width - 1 - restingRy)
  const rx = ((maxX - minX) / 2) * (1 - 0.06 * lift)
  const ry = rx * 0.17
  const cx = (minX + maxX) / 2
  const strength = 0.26 * (1 - 0.25 * lift)
  for (let y = Math.ceil(cy - ry); y <= cy + ry; y++) {
    for (let x = Math.ceil(cx - rx); x <= cx + rx; x++) {
      const distance = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2
      if (distance < 1 && !under?.[y * width + x]) image.blend(x, y, color, strength * (1 - distance) ** 1.1)
    }
  }
}

export function isHidden(depth, project, player, width) {
  const eye = project(player.x, player.y + 1.6, player.z)
  const x = Math.floor(eye.px)
  const y = Math.floor(eye.py)
  if (x < 0 || y < 0 || x >= width || y >= width) return false
  return depth[y * width + x] < eye.depth - 0.25
}

function dayLight(dayTime) {
  const angle = ((dayTime % 24000) / 24000) * Math.PI * 2
  return Math.max(0.45, Math.min(1, 0.62 + 0.38 * Math.sin(angle)))
}

function clock(dayTime) {
  const hour = (Math.floor(dayTime / 1000) + 6) % 24
  const minute = Math.floor(((dayTime % 1000) / 1000) * 60)
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
}

function frameTime(name, fallback) {
  const match = /(\d{4})-?(\d{2})-?(\d{2})T(\d{2})-?(\d{2})-?(\d{2})Z/.exec(name)
  if (!match) return fallback
  const [, year, month, day, hour, minute, second] = match
  return `${year}-${month}-${day} ${hour}:${minute}:${second} UTC`
}

function pill(image, x, y, width, height, fill, alpha = 1, radius = height / 2) {
  image.roundRect(x, y + 2, width, height, radius, INK, 0.2 * alpha)
  image.roundRect(x, y, width, height, radius, fill, alpha)
}

function paintActors(image, options) {
  const { width, label, bounds, players, dayTime, raining, thundering, rise = 0 } = options
  const scale = width >= 480 ? 2 : 1
  const hudHeight = 8 + 16 * scale
  const project = projectBall(bounds, width, bounds.angle)
  const clampPixel = (value) => Math.max(8, Math.min(width - 9, Math.round(value)))
  const bots = players
    .filter((player) => player.online && player.dimension === "minecraft:overworld")
    .map((player) => {
      const point = project(player.x, player.y + 1, player.z)
      const [x, y] = [clampPixel(point.px), clampPixel(point.py - rise)]
      // A visible bot is a pin whose head floats over its block; a hidden one
      // stays a flat hollow ring on the spot.
      return { player, x, y, head: player.hidden ? y : y - 14, color: playerColor(player.name) }
    })

  for (const { player, x, head, color } of bots) {
    const textX = Math.max(5 * scale + 3, Math.min(width - textWidth(player.name, scale) - 5 * scale - 4, x + 10 * scale))
    const textY = Math.max(hudHeight + 4 + 2 * scale, head - Math.round(3.5 * scale))
    const labelWidth = textWidth(player.name, scale) + 2 * (4 * scale + 1)
    pill(image, textX - 4 * scale - 1, textY - 2 * scale, labelWidth, 11 * scale, mix(color, 0xffffff, 0.72), 0.96)
    drawText(image, player.name, textX, textY, mix(color, INK, 0.62), scale, null)
  }
  // Markers go over every label so a crowded build never hides where a bot is.
  for (const { player, x, y, head, color } of bots) {
    if (player.hidden) {
      image.disc(x, y, 7.5, 0xffffff, 0.85, 4.5)
      image.disc(x, y, 6, color, 1, 3.8)
    } else {
      image.softEllipse(x, y + 1, 8, 4, INK, 0.35)
      image.rect(x - 2, head, 4, y - head, INK, 0.2)
      image.rect(x - 1, head, 2, y - head, 0xffffff)
      image.disc(x, y, 2.4, 0xffffff)
      image.softEllipse(x + 1, head + 4, 11, 9, INK, 0.28)
      image.disc(x, head, 8.5, 0xffffff)
      image.disc(x, head, 6.5, color)
      image.disc(x - 2, head - 2, 1.8, 0xffffff, 0.6)
    }
    if (player.health <= 0) drawText(image, "X", x - 2 * scale, head - 3 * scale, INK, scale, null)
  }

  const weather = thundering ? "  STORM" : raining ? "  RAIN" : ""
  const lines = [label, `DAY ${Math.floor(dayTime / 24000)}  ${clock(dayTime)}${weather}`]
  pill(image, 6, 4, Math.max(...lines.map((line) => textWidth(line, scale))) + 12 * scale, 18 * scale, 0xffffff, 0.72, 7 * scale)
  drawText(image, lines[0], 6 + 6 * scale, 4 + 2 * scale, INK, scale, null)
  drawText(image, lines[1], 6 + 6 * scale, 4 + 10 * scale, 0x6a6290, scale, null)

  const online = players.filter((player) => player.online).length
  const count = `${online} BOT${online === 1 ? "" : "S"}`
  const countWidth = textWidth(count, scale) + 12 * scale
  pill(image, width - countWidth - 6, 4, countWidth, 11 * scale, 0xffffff, 0.72)
  drawText(image, count, width - countWidth - 6 + 6 * scale, 4 + 2 * scale, INK, scale, null)
}

const FEED_COLORS = {
  chat: INK,
  whisper: 0x8a4aa8,
  death: 0xd0384a,
  kick: 0xd0384a,
}

function clockSpan(ms) {
  const total = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`
}

function feedPanel(image, options) {
  const { width, at, events, startedAt, scale, maxLines, feedSeconds } = options
  const panelWidth = Math.round(width * 0.62)
  const maxChars = Math.max(10, Math.floor((panelWidth - 24) / (6 * scale)))
  const groups = []
  let used = 0
  const relevant = eventsBefore(events, at, feedSeconds).filter((event) => FEED_KINDS.has(event.kind))
  for (let i = relevant.length - 1; i >= 0 && used < maxLines; i--) {
    const event = relevant[i]
    const body =
      event.kind === "chat" || event.kind === "whisper"
        ? `${event.from ?? "?"}: ${event.text}`
        : String(event.text ?? "")
    if (!body) continue
    const wrapped = wrapText(`[${clockSpan(event.at - startedAt)}] ${body}`, maxChars)
    // A wrapped message keeps its lines together; the newest messages win.
    const group = wrapped.slice(0, maxLines - used).map((text) => ({ text, color: FEED_COLORS[event.kind] ?? INK }))
    groups.push(group)
    used += group.length
  }
  const lines = groups.reverse().flat()
  if (lines.length === 0) return

  const padding = Math.round(5 * scale)
  const lineHeight = 9 * scale
  const height = lines.length * lineHeight + padding * 2 - 2 * scale
  const margin = Math.round(width * 0.02)
  const x = margin
  const y = width - height - margin - 2
  pill(image, x, y, panelWidth, height, 0xffffff, 0.82, 6 * scale)
  lines.forEach((line, index) => {
    drawText(image, line.text, x + padding, y + padding + index * lineHeight, line.color, scale, null)
  })
}

function toastLayout({ width, scale, event }) {
  const title = String(event.title ?? "").trim()
  if (!title) return null
  const padding = Math.round(6 * scale)
  const icon = 7 * scale + 4 * scale
  const gap = Math.round(4 * scale)
  const eyebrow = "ADVANCEMENT MADE!"
  const lines = wrapText(title, Math.max(8, Math.round((width * 0.4) / (6 * scale))))
  const content = Math.max(textWidth(eyebrow, scale), ...lines.map((line) => textWidth(line, scale)))
  return {
    eyebrow,
    lines,
    padding,
    icon,
    gap,
    panelWidth: padding * 2 + icon + gap + content,
    panelHeight: padding * 2 + 10 * scale + lines.length * 9 * scale - 2 * scale,
  }
}

function toastPanel(image, options) {
  const { scale, alpha = 1, chromeAlpha = alpha } = options
  const { eyebrow, lines, padding, icon, gap, panelWidth, panelHeight } = options.layout
  const x = Math.round(options.x)
  const y = Math.round(options.y)
  pill(image, x, y, panelWidth, panelHeight, 0xffffff, 0.94 * chromeAlpha, 6 * scale)

  const iconX = x + padding
  const iconY = y + Math.round((panelHeight - icon) / 2)
  image.roundRect(iconX, iconY, icon, icon, 2 * scale, 0xf2b84a, alpha)
  image.roundRect(iconX + scale, iconY + scale, icon - 2 * scale, Math.round(icon / 3), scale, 0xffe08a, alpha)

  const textX = iconX + icon + gap
  drawText(image, eyebrow, textX, y + padding, 0xd9822b, scale, null, alpha)
  lines.forEach((line, index) => {
    drawText(image, line, textX, y + padding + 10 * scale + index * 9 * scale, INK, scale, null, alpha)
  })
}

function progressPanel(image, options) {
  const { margin, scale, reached, y } = options
  const label = MILESTONES.map((milestone) => milestone.label).join(" > ")
  pill(image, margin - 5 * scale, y - 2 * scale, textWidth(label, scale) + 10 * scale, 11 * scale, 0xffffff, 0.72)
  let x = margin
  MILESTONES.forEach((milestone, index) => {
    if (index > 0) x = drawText(image, " > ", x, y, 0xb8b2d0, scale, null)
    x = drawText(image, milestone.label, x, y, reached.has(milestone.id) ? 0x3f9a4a : 0x9a94b4, scale, null)
  })
}

// Draws the run's transcript over a map frame: the progress ladder under the
// HUD, the advancement toasts still inside their window, and the chat feed
// anchored at the bottom left. Nothing here reaches a server frame.
export function paintOverlay(image, options) {
  const {
    width,
    at,
    events = [],
    startedAt,
    feedMs = 120_000,
    toastMs = 5000,
    enterMs = 0,
    exitMs = 0,
    maxToasts = 4,
    maxLines = 6,
  } = options
  if (events.length === 0 || !Number.isFinite(at)) return
  const scale = width >= 480 ? 2 : 1
  const margin = Math.round(width * 0.02)
  const past = eventsBefore(events, at)
  const reached = new Set(past.filter((event) => event.kind === "milestone" && event.milestone).map((event) => event.milestone))
  if (events.some((event) => event.kind === "milestone" && event.milestone)) {
    progressPanel(image, { margin, scale, reached, y: 8 + 16 * scale + 8 })
  }

  // Newest on top, older ones stacked below until their own window ends.
  // Entrance and exit are pure functions of age, so a new toast never restarts
  // the animation of the ones already on screen.
  const active = past
    .filter((event) => (event.kind === "achievement" || event.kind === "milestone") && at - event.at <= toastMs)
    .slice(-maxToasts)
    .reverse()
    .map((event) => {
      const age = at - event.at
      const entering = enterMs > 0 ? 1 - (1 - Math.min(1, age / enterMs)) ** 3 : 1
      const settling = enterMs > 0 ? 1 - (1 - Math.min(1, age / (enterMs * 0.5))) ** 3 : 1
      const leaving = exitMs > 0 ? Math.min(1, Math.max(0, 1 - (toastMs - age) / exitMs)) : 0
      return { layout: toastLayout({ width, scale, event }), entering, settling, leaving }
    })
    .filter((toast) => toast.layout)
  if (active.length > 0) {
    const stackWidth = Math.max(...active.map((toast) => toast.layout.panelWidth))
    const stackGap = Math.round(4 * scale)
    const stackX = Math.max(2, width - stackWidth - margin)
    const slide = Math.round(width * 0.04)
    const stack = []
    let y = 8 + 16 * scale + 8
    for (const toast of active) {
      stack.push({ toast, y })
      // A slot opens faster than the text fade, so a burst of achievements
      // separates into rows instead of piling up for the first frames.
      y += (toast.layout.panelHeight + stackGap) * toast.settling * (1 - toast.leaving)
    }
    // Oldest first, so an entering toast covers the one it is pushing down.
    for (let index = stack.length - 1; index >= 0; index--) {
      const { toast, y: top } = stack[index]
      const offset = Math.round((1 - toast.entering) * slide + toast.leaving * slide * 0.6)
      const fading = 1 - toast.leaving
      toastPanel(image, {
        x: stackX + offset,
        y: top,
        scale,
        layout: toast.layout,
        alpha: Math.min(toast.entering, fading),
        // The box lands almost at once so stacked toasts occlude each other
        // instead of showing their text through the one sliding in.
        chromeAlpha: toast.leaving > 0 ? fading : Math.min(1, toast.entering * 3),
      })
    }
  }

  feedPanel(image, {
    width,
    at,
    events,
    startedAt: Number.isFinite(startedAt) ? startedAt : events[0].at,
    scale,
    maxLines,
    feedSeconds: feedMs / 1000,
  })
}

export function createImage(width, height = width, background = 0x10141b) {
  return new Image(width, height, background)
}

export function renderFrame(options) {
  const {
    world,
    usercache,
    out,
    name,
    width = 960,
    blocks = 128,
    maxBlocks = 4096,
    terrainLayer = false,
    now = new Date(),
  } = options

  const level = readNbtFile(join(world, "level.dat"))
  const data = level.Data ?? level
  const dayTime = Number(data.DayTime ?? data.Time ?? 0)
  const raining = data.raining === 1 || data.raining === true
  const thundering = data.thundering === 1 || data.thundering === true
  const [spawnX, spawnY, spawnZ] = data.spawn?.pos ?? [data.SpawnX, data.SpawnY, data.SpawnZ]
  const spawn = {
    x: Number.isFinite(spawnX) ? spawnX : 0,
    y: Number.isFinite(spawnY) ? spawnY : 64,
    z: Number.isFinite(spawnZ) ? spawnZ : 0,
  }

  const players = readPlayers(world, usercache)
  const boundsFile = join(options.framesDir ?? dirname(out), ".bounds.json")
  const grown = updateBounds(loadBounds(boundsFile), players, { spawn, blocks, maxBlocks })
  const voxels = ballVoxels(world, grown)
  const bounds = { ...grown, angle: grown.angle ?? chooseAngle(voxels) }
  if (options.framesDir) {
    mkdirSync(options.framesDir, { recursive: true })
    if (bounds.anchor) writeFileSync(boundsFile, `${JSON.stringify(bounds, null, 2)}\n`)
  }

  const light = dayLight(dayTime)
  const { image, depth } = renderBall(voxels, { ball: bounds, width, angle: bounds.angle, light })
  // The tweened run video reuses this actor-free layer as its base, so blocks
  // appear when the snapshot recorded them instead of at compose time.
  if (terrainLayer && options.framesDir) {
    const dir = join(options.framesDir, "terrain")
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${name}.png`), encodePng(width, width, image.data))
  }
  const project = projectBall(bounds, width, bounds.angle)
  // A coarse cell can hold the eye inside solid stone it merely stands on.
  const lift = voxels.step - 1
  const seen = players.map((player) => ({
    ...player,
    hidden:
      player.dimension === "minecraft:overworld" && isHidden(depth, project, { ...player, y: player.y + lift }, width),
  }))
  paintActors(image, {
    width,
    label: frameTime(name, now.toISOString().slice(0, 19).replace("T", " ")),
    bounds,
    players: seen,
    dayTime,
    raining,
    thundering,
  })

  mkdirSync(dirname(out), { recursive: true })
  const temporary = `${out}.tmp`
  writeFileSync(temporary, encodePng(width, width, image.data))
  renameSync(temporary, out)

  const meta = {
    frame: name,
    ts: now.toISOString(),
    world,
    dayTime,
    day: Math.floor(dayTime / 24000),
    clock: clock(dayTime),
    light,
    weather: thundering ? "thunder" : raining ? "rain" : "clear",
    bounds,
    players: seen.map(({ uuid, name: playerName, x, y, z, health, xp, dimension, online: isOnline, hidden }) => ({
      uuid,
      name: playerName,
      x,
      y,
      z,
      health,
      xp,
      dimension,
      online: isOnline,
      hidden,
    })),
  }
  writeFileSync(join(dirname(out), `${name}.json`), `${JSON.stringify(meta, null, 2)}\n`)
  return meta
}

function parseFrameTime(value) {
  const match = /(\d{4})-?(\d{2})-?(\d{2})T(\d{2})-?(\d{2})-?(\d{2})Z/.exec(String(value))
  if (!match) return null
  const [, year, month, day, hour, minute, second] = match
  return Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second))
}

export function interpolatePlayers(a, b, t) {
  const next = new Map((b.players ?? []).map((player) => [player.uuid, player]))
  const players = []
  for (const player of a.players ?? []) {
    const target = next.get(player.uuid)
    if (!target || player.dimension !== target.dimension) {
      players.push(player)
      continue
    }
    players.push({
      ...player,
      x: player.x + (target.x - player.x) * t,
      y: player.y + (target.y - player.y) * t,
      z: player.z + (target.z - player.z) * t,
      health: target.health,
      // Online-ness flips at the snapshot that saw it change: a bot that logs
      // in would otherwise slide over from where it last logged out.
      online: t >= 1 ? target.online : player.online,
    })
    next.delete(player.uuid)
  }
  for (const player of next.values()) {
    if (t >= 1) players.push(player)
  }
  return players
}

const BOB_HEIGHT = 0.022

// Incommensurate periods so the float never visibly repeats. The envelope
// settles it at rest by the still frames on either side of the tween.
function bob(seconds, duration) {
  const wave =
    0.55 * Math.sin((2 * Math.PI * seconds) / 7.3) +
    0.3 * Math.sin((2 * Math.PI * seconds) / 4.7 + 1.1) +
    0.15 * Math.sin((2 * Math.PI * seconds) / 12.9 + 2.3)
  return wave * smoothstep(0, 2, seconds) * smoothstep(duration, duration - 2, seconds)
}

// Terrain layers have the sky and drop shadow baked in. The sky is a pure
// function of the light, so the ball is whatever differs from it inside the
// sphere's outline; near the rim, where cubes poke past the sphere, shadow
// pixels are told apart by lying on the sky-to-shadow blend.
function separateBall(base, bounds, light) {
  const { width } = base
  const mood = moodOf(light)
  const bare = new Image(width, width)
  paintSky(bare, mood)
  const sky = new Image(width, width)
  bare.data.copy(sky.data)
  paintClouds(sky, mood, 0)
  const shadow = blendMood(mood, "shadow")
  const project = projectBall(bounds, width, bounds.angle)
  const { right } = ballBasis(bounds.angle)
  const half = bounds.blocks / 2
  const center = project(bounds.centerX, bounds.centerY, bounds.centerZ)
  const radius = project(bounds.centerX + right[0] * half, bounds.centerY, bounds.centerZ + right[2] * half).px - center.px
  const cell = radius / half
  const step = bounds.blocks / Math.min(bounds.blocks, MAX_CUBES)
  const rim = cell * (2 + step)
  const channels = [0, 1, 2]
  const shaded = (at) => {
    const toward = channels.map((c) => shadow[c] - sky.data[at + c])
    const seen = channels.map((c) => base.data[at + c] - sky.data[at + c])
    const alpha = channels.reduce((sum, c) => sum + toward[c] * seen[c], 0) / channels.reduce((sum, c) => sum + toward[c] ** 2, 0)
    return alpha >= 0 && alpha <= 0.3 && channels.every((c) => Math.abs(toward[c] * alpha - seen[c]) <= 2)
  }
  const covered = new Uint8Array(width * width)
  const pixels = []
  for (let pixel = 0; pixel < covered.length; pixel++) {
    const at = pixel * 4
    if (base.data.compare(sky.data, at, at + 3, at, at + 3) === 0) continue
    // Layers recorded before clouds existed show the bare sky.
    if (base.data.compare(bare.data, at, at + 3, at, at + 3) === 0) continue
    const distance = Math.hypot((pixel % width) + 0.5 - center.px, Math.floor(pixel / width) + 0.5 - center.py)
    if (distance > radius + rim || (distance > radius - rim && shaded(at))) continue
    covered[pixel] = 1
    pixels.push(pixel)
  }
  return { bare, mood, covered, pixels, shadow: hex(shadow) }
}

function floatBall(base, ball, lift, rise, drift) {
  const { width } = base
  const image = new Image(width, width)
  ball.bare.data.copy(image.data)
  paintClouds(image, ball.mood, drift)
  dropShadow(image, ball.covered, ball.shadow, lift, null)
  for (const pixel of ball.pixels) {
    const target = pixel - rise * width
    if (target >= 0 && target < width * width) base.data.copy(image.data, target * 4, pixel * 4, pixel * 4 + 4)
  }
  return image
}

// Renders the interval between consecutive snapshots from one terrain image,
// moving each player along a straight line. Returns null when the snapshots do
// not record a readable ball view, so the caller can fall back to still frames.
export function tweenFrames(framesDir, selected, { width, fps, secondsPerFrame, outDir, timeline = [], startedAt }) {
  const metas = selected.map((file) => {
    try {
      return JSON.parse(readFileSync(join(framesDir, file.replace(/\.png$/, ".json")), "utf8"))
    } catch {
      return null
    }
  })
  const ballFrame = (meta) =>
    meta?.world &&
    existsSync(join(meta.world, "level.dat")) &&
    Number.isFinite(meta.bounds?.centerY) &&
    Object.hasOwn(BALL_ANGLES, meta.bounds?.angle)
  if (metas.length < 2 || !metas.every(ballFrame)) return null

  mkdirSync(outDir, { recursive: true })
  const steps = Math.max(2, Math.round(secondsPerFrame * fps))
  // composeVideo shows the first snapshot for one frame ahead of the tween.
  const duration = ((metas.length - 1) * steps + 1) / fps
  const terrains = new Map()
  const files = []
  let index = 0

  for (let i = 0; i < metas.length - 1; i++) {
    const a = metas[i]
    const b = metas[i + 1]
    const bounds = a.bounds
    const layer = join(framesDir, "terrain", `${a.frame}.png`)
    // A layer is unique per snapshot, so caching it only pins megabytes; keep
    // the shared-bounds cache for the fallback that renders from the world.
    const key = existsSync(layer)
      ? null
      : `${a.world}|${bounds.centerX}|${bounds.centerY}|${bounds.centerZ}|${bounds.blocks}|${width}`
    let base = key ? terrains.get(key) : null
    if (!base) {
      // Prefer the actor-free terrain layer recorded with the snapshot: the
      // world directory is shared by every frame, so reading it here would
      // draw the finished build behind the whole video.
      let png = null
      if (key === null) {
        try {
          png = decodePng(readFileSync(layer))
        } catch {
          png = null
        }
      }
      if (png && png.width === width) {
        base = new Image(width, width)
        png.rgba.copy(base.data)
      } else {
        base = renderBall(ballVoxels(a.world, bounds), {
          ball: bounds,
          width,
          angle: bounds.angle,
          light: dayLight(a.dayTime),
        }).image
      }
      if (key) terrains.set(key, base)
    }
    const ball = separateBall(base, bounds, dayLight(a.dayTime))

    const from = parseFrameTime(a.frame) ?? Date.parse(a.ts)
    const to = parseFrameTime(b.frame) ?? Date.parse(b.ts)
    // The video compresses a run by orders of magnitude, so a chat line or a
    // toast measured in run time would last a frame or two. Keep at least a
    // readable slice of screen time at every speed.
    const runMsPerVideoSecond = Number.isFinite(from) && Number.isFinite(to) ? ((to - from) / steps) * fps : 1000
    const overlay = {
      feedMs: Math.max(120_000, Math.round(2 * runMsPerVideoSecond)),
      toastMs: Math.max(5_000, Math.round(1.5 * runMsPerVideoSecond)),
      // 180ms in, 140ms out of screen time, stretched by the same compression.
      enterMs: Math.round(0.18 * runMsPerVideoSecond),
      exitMs: Math.round(0.14 * runMsPerVideoSecond),
    }
    for (let step = 0; step < steps; step++) {
      const t = (step + 1) / steps
      const players = interpolatePlayers(a, b, t)
      const dayTime = a.dayTime + (b.dayTime - a.dayTime) * t
      const at = Number.isFinite(from) && Number.isFinite(to) ? from + (to - from) * t : Date.now()
      // Video time, not run time, so --video-speed never makes it frantic.
      const lift = bob((index + 1) / fps, duration)
      const rise = Math.round(lift * BOB_HEIGHT * width)
      const image = floatBall(base, ball, lift, rise, cloudDrift((index + 1) / fps, duration, width))
      paintActors(image, {
        width,
        label: `${new Date(at).toISOString().slice(0, 19).replace("T", " ")} UTC`,
        bounds,
        rise,
        players,
        dayTime,
        raining: a.weather === "rain" || a.weather === "thunder",
        thundering: a.weather === "thunder",
      })
      paintOverlay(image, { width, at, events: timeline, startedAt, ...overlay })
      const file = join(outDir, `${String(index++).padStart(6, "0")}.png`)
      writeFileSync(file, encodePng(width, width, image.data))
      files.push(file)
    }
  }
  return { files, steps }
}

// ---------------------------------------------------------------------------
// Video

function listFrames(framesDir) {
  if (!existsSync(framesDir)) return []
  return readdirSync(framesDir)
    .filter((file) => file.endsWith(".png"))
    .sort()
}

export function makeVideo(options) {
  const {
    framesDir,
    out,
    secondsPerFrame = 0.5,
    ffmpeg = process.env.FFMPEG ?? "ffmpeg",
    keepHours = 0,
  } = options
  const frames = listFrames(framesDir)
  if (frames.length === 0) throw new Error(`no frames in ${framesDir}`)
  if (secondsPerFrame <= 0) throw new Error("seconds per frame must be positive")

  mkdirSync(dirname(out), { recursive: true })
  const args = [
    "-y",
    "-loglevel",
    "error",
    "-framerate",
    String(1 / secondsPerFrame),
    "-pattern_type",
    "glob",
    "-i",
    join(framesDir, "*.png"),
    "-vf",
    "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p",
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "20",
    "-movflags",
    "+faststart",
    out,
  ]
  execFileSync(ffmpeg, args, { stdio: "inherit" })

  if (keepHours > 0) {
    const cutoff = Date.now() - keepHours * 3600_000
    const newest = frames.at(-1)
    for (const file of frames) {
      if (file === newest) continue
      const path = join(framesDir, file)
      try {
        if (statSync(path).mtimeMs < cutoff) {
          rmSync(path, { force: true })
          rmSync(join(framesDir, `${file.slice(0, -4)}.json`), { force: true })
        }
      } catch {
        // A frame that vanished mid-prune is already gone.
      }
    }
  }

  return { frames: frames.length, seconds: frames.length * secondsPerFrame, out }
}

function frameTimestamp(framesDir, file) {
  const name = file.replace(/\.png$/, "")
  const match = /(\d{4})-?(\d{2})-?(\d{2})T(\d{2})-?(\d{2})-?(\d{2})Z/.exec(name)
  if (match) {
    const [, year, month, day, hour, minute, second] = match
    return Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second))
  }
  try {
    const ts = Date.parse(JSON.parse(readFileSync(join(framesDir, `${name}.json`), "utf8")).ts)
    if (Number.isFinite(ts)) return ts
  } catch {
    // Fall back to the file's mtime.
  }
  try {
    return statSync(join(framesDir, file)).mtimeMs
  } catch {
    return 0
  }
}

function selectFrames(framesDir, since, until, onlineOnly = false) {
  const from = Number.isFinite(Date.parse(since)) ? Date.parse(since) : -Infinity
  const to = Number.isFinite(Date.parse(until)) ? Date.parse(until) : Infinity
  return listFrames(framesDir).filter((file) => {
    const ts = frameTimestamp(framesDir, file)
    return ts === 0 || (ts >= from && ts <= to)
  }).filter((file) => {
    if (!onlineOnly) return true
    try {
      const meta = JSON.parse(readFileSync(join(framesDir, file.replace(/\.png$/, ".json")), "utf8"))
      return !Array.isArray(meta.players) || meta.players.some((player) => player.online)
    } catch {
      return true
    }
  })
}

// Intro card, tweened frames, the final frame, and an outro card, repeated at
// a fixed rate into a temporary directory so each segment keeps its duration.
export function composeVideo(options) {
  const {
    out,
    framesDir,
    since,
    until,
    frame,
    intro,
    introSeconds = 3,
    outro,
    outroSeconds = 4,
    speed = 1,
    frameSeconds = 2,
    width = 960,
    transcripts,
    ffmpeg = process.env.FFMPEG ?? "ffmpeg",
    fps: requestedFps = 30,
    tween = true,
    onlineOnly = false,
  } = options
  const runEvents = transcripts ? readTimeline(transcripts) : []
  // Timestamps in the feed count from the first transcript event, which is the
  // run starting; `since` only pads the frame selection window.
  const timelineStart = runEvents[0]?.at ?? (Number.isFinite(Date.parse(since)) ? Date.parse(since) : undefined)
  const secondsPerFrame = options.secondsPerFrame ?? 0.5 / speed
  // Keep at least three tween samples per snapshot even at 10x/20x playback.
  const fps = Math.max(requestedFps, Math.ceil(3 / secondsPerFrame))
  if (!(speed > 0) || !(fps > 0) || !(secondsPerFrame > 0) || introSeconds < 0 || outroSeconds < 0) {
    throw new Error("durations must be positive")
  }

  const frames = framesDir ? selectFrames(framesDir, since, until, options.onlineOnly === true) : []
  if (framesDir && frames.length === 0) {
    console.error(`video: no frames in ${framesDir} for the selected window; using the final frame only`)
  }
  const work = join(dirname(out), `.compose-${process.pid}`)
  rmSync(work, { recursive: true, force: true })
  let tweened = null
  if (tween && frames.length >= 2) {
    try {
      tweened = tweenFrames(framesDir, frames, {
        width,
        fps,
        secondsPerFrame,
        outDir: join(work, "frames"),
        timeline: runEvents,
        startedAt: timelineStart,
      })
    } catch (error) {
      console.error(`tween: ${error instanceof Error ? error.message : String(error)}; using still frames`)
      tweened = null
    }
  }

  const entries = []
  if (intro) entries.push({ file: intro, duration: introSeconds })
  if (tweened) {
    entries.push({ file: join(framesDir, frames[0]), duration: 1 / fps })
    for (const file of tweened.files) entries.push({ file, duration: 1 / fps })
  } else {
    for (const file of frames) entries.push({ file: join(framesDir, file), duration: secondsPerFrame })
  }
  if (frame) entries.push({ file: frame, duration: frameSeconds })
  if (outro) entries.push({ file: outro, duration: outroSeconds })
  if (entries.length === 0) throw new Error("nothing to compose")

  mkdirSync(dirname(out), { recursive: true })
  const timeline = join(work, "timeline")
  mkdirSync(timeline, { recursive: true })
  let index = 0
  try {
    for (const entry of entries) {
      const repeats = Math.max(1, Math.round(entry.duration * fps))
      for (let i = 0; i < repeats; i++) {
        symlinkSync(entry.file, join(timeline, `${String(index++).padStart(6, "0")}.png`))
      }
    }
    execFileSync(
      ffmpeg,
      [
        "-y",
        "-loglevel",
        "error",
        "-framerate",
        String(fps),
        "-pattern_type",
        "glob",
        "-i",
        join(timeline, "*.png"),
        "-vf",
        `scale=${width}:${width}:flags=neighbor,format=yuv420p`,
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "20",
        "-movflags",
        "+faststart",
        out,
      ],
      { stdio: "inherit" },
    )
  } finally {
    rmSync(work, { recursive: true, force: true })
  }

  return {
    entries: entries.length,
    frames: frames.length,
    tweened: tweened?.files.length ?? 0,
    events: runEvents.length,
    fps,
    seconds: index / fps,
    out,
  }
}

// ---------------------------------------------------------------------------
// RCON (save-all before a snapshot, so player positions on disk are current)

function rconPacket(id, type, body) {
  const payload = Buffer.from(body, "utf8")
  const packet = Buffer.alloc(14 + payload.length)
  packet.writeInt32LE(10 + payload.length, 0)
  packet.writeInt32LE(id, 4)
  packet.writeInt32LE(type, 8)
  payload.copy(packet, 12)
  packet[12 + payload.length] = 0
  packet[13 + payload.length] = 0
  return packet
}

export function rcon({ host = "127.0.0.1", port = 25575, password, command, timeout = 5000 }) {
  return new Promise((resolvePromise, reject) => {
    const socket = connect({ host, port })
    let buffer = Buffer.alloc(0)
    let authenticated = false
    let settled = false
    const timer = setTimeout(() => finish(new Error(`rcon timed out after ${timeout}ms`)), timeout)

    function finish(error, value) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      if (error) reject(error)
      else resolvePromise(value)
    }

    socket.on("error", (error) => finish(error))
    socket.on("connect", () => socket.write(rconPacket(1, 3, password)))
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk])
      while (buffer.length >= 4) {
        const length = buffer.readInt32LE(0)
        if (buffer.length < 4 + length) break
        const id = buffer.readInt32LE(4)
        const type = buffer.readInt32LE(8)
        const body = buffer.toString("utf8", 12, 4 + length - 2)
        buffer = buffer.subarray(4 + length)
        if (id === -1) return finish(new Error("rcon authentication failed"))
        if (!authenticated) {
          authenticated = true
          socket.write(rconPacket(2, 2, command))
        } else if (type === 0) {
          return finish(null, body)
        }
      }
    })
  })
}

// ---------------------------------------------------------------------------
// CLI

function parseArgs(argv) {
  const [command = "help", ...rest] = argv
  const options = {}
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    if (!arg.startsWith("--")) continue
    const key = arg.slice(2)
    const next = rest[i + 1]
    if (next === undefined || next.startsWith("--")) options[key] = true
    else {
      options[key] = next
      i++
    }
  }
  return { command, options }
}

function numberOption(options, key, fallback) {
  const value = Number(options[key])
  return Number.isFinite(value) ? value : fallback
}

function usage() {
  console.log(`Usage: node tools/map.mjs <command> [options]

Commands:
  frame   Render one isometric PNG frame from a world (or a ZFS snapshot)
  card    Render a title or stats card with the pixel font
  compose Intro card, selected frames, final frame and outro card into a video
  timeline Print transcript events (chat, deaths, achievements, milestones)
  video   Encode the frame directory to an H.264 timelapse
  save    Flush the server to disk over RCON (run before a snapshot)
  help    Show this help

frame:
  --snapshot <dir>   Server data directory (contains world/ and usercache.json)
  --world <dir>      World directory instead of --snapshot
  --names <file>     usercache.json when using --world
  --out <dir>        Frame directory (default: ./frames)
  --name <name>      Frame name (default: snapshot basename or UTC timestamp)
  --width <px>       Image width and height (default 960)
  --blocks <n>       Minimum ball diameter in blocks (default 128)
  --max-blocks <n>   Maximum diameter after auto-fit (default 4096)
  --terrain          Also write terrain/<name>.png, the map without actors or
                     HUD; the tweened run video uses it as its base layer

card:
  --out <file>       Output .png
  --eyebrow <text>   Small green heading
  --title <text>     Large wrapped title
  --body <text>      Body lines separated by \\n
  --footer <text>    Small footer
  --width <px>       Image width and height (default 960)

compose:
  --out <file>       Output .mp4
  --intro <png>      Opening card
  --intro-seconds <s>  Default 3
  --frames <dir>     Server frame directory
  --since <iso>      Only frames at or after this time
  --until <iso>      Only frames at or before this time
  --frame <png>      Final frame, always appended
  --frame-seconds <s>  Default 2
  --speed <x>        Playback speed, 5/10/20 etc; default 1
  --fps <n>          Minimum output frame rate; default 30 (raised for speed)
  --seconds-per-frame <s>  Explicit interval length, overrides --speed
  --no-tween         Do not interpolate positions between snapshots
  --online-only      Only frames with at least one online bot
  --transcripts <dir>  Transcript directory; draws chat, deaths and toasts
  --outro <png>      Closing stats card
  --outro-seconds <s>  Default 4
  --width <px>       Output width and height (default 960)
  --ffmpeg <path>    ffmpeg binary (env FFMPEG)

timeline:
  --transcripts <dir>  Transcript directory (default: ./transcripts)

video:
  --frames <dir>     Frame directory
  --out <file>       Output .mp4 (default: frames/map.mp4)
  --seconds-per-frame <s>  Default 0.5
  --ffmpeg <path>    ffmpeg binary (env FFMPEG)
  --keep-hours <h>   Prune frames older than this (default: keep all)

save:
  --host <host>      RCON host (default 127.0.0.1)
  --port <port>      RCON port (default 25575)
  --password <pw>    RCON password
  --command <cmd>    Server command (default: save-all flush)
`)
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2))
  if (command === "help" || options.help) {
    usage()
    return 0
  }

  if (command === "save") {
    const password = typeof options.password === "string" ? options.password : process.env.RCON_PASSWORD
    if (!password) throw new Error("save needs --password or RCON_PASSWORD")
    const response = await rcon({
      host: typeof options.host === "string" ? options.host : "127.0.0.1",
      port: numberOption(options, "port", 25575),
      password,
      command: typeof options.command === "string" ? options.command : "save-all flush",
    })
    console.log(response.trim() || "saved")
    return 0
  }

  if (command === "frame") {
    const snapshot = typeof options.snapshot === "string" ? resolve(options.snapshot) : null
    const world = typeof options.world === "string" ? resolve(options.world) : snapshot && join(snapshot, "world")
    if (!world) throw new Error("frame needs --snapshot or --world")
    const framesDir = resolve(typeof options.out === "string" ? options.out : "frames")
    const name =
      typeof options.name === "string"
        ? options.name.replace(/^mc-/, "")
        : snapshot
          ? basename(snapshot).replace(/^mc-/, "")
          : new Date().toISOString().slice(0, 19).replaceAll(":", "-") + "Z"
    const meta = renderFrame({
      world,
      usercache:
        typeof options.names === "string" ? resolve(options.names) : snapshot ? join(snapshot, "usercache.json") : null,
      framesDir,
      out: join(framesDir, `${name}.png`),
      name,
      width: numberOption(options, "width", 960),
      blocks: numberOption(options, "blocks", 128),
      maxBlocks: numberOption(options, "max-blocks", 4096),
      terrainLayer: options.terrain === true,
    })
    console.log(
      `frame ${name}: ${meta.players.filter((player) => player.online).length} online, ` +
        `${meta.bounds.blocks} blocks, ${meta.weather}, day ${meta.day} ${meta.clock}`,
    )
    return 0
  }

  if (command === "card") {
    if (typeof options.out !== "string") throw new Error("card needs --out")
    const out = resolve(options.out)
    renderCard({
      out,
      width: numberOption(options, "width", 960),
      eyebrow: typeof options.eyebrow === "string" ? options.eyebrow : "",
      title: typeof options.title === "string" ? options.title : "",
      body: typeof options.body === "string" ? options.body.split("\n") : [],
      footer: typeof options.footer === "string" ? options.footer : "",
    })
    console.log(`card ${out}`)
    return 0
  }

  if (command === "compose") {
    if (typeof options.out !== "string") throw new Error("compose needs --out")
    const result = composeVideo({
      out: resolve(options.out),
      framesDir: typeof options.frames === "string" ? resolve(options.frames) : undefined,
      since: typeof options.since === "string" ? options.since : undefined,
      until: typeof options.until === "string" ? options.until : undefined,
      frame: typeof options.frame === "string" ? resolve(options.frame) : undefined,
      intro: typeof options.intro === "string" ? resolve(options.intro) : undefined,
      introSeconds: numberOption(options, "intro-seconds", 3),
      outro: typeof options.outro === "string" ? resolve(options.outro) : undefined,
      outroSeconds: numberOption(options, "outro-seconds", 4),
      secondsPerFrame:
        typeof options["seconds-per-frame"] === "string" ? Number(options["seconds-per-frame"]) : undefined,
      speed: numberOption(options, "speed", 1),
      frameSeconds: numberOption(options, "frame-seconds", 2),
      width: numberOption(options, "width", 960),
      fps: numberOption(options, "fps", 30),
      tween: options["no-tween"] !== true,
      onlineOnly: options["online-only"] === true,
      transcripts: typeof options.transcripts === "string" ? resolve(options.transcripts) : undefined,
      ffmpeg: typeof options.ffmpeg === "string" ? options.ffmpeg : process.env.FFMPEG ?? "ffmpeg",
    })
    console.log(
      `video ${result.out}: ${result.frames} frames, ${result.tweened} tweened, ${result.events} events, ` +
        `${result.seconds.toFixed(1)}s @ ${result.fps}fps`,
    )
    return 0
  }

  if (command === "timeline") {
    const transcripts = resolve(typeof options.transcripts === "string" ? options.transcripts : "transcripts")
    for (const event of readTimeline(transcripts)) console.log(JSON.stringify(event))
    return 0
  }

  if (command === "video") {
    const framesDir = resolve(typeof options.frames === "string" ? options.frames : "frames")
    const result = makeVideo({
      framesDir,
      out: resolve(typeof options.out === "string" ? options.out : join(framesDir, "map.mp4")),
      secondsPerFrame: numberOption(options, "seconds-per-frame", 0.5),
      ffmpeg: typeof options.ffmpeg === "string" ? options.ffmpeg : process.env.FFMPEG ?? "ffmpeg",
      keepHours: numberOption(options, "keep-hours", 0),
    })
    console.log(`video ${result.out}: ${result.frames} frames, ${result.seconds.toFixed(1)}s`)
    return 0
  }

  usage()
  throw new Error(`unknown command "${command}"`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exit(1)
    })
}
