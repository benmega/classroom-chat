import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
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

const renderRoutes = () => (
    <MemoryRouter initialEntries={['/join?code=ABC12']}>
        <Routes>
            <Route path="/" element={<div>Home page</div>} />
            <Route path="/join" element={<JoinClassroomLink />} />
            <Route path="/course-progress/:slug" element={<div>Learning path page</div>} />
        </Routes>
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

    it('moves on to the learning path after joining', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        useAuthStore.mockReturnValue({ user: { id: 1, role: 'student', slug: 'student-1' }, isAuthenticated: true });
        client.post.mockResolvedValue({ data: { data: { classroom: { name: 'CS 101' } } } });
        render(renderRoutes());

        await screen.findByText('Joined!');
        await act(() => vi.advanceTimersByTimeAsync(2600));

        expect(screen.getByText('Learning path page')).toBeInTheDocument();
        vi.useRealTimers();
    });

    it('goes home from "Go Back" after a failed join', async () => {
        client.post.mockRejectedValue(new Error('nope'));
        render(renderRoutes());

        fireEvent.click(await screen.findByRole('button', { name: 'Go Back' }));

        expect(screen.getByText('Home page')).toBeInTheDocument();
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
