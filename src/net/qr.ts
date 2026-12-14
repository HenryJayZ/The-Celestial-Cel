/**
 * Minimal QR encoder for LAN join links.
 *
 * This is a trimmed, TypeScript port of the MIT-licensed `uqr` encoder
 * (https://github.com/unjs/uqr, itself derived from Nayuki's QR Code
 * generator). Only byte-mode, error-correction level L and SVG output are
 * kept, which is all a LAN URL needs. No network or cloud QR service required.
 *
 * License: MIT — Copyright (c) 2022 Anthony Fu and contributors.
 */

const MIN_VERSION = 1;
const MAX_VERSION = 10;
const PENALTY_N1 = 3;
const PENALTY_N2 = 3;
const PENALTY_N3 = 40;
const PENALTY_N4 = 10;

// Index 0 is padding for version 0.
const ECC_CODEWORDS_PER_BLOCK_L = [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18];
const NUM_ECC_BLOCKS_L = [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4];

type ModuleType = -1 | 0 | 1 | 2 | 3 | 4;

function getBit(x: number, i: number): boolean {
  return ((x >>> i) & 1) !== 0;
}

function appendBits(val: number, len: number, bb: number[]): void {
  if (len < 0 || len > 31 || val >>> len !== 0) throw new RangeError('Value out of range');
  for (let i = len - 1; i >= 0; i -= 1) bb.push((val >>> i) & 1);
}

function getNumRawDataModules(ver: number): number {
  let result = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const numAlign = Math.floor(ver / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (ver >= 7) result -= 36;
  }
  return result;
}

function getNumDataCodewords(ver: number): number {
  return Math.floor(getNumRawDataModules(ver) / 8) - ECC_CODEWORDS_PER_BLOCK_L[ver] * NUM_ECC_BLOCKS_L[ver];
}

function reedSolomonComputeDivisor(degree: number): number[] {
  const result: number[] = [];
  for (let i = 0; i < degree - 1; i += 1) result.push(0);
  result.push(1);
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < result.length; j += 1) {
      result[j] = reedSolomonMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = reedSolomonMultiply(root, 2);
  }
  return result;
}

function reedSolomonComputeRemainder(data: number[], divisor: number[]): number[] {
  const result = divisor.map(() => 0);
  for (const b of data) {
    const factor = b ^ (result.shift() as number);
    result.push(0);
    divisor.forEach((coef, i) => {
      result[i] ^= reedSolomonMultiply(coef, factor);
    });
  }
  return result;
}

function reedSolomonMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 285);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

class QrCode {
  readonly size: number;
  readonly modules: boolean[][];
  readonly types: ModuleType[][];
  readonly mask: number;

  constructor(version: number, dataCodewords: number[], msk: number) {
    this.size = version * 4 + 17;
    this.modules = Array.from({ length: this.size }, () => Array.from({ length: this.size }, () => false));
    this.types = Array.from({ length: this.size }, () => Array.from({ length: this.size }, () => 0 as ModuleType));
    this.drawFunctionPatterns(version);
    const allCodewords = this.addEccAndInterleave(version, dataCodewords);
    this.drawCodewords(allCodewords);
    let mask = msk;
    if (mask === -1) {
      let minPenalty = 1e9;
      for (let i = 0; i < 8; i += 1) {
        this.applyMask(i);
        this.drawFormatBits(i);
        const penalty = this.getPenaltyScore();
        if (penalty < minPenalty) {
          mask = i;
          minPenalty = penalty;
        }
        this.applyMask(i);
      }
    }
    this.mask = mask;
    this.applyMask(mask);
    this.drawFormatBits(mask);
  }

  getModule(x: number, y: number): boolean {
    return x >= 0 && x < this.size && y >= 0 && y < this.size && this.modules[y][x];
  }

  private drawFunctionPatterns(version: number): void {
    for (let i = 0; i < this.size; i += 1) {
      this.setFunctionModule(6, i, i % 2 === 0, 3);
      this.setFunctionModule(i, 6, i % 2 === 0, 3);
    }
    this.drawFinderPattern(3, 3);
    this.drawFinderPattern(this.size - 4, 3);
    this.drawFinderPattern(3, this.size - 4);
    const alignPatPos = this.getAlignmentPatternPositions(version);
    const numAlign = alignPatPos.length;
    for (let i = 0; i < numAlign; i += 1) {
      for (let j = 0; j < numAlign; j += 1) {
        if (!((i === 0 && j === 0) || (i === 0 && j === numAlign - 1) || (i === numAlign - 1 && j === 0))) {
          this.drawAlignmentPattern(alignPatPos[i], alignPatPos[j]);
        }
      }
    }
    this.drawFormatBits(0);
    this.drawVersion(version);
  }

