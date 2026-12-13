import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import toast from 'react-hot-toast';
import { MemoryRouter } from 'react-router-dom';
import AdvancedPanel from './AdvancedPanel';
import client from '../../api/client';
import { showConfirm } from '../../utils/confirm';

vi.mock('../../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../utils/confirm', () => ({ showConfirm: vi.fn() }));
vi.mock('../../components/admin/AdminPageHeader', () => ({ default: () => null }));

const openEditor = async () => {
    render(<MemoryRouter><AdvancedPanel /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Comment Prompt' }));
    return screen.findByRole('textbox', { name: 'Comment prompt' });
};
const button = (name) => screen.getByRole('button', { name });

describe('comment prompt editor', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        client.get.mockResolvedValue({ data: { data: { prompt: 'Mine', default_prompt: 'Built in', max_length: 8000 } } });
    });

    it('loads the prompt, saves an edit and closes', async () => {
        client.put.mockResolvedValue({ data: {} });
        const box = await openEditor();
        expect(client.get).toHaveBeenCalledWith('/api/admin/comment-prompt');
        expect(box).toHaveValue('Mine');
        expect(button('Save')).toBeDisabled();

        fireEvent.change(box, { target: { value: 'Short words' } });
        fireEvent.click(button('Save'));

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(client.put).toHaveBeenCalledWith('/api/admin/comment-prompt', { prompt: 'Short words' });
        expect(button('Comment Prompt')).toHaveFocus();
    });

    it('fills in the default without saving it, and refuses an empty prompt', async () => {
        const box = await openEditor();
        fireEvent.click(button('Use default'));
        expect(box).toHaveValue('Built in');
        expect(button('Save')).toBeEnabled();
        expect(client.put).not.toHaveBeenCalled();

        fireEvent.change(box, { target: { value: '  ' } });
        expect(button('Save')).toBeDisabled();
    });

    it('keeps the text when saving fails', async () => {
        client.put.mockRejectedValue(new Error('down'));
        const box = await openEditor();
        fireEvent.change(box, { target: { value: 'Edited' } });
        fireEvent.click(button('Save'));

        await waitFor(() => expect(toast.error).toHaveBeenCalled());
        expect(box).toHaveValue('Edited');
        expect(button('Save')).toBeEnabled();
    });

    it('asks before discarding an edit, and only then', async () => {
        const box = await openEditor();
        fireEvent.change(box, { target: { value: 'Edited' } });

        showConfirm.mockResolvedValueOnce(false);
        fireEvent.click(button('Cancel'));
        await waitFor(() => expect(showConfirm).toHaveBeenCalledTimes(1));
        expect(box).toBeInTheDocument();

        fireEvent.change(box, { target: { value: 'Mine' } });
        fireEvent.click(button('Cancel'));
        await waitFor(() => expect(box).not.toBeInTheDocument());
        expect(showConfirm).toHaveBeenCalledTimes(1);
    });

    it('reports a prompt that does not load', async () => {
        client.get.mockRejectedValue(new Error('down'));
        render(<MemoryRouter><AdvancedPanel /></MemoryRouter>);
        fireEvent.click(button('Comment Prompt'));
        await waitFor(() => expect(toast.error).toHaveBeenCalled());
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
});
