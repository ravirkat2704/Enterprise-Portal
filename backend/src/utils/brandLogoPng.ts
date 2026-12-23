import { deflateSync } from 'node:zlib'

let cachedLogoPng: Buffer | null = null

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

function pointInPolygon(x: number, y: number, poly: Array<[number, number]>): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!
    const [xj, yj] = poly[j]!
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function pointInRoundedRect(x: number, y: number, rx: number, ry: number, rw: number, rh: number): boolean {
  return x >= rx && x <= rx + rw && y >= ry && y <= ry + rh
}

const HEX_E_POLY: Array<[number, number]> = [
  [32, 4],
  [56, 17.8],
  [56, 26.2],
  [47, 21],
  [32, 12.5],
  [17, 21],
  [17, 31.5],
  [39, 19.2],
  [47, 23.8],
  [17, 40.5],
  [17, 43.2],
  [32, 51.8],
  [54.5, 38.8],
  [51.2, 46.8],
  [42.5, 55.2],
  [32, 60],
  [8, 46.2],
  [8, 17.8],
]

const SWOOSH_POLY: Array<[number, number]> = [
  [23, 48.5],
  [34, 48.2],
  [44.5, 43.2],
  [52.5, 33.5],
  [47.5, 44],
  [37.5, 51.2],
  [24.5, 51.5],
]

/**
 * Generates a crisp 64x64 RGBA PNG of the Enterprise hexagonal E + analytics bars logo.
 * Pure Node.js (zlib only) so it works everywhere with zero native dependencies.
 */
export function getEnterpriseLogoPng(): Buffer {
  if (cachedLogoPng) return cachedLogoPng

  const size = 64
  const stride = 1 + size * 4
  const raw = Buffer.alloc(stride * size)

  const sampleColor = (x: number, y: number): [number, number, number, number] => {
    const inHex = pointInPolygon(x, y, HEX_E_POLY)
    const inBar1 = pointInRoundedRect(x, y, 27, 38, 5, 9)
    const inBar2 = pointInRoundedRect(x, y, 35, 33, 5, 14)
    const inBar3 = pointInRoundedRect(x, y, 43, 27, 5, 19)
    const inSwoosh = pointInPolygon(x, y, SWOOSH_POLY)

    if (!inHex && !inBar1 && !inBar2 && !inBar3 && !inSwoosh) {
      return [0, 0, 0, 0]
    }

    // Smooth gradient from Sky Blue (#0ea5e9) -> Sapphire (#2563eb) -> Indigo (#4f46e5)
    const t = Math.max(0, Math.min(1, (x + y - 16) / 96))
    const r = Math.round(14 + (79 - 14) * t)
    const g = Math.round(165 + (70 - 165) * t)
    const b = Math.round(233 + (229 - 233) * t)
    return [r, g, b, 255]
  }

  for (let y = 0; y < size; y++) {
    const rowStart = y * stride
    raw[rowStart] = 0 // Filter: None
    for (let x = 0; x < size; x++) {
      // 2x2 supersampling for smooth edges
      let rSum = 0
      let gSum = 0
      let bSum = 0
      let aSum = 0
      for (const dy of [0.25, 0.75]) {
        for (const dx of [0.25, 0.75]) {
          const [sr, sg, sb, sa] = sampleColor(x + dx, y + dy)
          if (sa > 0) {
            rSum += sr
            gSum += sg
            bSum += sb
            aSum += sa
          }
        }
      }
      const px = rowStart + 1 + x * 4
      if (aSum === 0) {
        raw[px] = 0
        raw[px + 1] = 0
        raw[px + 2] = 0
        raw[px + 3] = 0
      } else {
        const count = aSum / 255
        raw[px] = Math.round(rSum / count)
        raw[px + 1] = Math.round(gSum / count)
        raw[px + 2] = Math.round(bSum / count)
        raw[px + 3] = Math.round(aSum / 4)
      }
    }
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // Bit depth
  ihdr[9] = 6 // Color type: RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const compressed = deflateSync(raw)
  cachedLogoPng = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
  return cachedLogoPng
}