  private drawFormatBits(mask: number): void {
    // ECC level L has format bits 01.
    const data = (1 << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 1335);
    const bits = ((data << 10) | rem) ^ 21522;
    for (let i = 0; i <= 5; i += 1) this.setFunctionModule(8, i, getBit(bits, i), 1);
    this.setFunctionModule(8, 7, getBit(bits, 6), 1);
    this.setFunctionModule(8, 8, getBit(bits, 7), 1);
    this.setFunctionModule(7, 8, getBit(bits, 8), 1);
    for (let i = 9; i < 15; i += 1) this.setFunctionModule(14 - i, 8, getBit(bits, i), 1);
    for (let i = 0; i < 8; i += 1) this.setFunctionModule(this.size - 1 - i, 8, getBit(bits, i), 1);
    for (let i = 8; i < 15; i += 1) this.setFunctionModule(8, this.size - 15 + i, getBit(bits, i), 1);
    this.setFunctionModule(8, this.size - 8, true, 1);
  }

  private drawVersion(version: number): void {
    if (version < 7) return;
    let rem = version;
    for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 7973);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const color = getBit(bits, i);
      const a = this.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      this.setFunctionModule(a, b, color, 1);
      this.setFunctionModule(b, a, color, 1);
    }
  }

  private drawFinderPattern(x: number, y: number): void {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && xx < this.size && yy >= 0 && yy < this.size) {
          this.setFunctionModule(xx, yy, dist !== 2 && dist !== 4, 2);
        }
      }
    }
  }

  private drawAlignmentPattern(x: number, y: number): void {
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        this.setFunctionModule(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1, 4);
      }
    }
  }

  private setFunctionModule(x: number, y: number, isDark: boolean, type: ModuleType): void {
    this.modules[y][x] = isDark;
    this.types[y][x] = type;
  }

  private addEccAndInterleave(version: number, data: number[]): number[] {
    const numBlocks = NUM_ECC_BLOCKS_L[version];
    const blockEccLen = ECC_CODEWORDS_PER_BLOCK_L[version];
    const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
    const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
    const shortBlockLen = Math.floor(rawCodewords / numBlocks);
    const blocks: number[][] = [];
    const rsDiv = reedSolomonComputeDivisor(blockEccLen);
    for (let i = 0, k = 0; i < numBlocks; i += 1) {
      const dat = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
      k += dat.length;
      const ecc = reedSolomonComputeRemainder(dat, rsDiv);
      if (i < numShortBlocks) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    const result: number[] = [];
    for (let i = 0; i < blocks[0].length; i += 1) {
      blocks.forEach((block, j) => {
        if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) result.push(block[i]);
      });
    }
    return result;
  }

  private drawCodewords(data: number[]): void {
    let i = 0;
    for (let right = this.size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < this.size; vert += 1) {
        for (let j = 0; j < 2; j += 1) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? this.size - 1 - vert : vert;
          if (!this.types[y][x] && i < data.length * 8) {
            this.modules[y][x] = getBit(data[i >>> 3], 7 - (i & 7));
            i += 1;
          }
        }
      }
    }
  }

  private applyMask(mask: number): void {
    for (let y = 0; y < this.size; y += 1) {
      for (let x = 0; x < this.size; x += 1) {
        let invert = false;
        switch (mask) {
          case 0: invert = (x + y) % 2 === 0; break;
          case 1: invert = y % 2 === 0; break;
          case 2: invert = x % 3 === 0; break;
          case 3: invert = (x + y) % 3 === 0; break;
          case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: invert = ((x * y) % 2) + ((x * y) % 3) === 0; break;
          case 6: invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break;
          default: invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; break;
        }
        if (!this.types[y][x] && invert) this.modules[y][x] = !this.modules[y][x];
      }
    }
  }

  private getAlignmentPatternPositions(version: number): number[] {
    if (version === 1) return [];
    const numAlign = Math.floor(version / 7) + 2;
    const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (numAlign * 2 - 2)) * 2;
    const result = [6];
    for (let pos = this.size - 7; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
    return result;
  }

  private getPenaltyScore(): number {
    let result = 0;
    for (let y = 0; y < this.size; y += 1) {
      let runColor = false;
      let runX = 0;
      const runHistory = [0, 0, 0, 0, 0, 0, 0];
      for (let x = 0; x < this.size; x += 1) {
        if (this.modules[y][x] === runColor) {
          runX += 1;
          if (runX === 5) result += PENALTY_N1;
          else if (runX > 5) result += 1;
        } else {
          this.finderPenaltyAddHistory(runX, runHistory);
          if (!runColor) result += this.finderPenaltyCountPatterns(runHistory) * PENALTY_N3;
          runColor = this.modules[y][x];
          runX = 1;
        }
      }
      result += this.finderPenaltyTerminateAndCount(runColor, runX, runHistory) * PENALTY_N3;
    }
    for (let x = 0; x < this.size; x += 1) {
      let runColor = false;
      let runY = 0;
      const runHistory = [0, 0, 0, 0, 0, 0, 0];
      for (let y = 0; y < this.size; y += 1) {
        if (this.modules[y][x] === runColor) {
          runY += 1;
          if (runY === 5) result += PENALTY_N1;
          else if (runY > 5) result += 1;
        } else {
          this.finderPenaltyAddHistory(runY, runHistory);
          if (!runColor) result += this.finderPenaltyCountPatterns(runHistory) * PENALTY_N3;
          runColor = this.modules[y][x];
          runY = 1;
        }
      }
      result += this.finderPenaltyTerminateAndCount(runColor, runY, runHistory) * PENALTY_N3;
    }
    for (let y = 0; y < this.size - 1; y += 1) {
      for (let x = 0; x < this.size - 1; x += 1) {
        const color = this.modules[y][x];
        if (color === this.modules[y][x + 1] && color === this.modules[y + 1][x] && color === this.modules[y + 1][x + 1]) {
          result += PENALTY_N2;
        }
      }
    }
    let dark = 0;
    for (const row of this.modules) dark += row.reduce((sum, color) => sum + (color ? 1 : 0), 0);
    const total = this.size * this.size;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    return result + k * PENALTY_N4;
  }

  private finderPenaltyCountPatterns(runHistory: number[]): number {
    const n = runHistory[1];
    const core = n > 0 && runHistory[2] === n && runHistory[3] === n * 3 && runHistory[4] === n && runHistory[5] === n;
    return (
      (core && runHistory[0] >= n * 4 && runHistory[6] >= n ? 1 : 0) +
      (core && runHistory[6] >= n * 4 && runHistory[0] >= n ? 1 : 0)
    );
  }

  private finderPenaltyTerminateAndCount(currentRunColor: boolean, currentRunLength: number, runHistory: number[]): number {
    let length = currentRunLength;
    if (currentRunColor) {
      this.finderPenaltyAddHistory(length, runHistory);
      length = 0;
    }
    length += this.size;
    this.finderPenaltyAddHistory(length, runHistory);
    return this.finderPenaltyCountPatterns(runHistory);
  }

  private finderPenaltyAddHistory(currentRunLength: number, runHistory: number[]): void {
    let length = currentRunLength;
    if (runHistory[0] === 0) length += this.size;
    runHistory.pop();
    runHistory.unshift(length);
  }
}

