import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import JoinClassroomLink from './JoinClassroomLink';
import client from '../../api/client';
import useAuthStore from '../../store/useAuthStore';

vi.mock('../../api/client', () => ({ default: { post: vi.fn() } }));
vi.mock('../../store/useAuthStore', () => ({ default: vi.fn() }));

const renderLink = () => (
    <MemoryRouter initialEntries={['/join?code=ABC12']}>
        <JoinClassroomLink />
    </MemoryRouter>
);

describe('JoinClassroomLink', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useAuthStore.mockReturnValue({ user: { id: 1, role: 'student' }, isAuthenticated: true });
    });

    it('posts once when the user object changes and in StrictMode', async () => {
        client.post.mockResolvedValue({ data: { data: { classroom: { name: 'CS 101' } } } });
        const { rerender } = render(<React.StrictMode>{renderLink()}</React.StrictMode>);
        useAuthStore.mockReturnValue({ user: { id: 1, role: 'student', extra: 1 }, isAuthenticated: true });
        rerender(<React.StrictMode>{renderLink()}</React.StrictMode>);

        await waitFor(() => expect(screen.getByText(/Successfully joined "CS 101"/)).toBeInTheDocument());
        expect(client.post).toHaveBeenCalledTimes(1);
    });

    it('shows success for an already-enrolled answer', async () => {
        client.post.mockResolvedValue({
            data: { data: { already_enrolled: true, classroom: { name: 'CS 101' } } },
        });
        render(renderLink());

        await waitFor(() => expect(screen.getByText(/already in "CS 101"/)).toBeInTheDocument());
        expect(screen.queryByText('Could Not Join')).not.toBeInTheDocument();
    });
});
