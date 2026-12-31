/*
 * A typed port of the byte-mode QR matrix encoder of npm qrcode-generator@2.0.4 (dist/qrcode.mjs), which upstream
 * 412f7c72 vendors as js/jellyseerr/moreinfo/more-info-qr.js for the TV layout's phone links. This tree's client is
 * TypeScript, so the same functions are written out with types: other input modes, character converters and output
 * helpers are left out, as upstream left them out. tests/frontend/pages/pages-tv-qr-encoder.test.mjs checks this
 * module against matrices recorded from upstream's vendored file (tests/frontend/fixtures/qr-upstream-matrices.json),
 * module for module, for short and long URLs at every error correction level.
 * Only pass validated printable ASCII URLs. Canvas rendering and the four-module border belong to the dialog.
 *
 * qrcode-generator 2.0.4 — MIT License
 * Copyright (c) 2009 Kazuhiko Arase
 * https://github.com/kazuhikoarase/qrcode-generator
 * QR Code is a registered trademark of DENSO WAVE INCORPORATED.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

/** The four error correction levels and their format-information codes. */
export type QrErrorCorrectionLevel = 'L' | 'M' | 'Q' | 'H';
const LEVEL_BITS: Readonly<Record<QrErrorCorrectionLevel, number>> = { L: 1, M: 0, Q: 3, H: 2 };

/** A QR code being built: add the data, make it, then read the matrix. */
export interface QrCode {
    addData(data: string, mode?: string): void;
    make(): void;
    getModuleCount(): number;
    isDark(row: number, col: number): boolean;
}

const MODE_8BIT_BYTE = 1 << 2;
const PAD0 = 0xEC;
const PAD1 = 0x11;

interface RsBlock { totalCount: number; dataCount: number }

/** One byte per character code (the caller passes printable ASCII only). */
function stringToBytes(s: string): number[] {
    const bytes: number[] = [];
    for (let i = 0; i < s.length; i += 1) bytes.push(s.charCodeAt(i) & 0xff);
    return bytes;
}

// ---- Galois field GF(256) ----

const EXP_TABLE: number[] = new Array<number>(256).fill(0);
const LOG_TABLE: number[] = new Array<number>(256).fill(0);
for (let i = 0; i < 8; i += 1) EXP_TABLE[i] = 1 << i;
for (let i = 8; i < 256; i += 1) EXP_TABLE[i] = (EXP_TABLE[i - 4] ?? 0) ^ (EXP_TABLE[i - 5] ?? 0) ^ (EXP_TABLE[i - 6] ?? 0) ^ (EXP_TABLE[i - 8] ?? 0);
for (let i = 0; i < 255; i += 1) LOG_TABLE[EXP_TABLE[i] ?? 0] = i;

function glog(n: number): number {
    if (n < 1) throw new Error(`glog(${n})`);
    return LOG_TABLE[n] ?? 0;
}

function gexp(n: number): number {
    while (n < 0) n += 255;
    while (n >= 256) n -= 255;
    return EXP_TABLE[n] ?? 0;
}

/** A polynomial over GF(256), leading zero coefficients dropped, `shift` zero coefficients appended. */
class Polynomial {
    private readonly num: number[];

    constructor(num: readonly number[], shift: number) {
        let offset = 0;
        while (offset < num.length && num[offset] === 0) offset += 1;
        this.num = new Array<number>(num.length - offset + shift).fill(0);
        for (let i = 0; i < num.length - offset; i += 1) this.num[i] = num[i + offset] ?? 0;
    }

    getAt(index: number): number { return this.num[index] ?? 0; }

    getLength(): number { return this.num.length; }

    multiply(e: Polynomial): Polynomial {
        const num = new Array<number>(this.getLength() + e.getLength() - 1).fill(0);
        for (let i = 0; i < this.getLength(); i += 1) {
            for (let j = 0; j < e.getLength(); j += 1) {
                num[i + j] = (num[i + j] ?? 0) ^ gexp(glog(this.getAt(i)) + glog(e.getAt(j)));
            }
        }
        return new Polynomial(num, 0);
    }

