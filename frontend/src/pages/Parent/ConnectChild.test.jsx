import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ConnectChild from './ConnectChild';
import client from '../../api/client';
import useAuthStore from '../../store/useAuthStore';

vi.mock('../../api/client', () => ({ default: { post: vi.fn() } }));
vi.mock('../../store/useAuthStore', () => ({ default: vi.fn() }));

const renderPage = () => (
    <MemoryRouter initialEntries={['/connect?code=KID123']}>
        <ConnectChild />
    </MemoryRouter>
);

describe('ConnectChild', () => {
    const completeTutorial = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
        useAuthStore.mockReturnValue({
            user: { id: 1, role: 'parent', has_seen_tutorial: true },
            isAuthenticated: true,
            completeTutorial,
        });
    });

    it('posts once when the user object changes and in StrictMode', async () => {
        client.post.mockResolvedValue({ data: { data: { student: { id: 2 } } } });
        const { rerender } = render(<React.StrictMode>{renderPage()}</React.StrictMode>);
        useAuthStore.mockReturnValue({
            user: { id: 1, role: 'parent', has_seen_tutorial: true, extra: 1 },
            isAuthenticated: true,
            completeTutorial: vi.fn(),
        });
        rerender(<React.StrictMode>{renderPage()}</React.StrictMode>);

        await waitFor(() => expect(screen.getByText('Successfully linked student account!')).toBeInTheDocument());
        expect(client.post).toHaveBeenCalledTimes(1);
    });

    it('does not redirect to the dashboard once the page is left', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            client.post.mockResolvedValue({ data: { data: { student: { id: 2 } } } });
            const { unmount } = render(
                <MemoryRouter initialEntries={['/connect?code=KID123']}>
                    <Routes>
                        <Route path="/connect" element={<ConnectChild />} />
                        <Route path="/parent/dashboard" element={<div>Dashboard page</div>} />
                    </Routes>
                </MemoryRouter>
            );
            await waitFor(() => expect(screen.getByText('Connected!')).toBeInTheDocument());
            expect(vi.getTimerCount()).toBeGreaterThan(0);
            unmount();
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });

    it('drops the stored connection code for a user who is not a parent', async () => {
        localStorage.setItem('pendingConnectionCode', 'KID123');
        useAuthStore.mockReturnValue({
            user: { id: 3, role: 'student' },
            isAuthenticated: true,
            completeTutorial,
        });
        render(renderPage());

        await waitFor(() => expect(screen.getByText('Connection Failed')).toBeInTheDocument());
        expect(localStorage.getItem('pendingConnectionCode')).toBeNull();
        expect(client.post).not.toHaveBeenCalled();
    });

    it('shows success for an already-linked answer', async () => {
        client.post.mockResolvedValue({ data: { data: { already_linked: true, student: { id: 2 } } } });
        render(renderPage());

        await waitFor(() => expect(screen.getByText('Student account already linked!')).toBeInTheDocument());
        expect(screen.queryByText('Connection Failed')).not.toBeInTheDocument();
    });

    it('announces the result in the live region that was there while it loaded', async () => {
        client.post.mockRejectedValue({ response: { data: { error: 'Invalid connection code.' } } });
        render(renderPage());
        const status = screen.getByRole('status');
        expect(status).toHaveTextContent('Connecting to student...');

        await waitFor(() => expect(status).toHaveTextContent('Invalid connection code.'));
        expect(screen.getByRole('status')).toBe(status);
    });
});
