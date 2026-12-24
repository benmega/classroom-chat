import React from 'react';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ParentNavRail from './ParentNavRail';
import client from '../../api/client';
import { setParentChildren } from '../../store/useParentChildrenStore';

vi.mock('../../api/client');

const alice = { id: 1, username: 'alice', nickname: 'Alice' };
const bob = { id: 2, username: 'bob', nickname: 'Bob' };

describe('ParentNavRail', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        setParentChildren([]);
        client.get.mockResolvedValue({ data: { data: { children: [alice] } } });
    });

    const renderRail = (user = { role: 'parent' }) =>
        render(
            <MemoryRouter>
                <ParentNavRail user={user} handleLogout={vi.fn()} />
            </MemoryRouter>
        );

    it('lists the linked children', async () => {
        renderRail();

        expect(await screen.findByRole('link', { name: "Alice's Report" })).toBeInTheDocument();
    });

    it('is a named navigation landmark holding the links', async () => {
        renderRail();

        const rail = screen.getByRole('navigation', { name: 'Main' });
        expect(rail).toContainElement(await screen.findByRole('link', { name: "Alice's Report" }));
        expect(rail).toContainElement(screen.getByRole('link', { name: 'Dashboard' }));
    });

    it('follows a child linked or removed elsewhere without a reload', async () => {
        renderRail();
        await screen.findByRole('link', { name: "Alice's Report" });

        act(() => setParentChildren([alice, bob]));
        expect(screen.getByRole('link', { name: "Bob's Report" })).toBeInTheDocument();

        act(() => setParentChildren([bob]));
        await waitFor(() => expect(screen.queryByRole('link', { name: "Alice's Report" })).not.toBeInTheDocument());
    });

    it('says the children did not load and fetches them again on Retry', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        client.get.mockRejectedValueOnce(new Error('Network Error'));
        renderRail();

        fireEvent.click(await screen.findByRole('button', { name: 'Children not loaded. Retry' }));

        expect(await screen.findByRole('link', { name: "Alice's Report" })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Children not loaded. Retry' })).not.toBeInTheDocument();
        console.error.mockRestore();
    });

    it('loads no children for an observer', () => {
        renderRail({ role: 'observer' });

        expect(client.get).not.toHaveBeenCalled();
    });
});
