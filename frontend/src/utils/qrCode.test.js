import { describe, it, expect } from 'vitest';
import { qrMatrix, qrDataUri, connectionQrUri } from './qrCode';

const finderAt = (matrix, x0, y0) => {
    const ring = (x, y) => Math.max(Math.abs(x - 3), Math.abs(y - 3));
    for (let y = 0; y < 7; y++) {
        for (let x = 0; x < 7; x++) {
            const expected = ring(x, y) !== 2;
            if (matrix[y0 + y][x0 + x] !== expected) return false;
        }
    }
    return true;
};

describe('qrCode', () => {
    it.each([
        ['a', 21],
        ['x'.repeat(14), 21],
        ['x'.repeat(15), 25],
        ['x'.repeat(122), 45],
        ['x'.repeat(200), 57],
    ])('sizes the symbol for %s bytes', (text, size) => {
        expect(qrMatrix(text)).toHaveLength(size);
    });

    it('draws three finder patterns, timing patterns and the dark module', () => {
        const m = qrMatrix('https://example.test/parent/connect?code=ABC123');
        const n = m.length;
        expect(finderAt(m, 0, 0)).toBe(true);
        expect(finderAt(m, n - 7, 0)).toBe(true);
        expect(finderAt(m, 0, n - 7)).toBe(true);
        for (let i = 8; i < n - 8; i++) {
            expect(m[6][i]).toBe(i % 2 === 0);
            expect(m[i][6]).toBe(i % 2 === 0);
        }
        expect(m[n - 8][8]).toBe(true);
    });

    it('is deterministic and depends on the text', () => {
        expect(qrMatrix('same')).toEqual(qrMatrix('same'));
        expect(qrMatrix('same')).not.toEqual(qrMatrix('else'));
    });

    it('encodes non-ASCII text as UTF-8 bytes', () => {
        expect(qrMatrix('é'.repeat(8))).toHaveLength(qrMatrix('x'.repeat(16)).length);
    });

    it('refuses text beyond its largest symbol', () => {
        expect(() => qrMatrix('x'.repeat(500))).toThrow(RangeError);
    });

    it('returns an SVG image URI that carries no text', () => {
        const uri = qrDataUri('secret-code');
        expect(uri.startsWith('data:image/svg+xml')).toBe(true);
        expect(uri).not.toContain('secret-code');
    });

    it('builds the parent connect link from the page origin', () => {
        expect(connectionQrUri('ABC123')).toBe(qrDataUri(`${window.location.origin}/parent/connect?code=ABC123`));
    });
});