    mod(e: Polynomial): Polynomial {
        let current: Polynomial = this;
        while (current.getLength() - e.getLength() >= 0) {
            const ratio = glog(current.getAt(0)) - glog(e.getAt(0));
            const num = current.num.slice();
            for (let i = 0; i < e.getLength(); i += 1) num[i] = (num[i] ?? 0) ^ gexp(glog(e.getAt(i)) + ratio);
            current = new Polynomial(num, 0);
        }
        return current;
    }
}

// ---- Bit buffer ----

class BitBuffer {
    readonly buffer: number[] = [];
    private length = 0;

    put(num: number, length: number): void {
        for (let i = 0; i < length; i += 1) this.putBit(((num >>> (length - i - 1)) & 1) === 1);
    }

    getLengthInBits(): number { return this.length; }

    putBit(bit: boolean): void {
        const index = Math.floor(this.length / 8);
        if (this.buffer.length <= index) this.buffer.push(0);
        if (bit) this.buffer[index] = (this.buffer[index] ?? 0) | (0x80 >>> (this.length % 8));
        this.length += 1;
    }
}

// ---- Format and version information, masks, lengths, penalty ----

const G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | (1 << 0);
const G18 = (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | (1 << 0);
const G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);

function bchDigit(data: number): number {
    let digit = 0;
    while (data !== 0) {
        digit += 1;
        data >>>= 1;
    }
    return digit;
}

function bchTypeInfo(data: number): number {
    let d = data << 10;
    while (bchDigit(d) - bchDigit(G15) >= 0) d ^= (G15 << (bchDigit(d) - bchDigit(G15)));
    return ((data << 10) | d) ^ G15_MASK;
}

function bchTypeNumber(data: number): number {
    let d = data << 12;
    while (bchDigit(d) - bchDigit(G18) >= 0) d ^= (G18 << (bchDigit(d) - bchDigit(G18)));
    return (data << 12) | d;
}

