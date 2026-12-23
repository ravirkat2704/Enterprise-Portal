import { deflateSync } from 'node:zlib'

let cachedLogoPng: Buffer | undefined

const SHELL: Array<[number, number]> = [
  [32, 4], [56, 17.8], [56, 26.2], [47, 21], [32, 12.5], [17, 21], [17, 31.5],
  [39, 19.2], [47, 23.8], [17, 40.5], [17, 43.2], [32, 51.8], [54.5, 38.8],
  [51.2, 46.8], [42.5, 55.2], [32, 60], [8, 46.2], [8, 17.8],
]

const SWOOSH: Array<[number, number]> = [
  [23, 48.5], [34, 48.2], [44.5, 43.2], [52.5, 33.5], [47.5, 44], [37.5, 51.2], [24.5, 51.5],
]

function crc32(input: Buffer): number {
  let value = 0xffffffff
  for (const byte of input) {
    value ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
  }
  return (value ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const typeBytes = Buffer.from(type, 'ascii')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])))
  return Buffer.concat([length, typeBytes, data, checksum])
}

function insidePolygon(x: number, y: number, polygon: Array<[number, number]>): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]!
    const [xj, yj] = polygon[j]!
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function insideRoundedRect(x: number, y: number, left: number, top: number, width: number, height: number, radius: number): boolean {
  if (x < left || x > left + width || y < top || y > top + height) return false
  const centerX = Math.max(left + radius, Math.min(left + width - radius, x))
  const centerY = Math.max(top + radius, Math.min(top + height - radius, y))
  return (x - centerX) ** 2 + (y - centerY) ** 2 <= radius ** 2
}

/** Creates the same blue/cyan Enterprise E mark as a compact inline-email PNG. */
export function getEnterpriseLogoPng(): Buffer {
  if (cachedLogoPng) return cachedLogoPng

  const size = 64
  const stride = 1 + size * 4
  const pixels = Buffer.alloc(stride * size)
  const shapes = (x: number, y: number) =>
    insidePolygon(x, y, SHELL) ||
    insideRoundedRect(x, y, 27, 38, 5, 9, 1.5) ||
    insideRoundedRect(x, y, 35, 33, 5, 14, 1.5) ||
    insideRoundedRect(x, y, 43, 27, 5, 19, 1.5) ||
    insidePolygon(x, y, SWOOSH)

  for (let y = 0; y < size; y += 1) {
    const row = y * stride
    pixels[row] = 0
    for (let x = 0; x < size; x += 1) {
      let coverage = 0
      for (const dy of [0.25, 0.75]) {
        for (const dx of [0.25, 0.75]) {
          if (shapes(x + dx, y + dy)) coverage += 1
        }
      }
      const offset = row + 1 + x * 4
      if (coverage === 0) continue
      const blend = Math.max(0, Math.min(1, (x + y - 16) / 96))
      pixels[offset] = Math.round(14 + (79 - 14) * blend)
      pixels[offset + 1] = Math.round(165 + (70 - 165) * blend)
      pixels[offset + 2] = Math.round(233 + (229 - 233) * blend)
      pixels[offset + 3] = Math.round(coverage * 255 / 4)
    }
  }

  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 6
  cachedLogoPng = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ])
  return cachedLogoPng
}
