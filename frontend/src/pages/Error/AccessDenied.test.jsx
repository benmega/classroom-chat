import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AccessDenied from './AccessDenied';

vi.mock('../../assets/you_shall_not_pass.png', () => ({
    default: 'mocked-image-path.png'
}));

describe('AccessDenied Page', () => {
    it('renders access denied message and links', () => {
        render(
            <MemoryRouter>
                <AccessDenied />
            </MemoryRouter>
        );

        expect(screen.getByText('YOU SHALL NOT PASS! 🧙‍♂️')).toBeInTheDocument();
        expect(screen.getByText(/restricted area/i)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /return home/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /go back/i })).toBeInTheDocument();
    });

    it('goes back in history when there is a previous page', () => {
        render(
            <MemoryRouter initialEntries={['/earlier', '/denied']} initialIndex={1}>
                <Routes>
                    <Route path="/earlier" element={<p>Earlier page</p>} />
                    <Route path="/denied" element={<AccessDenied />} />
                </Routes>
            </MemoryRouter>
        );

        fireEvent.click(screen.getByRole('button', { name: /go back/i }));
        expect(screen.getByText('Earlier page')).toBeInTheDocument();
    });

    it('goes to chat when the page was opened directly', () => {
        render(
            <MemoryRouter initialEntries={['/denied']}>
                <Routes>
                    <Route path="/chat" element={<p>Chat page</p>} />
                    <Route path="/denied" element={<AccessDenied />} />
                </Routes>
            </MemoryRouter>
        );

        fireEvent.click(screen.getByRole('button', { name: /go back/i }));
        expect(screen.getByText('Chat page')).toBeInTheDocument();
    });
});
