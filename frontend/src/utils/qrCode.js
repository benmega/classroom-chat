// QR code generator (byte mode, error correction level M, versions 1-15), after Project Nayuki's
// QR Code generator library (MIT). Codes are drawn in the browser so a connection code never
// reaches a third-party QR service.

const ECC_CODEWORDS_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24];
const ERROR_CORRECTION_BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10];
const MAX_VERSION = ECC_CODEWORDS_PER_BLOCK.length - 1;
const FORMAT_BITS_M = 0;

const bit = (value, index) => ((value >>> index) & 1) !== 0;

const alignmentPositions = (version) => {
    if (version === 1) return [];
    const count = Math.floor(version / 7) + 2;
    const size = version * 4 + 17;
    const step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
    const positions = [6];
    for (let pos = size - 7; positions.length < count; pos -= step) positions.splice(1, 0, pos);
    return positions;
};

const rawDataModules = (version) => {
    let result = (16 * version + 128) * version + 64;
    if (version >= 2) {
        const count = Math.floor(version / 7) + 2;
        result -= (25 * count - 10) * count - 55;
        if (version >= 7) result -= 36;
    }
    return result;
};

const dataCodewords = (version) => (
    Math.floor(rawDataModules(version) / 8) - ECC_CODEWORDS_PER_BLOCK[version] * ERROR_CORRECTION_BLOCKS[version]
);

const gfMultiply = (x, y) => {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
        z = (z << 1) ^ ((z >>> 7) * 0x11D);
        z ^= ((y >>> i) & 1) * x;
    }
    return z;
};

const reedSolomonDivisor = (degree) => {
    const result = new Array(degree).fill(0);
    result[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
        for (let j = 0; j < result.length; j++) {
            result[j] = gfMultiply(result[j], root);
            if (j + 1 < result.length) result[j] ^= result[j + 1];
        }
        root = gfMultiply(root, 0x02);
    }
    return result;
};

const reedSolomonRemainder = (data, divisor) => {
    const result = new Array(divisor.length).fill(0);
    for (const b of data) {
        const factor = b ^ result.shift();
        result.push(0);
        divisor.forEach((coef, i) => { result[i] ^= gfMultiply(coef, factor); });
    }
    return result;
};

const addEccAndInterleave = (data, version) => {
    const numBlocks = ERROR_CORRECTION_BLOCKS[version];
    const blockEccLen = ECC_CODEWORDS_PER_BLOCK[version];
    const rawCodewords = Math.floor(rawDataModules(version) / 8);
    const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
    const shortBlockLen = Math.floor(rawCodewords / numBlocks);

    const blocks = [];
    const divisor = reedSolomonDivisor(blockEccLen);
    for (let i = 0, k = 0; i < numBlocks; i++) {
        const block = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
        k += block.length;
        const ecc = reedSolomonRemainder(block, divisor);
        if (i < numShortBlocks) block.push(0);
        blocks.push(block.concat(ecc));
    }

    const result = [];
    for (let i = 0; i < blocks[0].length; i++) {
        blocks.forEach((block, j) => {
            if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) result.push(block[i]);
        });
    }
    return result;
};

const encodeData = (bytes) => {
    let version = 1;
    for (; ; version++) {
        if (version > MAX_VERSION) throw new RangeError('QR text too long');
        const countBits = version < 10 ? 8 : 16;
        if (4 + countBits + bytes.length * 8 <= dataCodewords(version) * 8) break;
    }
    const countBits = version < 10 ? 8 : 16;
    const capacityBits = dataCodewords(version) * 8;

    const bits = [];
    const push = (value, length) => {
        for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
    };
    push(0b0100, 4);
    push(bytes.length, countBits);
    bytes.forEach((b) => push(b, 8));
    push(0, Math.min(4, capacityBits - bits.length));
    push(0, (8 - (bits.length % 8)) % 8);
    for (let pad = 0xEC; bits.length < capacityBits; pad ^= 0xEC ^ 0x11) push(pad, 8);

    const data = new Array(bits.length / 8).fill(0);
    bits.forEach((b, i) => { data[i >>> 3] |= b << (7 - (i & 7)); });
    return { version, codewords: addEccAndInterleave(data, version) };
};

const maskApplies = (mask, x, y) => {
    switch (mask) {
        case 0: return (x + y) % 2 === 0;
        case 1: return y % 2 === 0;
        case 2: return x % 3 === 0;
        case 3: return (x + y) % 3 === 0;
        case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
        case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
        case 6: return ((((x * y) % 2) + ((x * y) % 3)) % 2) === 0;
        default: return ((((x + y) % 2) + ((x * y) % 3)) % 2) === 0;
    }
};

