import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { downloadFile } from './downloadFile';
import client from '../api/client';

vi.mock('../api/client', () => ({ default: { get: vi.fn() } }));

describe('downloadFile', () => {
    let saved;

    beforeEach(() => {
        saved = [];
        window.URL.createObjectURL = vi.fn(() => 'blob:file');
        window.URL.revokeObjectURL = vi.fn();
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
            saved.push(this.download);
        });
    });

    afterEach(() => vi.restoreAllMocks());

    it('saves under the name the server gives', async () => {
        client.get.mockResolvedValue({ data: 'pdf', headers: { 'content-disposition': 'attachment; filename=Sam_CS_1.pdf' } });

        await downloadFile('/file', 'fallback.pdf');

        expect(client.get).toHaveBeenCalledWith('/file', { responseType: 'blob' });
        expect(saved).toEqual(['Sam_CS_1.pdf']);
    });

    it('rejects with the message of a refused download', async () => {
        const body = new Blob([JSON.stringify({ status: 'error', message: 'Certificate file not found on the server.' })]);
        client.get.mockRejectedValue({ response: { status: 404, data: body } });

        await expect(downloadFile('/file', 'fallback.pdf')).rejects.toThrow('Certificate file not found on the server.');
        expect(saved).toEqual([]);
    });
});