function maskFunction(maskPattern: number): (i: number, j: number) => boolean {
    switch (maskPattern) {
        case 0: return (i, j) => (i + j) % 2 === 0;
        case 1: return (i) => i % 2 === 0;
        case 2: return (_i, j) => j % 3 === 0;
        case 3: return (i, j) => (i + j) % 3 === 0;
        case 4: return (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
        case 5: return (i, j) => (i * j) % 2 + (i * j) % 3 === 0;
        case 6: return (i, j) => ((i * j) % 2 + (i * j) % 3) % 2 === 0;
        case 7: return (i, j) => ((i * j) % 3 + (i + j) % 2) % 2 === 0;
        default: throw new Error(`bad maskPattern:${maskPattern}`);
    }
}

function errorCorrectPolynomial(errorCorrectLength: number): Polynomial {
    let a = new Polynomial([1], 0);
    for (let i = 0; i < errorCorrectLength; i += 1) a = a.multiply(new Polynomial([1, gexp(i)], 0));
    return a;
}

/** Bits of the character count in byte mode: 8 up to version 9, then 16. */
function lengthInBits(type: number): number {
    if (1 <= type && type < 10) return 8;
    if (type < 41) return 16;
    throw new Error(`type:${type}`);
}

function rsBlocks(typeNumber: number, level: number): RsBlock[] {
    const column = [1, 0, 3, 2].indexOf(level);
    const rsBlock = column < 0 ? undefined : RS_BLOCK_TABLE[(typeNumber - 1) * 4 + column];
    if (!rsBlock) throw new Error(`bad rs block @ typeNumber:${typeNumber}/errorCorrectionLevel:${level}`);
    const list: RsBlock[] = [];
    for (let i = 0; i < rsBlock.length / 3; i += 1) {
        const count = rsBlock[i * 3] ?? 0;
        const totalCount = rsBlock[i * 3 + 1] ?? 0;
        const dataCount = rsBlock[i * 3 + 2] ?? 0;
        for (let j = 0; j < count; j += 1) list.push({ totalCount, dataCount });
    }
    return list;
}

/** The penalty score of a matrix (lower is better), used to choose the mask. */
function lostPoint(code: QrCode): number {
    const moduleCount = code.getModuleCount();
    let points = 0;
    for (let row = 0; row < moduleCount; row += 1) {
        for (let col = 0; col < moduleCount; col += 1) {
            let sameCount = 0;
            const dark = code.isDark(row, col);
            for (let r = -1; r <= 1; r += 1) {
                if (row + r < 0 || moduleCount <= row + r) continue;
                for (let c = -1; c <= 1; c += 1) {
                    if (col + c < 0 || moduleCount <= col + c) continue;
                    if (r === 0 && c === 0) continue;
                    if (dark === code.isDark(row + r, col + c)) sameCount += 1;
                }
            }
            if (sameCount > 5) points += (3 + sameCount - 5);
        }
    }
    for (let row = 0; row < moduleCount - 1; row += 1) {
        for (let col = 0; col < moduleCount - 1; col += 1) {
            let count = 0;
            if (code.isDark(row, col)) count += 1;
            if (code.isDark(row + 1, col)) count += 1;
            if (code.isDark(row, col + 1)) count += 1;
            if (code.isDark(row + 1, col + 1)) count += 1;
            if (count === 0 || count === 4) points += 3;
        }
    }
    const finderLike = (at: (k: number) => boolean): boolean => at(0) && !at(1) && at(2) && at(3) && at(4) && !at(5) && at(6);
    for (let row = 0; row < moduleCount; row += 1) {
        for (let col = 0; col < moduleCount - 6; col += 1) {
            if (finderLike((k) => code.isDark(row, col + k))) points += 40;
        }
    }
    for (let col = 0; col < moduleCount; col += 1) {
        for (let row = 0; row < moduleCount - 6; row += 1) {
            if (finderLike((k) => code.isDark(row + k, col))) points += 40;
        }
    }
    let darkCount = 0;
    for (let col = 0; col < moduleCount; col += 1) {
        for (let row = 0; row < moduleCount; row += 1) {
            if (code.isDark(row, col)) darkCount += 1;
        }
    }
    return points + Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5 * 10;
}

// ---- Codewords ----

function createBytes(buffer: BitBuffer, blocks: readonly RsBlock[]): number[] {
    let offset = 0;
    let maxDcCount = 0;
    let maxEcCount = 0;
    const dcdata: number[][] = [];
    const ecdata: number[][] = [];
    for (const block of blocks) {
        const dcCount = block.dataCount;
        const ecCount = block.totalCount - dcCount;
        maxDcCount = Math.max(maxDcCount, dcCount);
        maxEcCount = Math.max(maxEcCount, ecCount);
        const dc = new Array<number>(dcCount).fill(0);
        for (let i = 0; i < dc.length; i += 1) dc[i] = 0xff & (buffer.buffer[i + offset] ?? 0);
        offset += dcCount;
        const rsPoly = errorCorrectPolynomial(ecCount);
        const modPoly = new Polynomial(dc, rsPoly.getLength() - 1).mod(rsPoly);
        const ec = new Array<number>(rsPoly.getLength() - 1).fill(0);
        for (let i = 0; i < ec.length; i += 1) {
            const modIndex = i + modPoly.getLength() - ec.length;
            ec[i] = modIndex >= 0 ? modPoly.getAt(modIndex) : 0;
        }
        dcdata.push(dc);
        ecdata.push(ec);
    }
    const data: number[] = [];
    for (let i = 0; i < maxDcCount; i += 1) {
        for (const dc of dcdata) if (i < dc.length) data.push(dc[i] ?? 0);
    }
    for (let i = 0; i < maxEcCount; i += 1) {
        for (const ec of ecdata) if (i < ec.length) data.push(ec[i] ?? 0);
    }
    return data;
}

function createData(typeNumber: number, level: number, dataList: readonly (readonly number[])[]): number[] {
    const blocks = rsBlocks(typeNumber, level);
    const buffer = new BitBuffer();
    for (const bytes of dataList) {
        buffer.put(MODE_8BIT_BYTE, 4);
        buffer.put(bytes.length, lengthInBits(typeNumber));
        for (const byte of bytes) buffer.put(byte, 8);
    }
    const totalDataCount = blocks.reduce((sum, block) => sum + block.dataCount, 0);
    if (buffer.getLengthInBits() > totalDataCount * 8) {
        throw new Error(`code length overflow. (${buffer.getLengthInBits()}>${totalDataCount * 8})`);
    }
    if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) buffer.put(0, 4);
    while (buffer.getLengthInBits() % 8 !== 0) buffer.putBit(false);
    for (;;) {
        if (buffer.getLengthInBits() >= totalDataCount * 8) break;
        buffer.put(PAD0, 8);
        if (buffer.getLengthInBits() >= totalDataCount * 8) break;
        buffer.put(PAD1, 8);
    }
    return createBytes(buffer, blocks);
}