function toUtf8Bytes(text: string): number[] {
  const encoded = new TextEncoder().encode(text);
  return Array.from(encoded);
}

function numCharCountBits(version: number): number {
  return version <= 9 ? 8 : 16;
}

function encodeText(text: string, mask = -1): QrCode {
  const bytes = toUtf8Bytes(text);
  let version = MIN_VERSION;
  let capacityBits = 0;
  for (; version <= MAX_VERSION; version += 1) {
    capacityBits = getNumDataCodewords(version) * 8;
    const needed = 4 + numCharCountBits(version) + bytes.length * 8;
    if (needed <= capacityBits) break;
  }
  if (version > MAX_VERSION) throw new RangeError('QR payload too long');
  const bb: number[] = [];
  appendBits(4, 4, bb); // byte mode
  appendBits(bytes.length, numCharCountBits(version), bb);
  for (const b of bytes) appendBits(b, 8, bb);
  appendBits(0, Math.min(4, capacityBits - bb.length), bb);
  appendBits(0, (8 - (bb.length % 8)) % 8, bb);
  for (let padByte = 236; bb.length < capacityBits; padByte ^= 236 ^ 17) appendBits(padByte, 8, bb);
  const dataCodewords = Array.from({ length: Math.ceil(bb.length / 8) }, () => 0);
  bb.forEach((b, i) => {
    dataCodewords[i >>> 3] |= b << (7 - (i & 7));
  });
  return new QrCode(version, dataCodewords, mask);
}

export interface QrMatrix {
  size: number;
  /** modules[y][x], with a quiet-zone border included. */
  modules: boolean[][];
}

export function qrMatrix(text: string, border = 4): QrMatrix {
  const qr = encodeText(text);
  const size = qr.size + border * 2;
  const modules = Array.from({ length: size }, (_, y) =>
    Array.from({ length: size }, (_, x) => {
      const qx = x - border;
      const qy = y - border;
      return qx >= 0 && qx < qr.size && qy >= 0 && qy < qr.size ? qr.getModule(qx, qy) : false;
    }),
  );
  return { size, modules };
}

export function qrSvg(text: string, options: { size?: number; dark?: string; light?: string; border?: number } = {}): string {
  const matrix = qrMatrix(text, options.border ?? 4);
  const pixelSize = Math.max(1, Math.round((options.size ?? 240) / matrix.size));
  const width = matrix.size * pixelSize;
  const paths: string[] = [];
  for (let y = 0; y < matrix.size; y += 1) {
    for (let x = 0; x < matrix.size; x += 1) {
      if (matrix.modules[y][x]) paths.push(`M${x * pixelSize},${y * pixelSize}h${pixelSize}v${pixelSize}h-${pixelSize}z`);
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width}" viewBox="0 0 ${width} ${width}" role="img" aria-label="LAN join QR code">` +
    `<rect width="${width}" height="${width}" fill="${options.light ?? '#f6f2ff'}"/>` +
    `<path fill="${options.dark ?? '#120b1e'}" d="${paths.join('')}"/></svg>`
  );
}

export function qrDataUrl(text: string, options: { size?: number; dark?: string; light?: string } = {}): string {
  const svg = qrSvg(text, options);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
