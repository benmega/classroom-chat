import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import NotFound from './NotFound';

describe('NotFound Page', () => {
    it('renders with default message', () => {
        render(
            <MemoryRouter>
                <NotFound />
            </MemoryRouter>
        );

        expect(screen.getByText('404')).toBeInTheDocument();
        expect(screen.getByText('Resource Not Found')).toBeInTheDocument();
        expect(screen.getByText("The page or resource you are looking for doesn't exist or has been moved.")).toBeInTheDocument();
        expect(screen.getByText('Back to Chat')).toBeInTheDocument();
    });

    it('renders custom message when passed as prop', () => {
        const customMessage = 'Could not find the requested classroom details.';
        render(
            <MemoryRouter>
                <NotFound message={customMessage} />
            </MemoryRouter>
        );

        expect(screen.getByText(customMessage)).toBeInTheDocument();
    });

    it('goes back in history when there is a previous page', () => {
        render(
            <MemoryRouter initialEntries={['/earlier', '/missing']} initialIndex={1}>
                <Routes>
                    <Route path="/earlier" element={<p>Earlier page</p>} />
                    <Route path="/missing" element={<NotFound />} />
                </Routes>
            </MemoryRouter>
        );

        fireEvent.click(screen.getByRole('button', { name: /go back/i }));
        expect(screen.getByText('Earlier page')).toBeInTheDocument();
    });

    it('goes to chat when the page was opened directly', () => {
        render(
            <MemoryRouter initialEntries={['/missing']}>
                <Routes>
                    <Route path="/chat" element={<p>Chat page</p>} />
                    <Route path="/missing" element={<NotFound />} />
                </Routes>
            </MemoryRouter>
        );

        fireEvent.click(screen.getByRole('button', { name: /go back/i }));
        expect(screen.getByText('Chat page')).toBeInTheDocument();
    });
});