// ---- The matrix ----

/**
 * A QR code of `typeNumber` (1-40; below 1 picks the smallest that fits) at `errorCorrectionLevel`, byte mode only:
 * addData(text) then make(), then read getModuleCount() and isDark(row, col).
 */
export function qrcode(typeNumber: number, errorCorrectionLevel: QrErrorCorrectionLevel): QrCode {
    let type = typeNumber;
    const level = LEVEL_BITS[errorCorrectionLevel];
    let modules: (boolean | null)[][] = [];
    let moduleCount = 0;
    let dataCache: number[] | null = null;
    const dataList: number[][] = [];

    const set = (row: number, col: number, value: boolean): void => { const line = modules[row]; if (line) line[col] = value; };
    const get = (row: number, col: number): boolean | null => modules[row]?.[col] ?? null;

    function setupPositionProbePattern(row: number, col: number): void {
        for (let r = -1; r <= 7; r += 1) {
            if (row + r <= -1 || moduleCount <= row + r) continue;
            for (let c = -1; c <= 7; c += 1) {
                if (col + c <= -1 || moduleCount <= col + c) continue;
                set(row + r, col + c, (0 <= r && r <= 6 && (c === 0 || c === 6))
                    || (0 <= c && c <= 6 && (r === 0 || r === 6))
                    || (2 <= r && r <= 4 && 2 <= c && c <= 4));
            }
        }
    }

    function setupTimingPattern(): void {
        for (let r = 8; r < moduleCount - 8; r += 1) if (get(r, 6) === null) set(r, 6, r % 2 === 0);
        for (let c = 8; c < moduleCount - 8; c += 1) if (get(6, c) === null) set(6, c, c % 2 === 0);
    }

    function setupPositionAdjustPattern(): void {
        const pos = PATTERN_POSITION_TABLE[type - 1] ?? [];
        for (const row of pos) {
            for (const col of pos) {
                if (get(row, col) !== null) continue;
                for (let r = -2; r <= 2; r += 1) {
                    for (let c = -2; c <= 2; c += 1) set(row + r, col + c, r === -2 || r === 2 || c === -2 || c === 2 || (r === 0 && c === 0));
                }
            }
        }
    }

    function setupTypeNumber(test: boolean): void {
        const bits = bchTypeNumber(type);
        for (let i = 0; i < 18; i += 1) set(Math.floor(i / 3), i % 3 + moduleCount - 8 - 3, !test && ((bits >> i) & 1) === 1);
        for (let i = 0; i < 18; i += 1) set(i % 3 + moduleCount - 8 - 3, Math.floor(i / 3), !test && ((bits >> i) & 1) === 1);
    }

    function setupTypeInfo(test: boolean, maskPattern: number): void {
        const bits = bchTypeInfo((level << 3) | maskPattern);
        for (let i = 0; i < 15; i += 1) {
            const mod = !test && ((bits >> i) & 1) === 1;
            if (i < 6) set(i, 8, mod);
            else if (i < 8) set(i + 1, 8, mod);
            else set(moduleCount - 15 + i, 8, mod);
        }
        for (let i = 0; i < 15; i += 1) {
            const mod = !test && ((bits >> i) & 1) === 1;
            if (i < 8) set(8, moduleCount - i - 1, mod);
            else if (i < 9) set(8, 15 - i - 1 + 1, mod);
            else set(8, 15 - i - 1, mod);
        }
        set(moduleCount - 8, 8, !test);
    }

    function mapData(data: readonly number[], maskPattern: number): void {
        let inc = -1;
        let row = moduleCount - 1;
        let bitIndex = 7;
        let byteIndex = 0;
        const mask = maskFunction(maskPattern);
        for (let col = moduleCount - 1; col > 0; col -= 2) {
            if (col === 6) col -= 1;
            for (;;) {
                for (let c = 0; c < 2; c += 1) {
                    if (get(row, col - c) !== null) continue;
                    let dark = byteIndex < data.length ? (((data[byteIndex] ?? 0) >>> bitIndex) & 1) === 1 : false;
                    if (mask(row, col - c)) dark = !dark;
                    set(row, col - c, dark);
                    bitIndex -= 1;
                    if (bitIndex === -1) {
                        byteIndex += 1;
                        bitIndex = 7;
                    }
                }
                row += inc;
                if (row < 0 || moduleCount <= row) {
                    row -= inc;
                    inc = -inc;
                    break;
                }
            }
        }
    }

    function makeImpl(test: boolean, maskPattern: number): void {
        moduleCount = type * 4 + 17;
        modules = Array.from({ length: moduleCount }, () => new Array<boolean | null>(moduleCount).fill(null));
        setupPositionProbePattern(0, 0);
        setupPositionProbePattern(moduleCount - 7, 0);
        setupPositionProbePattern(0, moduleCount - 7);
        setupPositionAdjustPattern();
        setupTimingPattern();
        setupTypeInfo(test, maskPattern);
        if (type >= 7) setupTypeNumber(test);
        dataCache ??= createData(type, level, dataList);
        mapData(dataCache, maskPattern);
    }

    const code: QrCode = {
        addData(data: string, mode?: string): void {
            if (mode && mode !== 'Byte') throw new Error('Expected byte mode');
            dataList.push(stringToBytes(data));
            dataCache = null;
        },
        isDark(row: number, col: number): boolean {
            if (row < 0 || moduleCount <= row || col < 0 || moduleCount <= col) throw new Error(`${row},${col}`);
            return get(row, col) === true;
        },
        getModuleCount(): number {
            return moduleCount;
        },
        make(): void {
            if (type < 1) {
                let candidate = 1;
                for (; candidate < 40; candidate++) {
                    const blocks = rsBlocks(candidate, level);
                    const bits = dataList.reduce((sum, bytes) => sum + 4 + lengthInBits(candidate) + bytes.length * 8, 0);
                    if (bits <= blocks.reduce((sum, block) => sum + block.dataCount, 0) * 8) break;
                }
                type = candidate;
            }
            let minLostPoint = 0;
            let pattern = 0;
            for (let i = 0; i < 8; i += 1) {
                makeImpl(true, i);
                const points = lostPoint(code);
                if (i === 0 || minLostPoint > points) {
                    minLostPoint = points;
                    pattern = i;
                }
            }
            makeImpl(false, pattern);
        },
    };
    return code;
}

