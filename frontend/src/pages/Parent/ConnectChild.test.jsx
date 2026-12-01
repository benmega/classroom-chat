import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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

    it('shows success for an already-linked answer', async () => {
        client.post.mockResolvedValue({ data: { data: { already_linked: true, student: { id: 2 } } } });
        render(renderPage());

        await waitFor(() => expect(screen.getByText('Student account already linked!')).toBeInTheDocument());
        expect(screen.queryByText('Connection Failed')).not.toBeInTheDocument();
    });
});