const buildMatrix = (version, codewords) => {
    const size = version * 4 + 17;
    const modules = Array.from({ length: size }, () => new Array(size).fill(false));
    const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, dark) => { modules[y][x] = dark; isFunction[y][x] = true; };

    const drawFinder = (cx, cy) => {
        for (let dy = -4; dy <= 4; dy++) {
            for (let dx = -4; dx <= 4; dx++) {
                const dist = Math.max(Math.abs(dx), Math.abs(dy));
                const x = cx + dx;
                const y = cy + dy;
                if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, dist !== 2 && dist !== 4);
            }
        }
    };
    const drawAlignment = (cx, cy) => {
        for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
    };
    const drawFormatBits = (mask) => {
        const data = (FORMAT_BITS_M << 3) | mask;
        let rem = data;
        for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
        const bits = ((data << 10) | rem) ^ 0x5412;
        for (let i = 0; i <= 5; i++) set(8, i, bit(bits, i));
        set(8, 7, bit(bits, 6));
        set(8, 8, bit(bits, 7));
        set(7, 8, bit(bits, 8));
        for (let i = 9; i < 15; i++) set(14 - i, 8, bit(bits, i));
        for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(bits, i));
        for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(bits, i));
        set(8, size - 8, true);
    };
    const drawVersion = () => {
        if (version < 7) return;
        let rem = version;
        for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
        const bits = (version << 12) | rem;
        for (let i = 0; i < 18; i++) {
            const a = size - 11 + (i % 3);
            const b = Math.floor(i / 3);
            set(a, b, bit(bits, i));
            set(b, a, bit(bits, i));
        }
    };

    for (let i = 0; i < size; i++) {
        set(6, i, i % 2 === 0);
        set(i, 6, i % 2 === 0);
    }
    drawFinder(3, 3);
    drawFinder(size - 4, 3);
    drawFinder(3, size - 4);
    const positions = alignmentPositions(version);
    const last = positions.length - 1;
    positions.forEach((px, i) => positions.forEach((py, j) => {
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
        drawAlignment(px, py);
    }));
    drawFormatBits(0);
    drawVersion();

    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let vert = 0; vert < size; vert++) {
            for (let j = 0; j < 2; j++) {
                const x = right - j;
                const upward = ((right + 1) & 2) === 0;
                const y = upward ? size - 1 - vert : vert;
                if (!isFunction[y][x] && i < codewords.length * 8) {
                    modules[y][x] = bit(codewords[i >>> 3], 7 - (i & 7));
                    i++;
                }
            }
        }
    }

    const applyMask = (mask) => {
        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                if (!isFunction[y][x] && maskApplies(mask, x, y)) modules[y][x] = !modules[y][x];
            }
        }
    };

    const penalty = () => {
        let result = 0;
        const addHistory = (runLength, history) => {
            if (history[0] === 0) runLength += size;
            history.pop();
            history.unshift(runLength);
        };
        const countPatterns = (h) => {
            const n = h[1];
            const core = n > 0 && h[2] === n && h[3] === n * 3 && h[4] === n && h[5] === n;
            return (core && h[0] >= n * 4 && h[6] >= n ? 1 : 0) + (core && h[6] >= n * 4 && h[0] >= n ? 1 : 0);
        };
        const terminateAndCount = (runColor, runLength, history) => {
            if (runColor) {
                addHistory(runLength, history);
                runLength = 0;
            }
            addHistory(runLength + size, history);
            return countPatterns(history);
        };
        const scanLine = (get) => {
            let runColor = false;
            let runLength = 0;
            const history = [0, 0, 0, 0, 0, 0, 0];
            for (let k = 0; k < size; k++) {
                if (get(k) === runColor) {
                    runLength++;
                    if (runLength === 5) result += 3;
                    else if (runLength > 5) result++;
                } else {
                    addHistory(runLength, history);
                    if (!runColor) result += countPatterns(history) * 40;
                    runColor = get(k);
                    runLength = 1;
                }
            }
            result += terminateAndCount(runColor, runLength, history) * 40;
        };
        for (let a = 0; a < size; a++) {
            scanLine((k) => modules[a][k]);
            scanLine((k) => modules[k][a]);
        }
        let dark = 0;
        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                if (modules[y][x]) dark++;
                if (x < size - 1 && y < size - 1) {
                    const c = modules[y][x];
                    if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) result += 3;
                }
            }
        }
        const total = size * size;
        result += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
        return result;
    };

    let bestMask = 0;
    let bestPenalty = Infinity;
    for (let mask = 0; mask < 8; mask++) {
        applyMask(mask);
        drawFormatBits(mask);
        const score = penalty();
        if (score < bestPenalty) {
            bestMask = mask;
            bestPenalty = score;
        }
        applyMask(mask);
    }
    applyMask(bestMask);
    drawFormatBits(bestMask);
    return modules;
};

// Rows of booleans, true for a dark module, without the quiet zone.
export const qrMatrix = (text) => {
    const { version, codewords } = encodeData(Array.from(new TextEncoder().encode(String(text))));
    return buildMatrix(version, codewords);
};

// An SVG data URI with a four-module quiet zone, for an <img> src.
export const qrDataUri = (text) => {
    const matrix = qrMatrix(text);
    const border = 4;
    const size = matrix.length + border * 2;
    let path = '';
    matrix.forEach((row, y) => row.forEach((dark, x) => {
        if (dark) path += `M${x + border},${y + border}h1v1h-1z`;
    }));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">`
        + `<rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};

// The parent sign-up link a connection code opens.
export const connectionQrUri = (connectionCode) => (
    qrDataUri(`${window.location.origin}/parent/connect?code=${connectionCode}`)
);