// ---- Tables (qrcode-generator's, one version per line) ----

/** Alignment pattern centres per version (1-40). */
const PATTERN_POSITION_TABLE: readonly (readonly number[])[] = [
    [], [6, 18], [6, 22], [6, 26],
    [6, 30], [6, 34], [6, 22, 38], [6, 24, 42],
    [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58],
    [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74],
    [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90],
    [6, 28, 50, 72, 94], [6, 26, 50, 74, 98], [6, 30, 54, 78, 102], [6, 28, 54, 80, 106],
    [6, 32, 58, 84, 110], [6, 30, 58, 86, 114], [6, 34, 62, 90, 118], [6, 26, 50, 74, 98, 122],
    [6, 30, 54, 78, 102, 126], [6, 26, 52, 78, 104, 130], [6, 30, 56, 82, 108, 134], [6, 34, 60, 86, 112, 138],
    [6, 30, 58, 86, 114, 142], [6, 34, 62, 90, 118, 146], [6, 30, 54, 78, 102, 126, 150], [6, 24, 50, 76, 102, 128, 154],
    [6, 28, 54, 80, 106, 132, 158], [6, 32, 58, 84, 110, 136, 162], [6, 26, 54, 82, 110, 138, 166], [6, 30, 58, 86, 114, 142, 170],
];

/** Per version (1-40), for levels L, M, Q, H: (block count, total codewords, data codewords) triples. */
const RS_BLOCK_TABLE: readonly (readonly number[])[] = [
    /*  1 */ [1, 26, 19], [1, 26, 16], [1, 26, 13], [1, 26, 9],
    /*  2 */ [1, 44, 34], [1, 44, 28], [1, 44, 22], [1, 44, 16],
    /*  3 */ [1, 70, 55], [1, 70, 44], [2, 35, 17], [2, 35, 13],
    /*  4 */ [1, 100, 80], [2, 50, 32], [2, 50, 24], [4, 25, 9],
    /*  5 */ [1, 134, 108], [2, 67, 43], [2, 33, 15, 2, 34, 16], [2, 33, 11, 2, 34, 12],
    /*  6 */ [2, 86, 68], [4, 43, 27], [4, 43, 19], [4, 43, 15],
    /*  7 */ [2, 98, 78], [4, 49, 31], [2, 32, 14, 4, 33, 15], [4, 39, 13, 1, 40, 14],
    /*  8 */ [2, 121, 97], [2, 60, 38, 2, 61, 39], [4, 40, 18, 2, 41, 19], [4, 40, 14, 2, 41, 15],
    /*  9 */ [2, 146, 116], [3, 58, 36, 2, 59, 37], [4, 36, 16, 4, 37, 17], [4, 36, 12, 4, 37, 13],
    /* 10 */ [2, 86, 68, 2, 87, 69], [4, 69, 43, 1, 70, 44], [6, 43, 19, 2, 44, 20], [6, 43, 15, 2, 44, 16],
    /* 11 */ [4, 101, 81], [1, 80, 50, 4, 81, 51], [4, 50, 22, 4, 51, 23], [3, 36, 12, 8, 37, 13],
    /* 12 */ [2, 116, 92, 2, 117, 93], [6, 58, 36, 2, 59, 37], [4, 46, 20, 6, 47, 21], [7, 42, 14, 4, 43, 15],
    /* 13 */ [4, 133, 107], [8, 59, 37, 1, 60, 38], [8, 44, 20, 4, 45, 21], [12, 33, 11, 4, 34, 12],
    /* 14 */ [3, 145, 115, 1, 146, 116], [4, 64, 40, 5, 65, 41], [11, 36, 16, 5, 37, 17], [11, 36, 12, 5, 37, 13],
    /* 15 */ [5, 109, 87, 1, 110, 88], [5, 65, 41, 5, 66, 42], [5, 54, 24, 7, 55, 25], [11, 36, 12, 7, 37, 13],
    /* 16 */ [5, 122, 98, 1, 123, 99], [7, 73, 45, 3, 74, 46], [15, 43, 19, 2, 44, 20], [3, 45, 15, 13, 46, 16],
    /* 17 */ [1, 135, 107, 5, 136, 108], [10, 74, 46, 1, 75, 47], [1, 50, 22, 15, 51, 23], [2, 42, 14, 17, 43, 15],
    /* 18 */ [5, 150, 120, 1, 151, 121], [9, 69, 43, 4, 70, 44], [17, 50, 22, 1, 51, 23], [2, 42, 14, 19, 43, 15],
    /* 19 */ [3, 141, 113, 4, 142, 114], [3, 70, 44, 11, 71, 45], [17, 47, 21, 4, 48, 22], [9, 39, 13, 16, 40, 14],
    /* 20 */ [3, 135, 107, 5, 136, 108], [3, 67, 41, 13, 68, 42], [15, 54, 24, 5, 55, 25], [15, 43, 15, 10, 44, 16],
    /* 21 */ [4, 144, 116, 4, 145, 117], [17, 68, 42], [17, 50, 22, 6, 51, 23], [19, 46, 16, 6, 47, 17],
    /* 22 */ [2, 139, 111, 7, 140, 112], [17, 74, 46], [7, 54, 24, 16, 55, 25], [34, 37, 13],
    /* 23 */ [4, 151, 121, 5, 152, 122], [4, 75, 47, 14, 76, 48], [11, 54, 24, 14, 55, 25], [16, 45, 15, 14, 46, 16],
    /* 24 */ [6, 147, 117, 4, 148, 118], [6, 73, 45, 14, 74, 46], [11, 54, 24, 16, 55, 25], [30, 46, 16, 2, 47, 17],
    /* 25 */ [8, 132, 106, 4, 133, 107], [8, 75, 47, 13, 76, 48], [7, 54, 24, 22, 55, 25], [22, 45, 15, 13, 46, 16],
    /* 26 */ [10, 142, 114, 2, 143, 115], [19, 74, 46, 4, 75, 47], [28, 50, 22, 6, 51, 23], [33, 46, 16, 4, 47, 17],
    /* 27 */ [8, 152, 122, 4, 153, 123], [22, 73, 45, 3, 74, 46], [8, 53, 23, 26, 54, 24], [12, 45, 15, 28, 46, 16],
    /* 28 */ [3, 147, 117, 10, 148, 118], [3, 73, 45, 23, 74, 46], [4, 54, 24, 31, 55, 25], [11, 45, 15, 31, 46, 16],
    /* 29 */ [7, 146, 116, 7, 147, 117], [21, 73, 45, 7, 74, 46], [1, 53, 23, 37, 54, 24], [19, 45, 15, 26, 46, 16],
    /* 30 */ [5, 145, 115, 10, 146, 116], [19, 75, 47, 10, 76, 48], [15, 54, 24, 25, 55, 25], [23, 45, 15, 25, 46, 16],
    /* 31 */ [13, 145, 115, 3, 146, 116], [2, 74, 46, 29, 75, 47], [42, 54, 24, 1, 55, 25], [23, 45, 15, 28, 46, 16],
    /* 32 */ [17, 145, 115], [10, 74, 46, 23, 75, 47], [10, 54, 24, 35, 55, 25], [19, 45, 15, 35, 46, 16],
    /* 33 */ [17, 145, 115, 1, 146, 116], [14, 74, 46, 21, 75, 47], [29, 54, 24, 19, 55, 25], [11, 45, 15, 46, 46, 16],
    /* 34 */ [13, 145, 115, 6, 146, 116], [14, 74, 46, 23, 75, 47], [44, 54, 24, 7, 55, 25], [59, 46, 16, 1, 47, 17],
    /* 35 */ [12, 151, 121, 7, 152, 122], [12, 75, 47, 26, 76, 48], [39, 54, 24, 14, 55, 25], [22, 45, 15, 41, 46, 16],
    /* 36 */ [6, 151, 121, 14, 152, 122], [6, 75, 47, 34, 76, 48], [46, 54, 24, 10, 55, 25], [2, 45, 15, 64, 46, 16],
    /* 37 */ [17, 152, 122, 4, 153, 123], [29, 74, 46, 14, 75, 47], [49, 54, 24, 10, 55, 25], [24, 45, 15, 46, 46, 16],
    /* 38 */ [4, 152, 122, 18, 153, 123], [13, 74, 46, 32, 75, 47], [48, 54, 24, 14, 55, 25], [42, 45, 15, 32, 46, 16],
    /* 39 */ [20, 147, 117, 4, 148, 118], [40, 75, 47, 7, 76, 48], [43, 54, 24, 22, 55, 25], [10, 45, 15, 67, 46, 16],
    /* 40 */ [19, 148, 118, 6, 149, 119], [18, 75, 47, 31, 76, 48], [34, 54, 24, 34, 55, 25], [20, 45, 15, 61, 46, 16],
];
