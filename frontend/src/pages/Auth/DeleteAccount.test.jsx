import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { http, HttpResponse, delay } from 'msw';
import toast from 'react-hot-toast';
import DeleteAccount from './DeleteAccount';
import useAuthStore from '../../store/useAuthStore';
import { server } from '../../test/mocks/server';

vi.mock('react-hot-toast', () => ({
    default: {
        success: vi.fn(),
        error: vi.fn(),
    }
}));

const ROUTE = '*/api/parents/account/delete';
const deleted = () => HttpResponse.json({ status: 'success', data: { deleted: true }, error: null });
const refused = (error, status) => () => HttpResponse.json({ status: 'error', data: null, error }, { status });

const loginField = () => screen.getByRole('textbox', { name: 'Username or email' });
const passwordField = () => screen.getByLabelText('Password');
const button = () => screen.getByRole('button', { name: 'Delete account' });

const submit = async (user) => {
    await user.type(loginField(), 'sam.parent@example.com');
    await user.type(passwordField(), 'made-up-password');
    await user.click(button());
};

describe('DeleteAccount', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useAuthStore.setState({ isServerOffline: false });
        window.history.pushState({}, '', '/delete-account');
    });

    it('says whose account it deletes, what goes and what stays', () => {
        render(<DeleteAccount />);

        expect(screen.getByRole('heading', { name: 'Delete account' })).toBeInTheDocument();
        expect(screen.getByText('Classroom Chat for Parents')).toBeInTheDocument();
        expect(screen.getByText('Your account, your links to your children and your messages.')).toBeInTheDocument();
        expect(screen.getByText('Your children’s accounts stay.')).toBeInTheDocument();
        expect(loginField()).toHaveAttribute('autocomplete', 'username');
        expect(passwordField()).toHaveAttribute('autocomplete', 'current-password');
        expect(passwordField()).toHaveAttribute('type', 'password');
        expect(button()).toHaveClass('btn-danger');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it.each([
        ['sign-in', passwordField],
        ['password', loginField],
    ])('sends nothing without the %s', async (_missing, filledField) => {
        const user = userEvent.setup();
        const sent = vi.fn();
        server.use(http.post(ROUTE, () => { sent(); return deleted(); }));
        render(<DeleteAccount />);

        await user.type(filledField(), 'made-up-value');
        await user.click(button());

        expect(sent).not.toHaveBeenCalled();
        expect(button()).toBeEnabled();
    });

    it('sends the sign-in and the password, then says only that the account is deleted', async () => {
        const user = userEvent.setup();
        let body;
        server.use(http.post(ROUTE, async ({ request }) => {
            body = await request.json();
            return deleted();
        }));
        const { container } = render(<DeleteAccount />);

        await submit(user);

        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Account deleted.'));
        expect(container).toHaveTextContent(/^Account deleted\.$/);
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
        expect(body).toEqual({ login: 'sam.parent@example.com', password: 'made-up-password' });
    });

    it('turns the button off while it runs', async () => {
        const user = userEvent.setup();
        server.use(http.post(ROUTE, async () => {
            await delay('infinite');
            return deleted();
        }));
        render(<DeleteAccount />);

        await submit(user);

        expect(button()).toBeDisabled();
    });

    it.each([
        [400, 'Enter your sign-in and password.'],
        [401, 'Wrong sign-in or password.'],
        [403, 'Not a parent account.'],
        [409, 'Use your email to delete this account.'],
        [429, 'Too many requests'],
        [503, 'Not finished. Try again.'],
    ])('shows what the server says with a %i and stays on the page', async (status, text) => {
        const user = userEvent.setup();
        server.use(http.post(ROUTE, refused(text, status)));
        useAuthStore.setState({ isAuthenticated: true });
        render(<DeleteAccount />);

        await submit(user);

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(text));
        expect(button()).toBeEnabled();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(window.location.pathname).toBe('/delete-account');
        // A wrong password here says nothing about whoever is signed in
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
    });

    it('says the unfinished deletion can be tried again when an error has no reason', async () => {
        const user = userEvent.setup();
        server.use(http.post(ROUTE, () => new HttpResponse('<html></html>', { status: 500 })));
        render(<DeleteAccount />);

        await submit(user);

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Not finished. Try again.'));
    });

    it.each([
        ['no answer comes', () => HttpResponse.error()],
        ['only a proxy answers', () => new HttpResponse('<html></html>', { status: 502 })],
    ])('says the server is asleep and links to the start page when %s', async (_case, answer) => {
        const user = userEvent.setup();
        server.use(http.post(ROUTE, answer));
        render(<DeleteAccount />);

        await submit(user);

        expect(await screen.findByRole('alert')).toHaveTextContent('Classroom Chat is Sleeping');
        expect(screen.getByRole('link', { name: 'Wake Up the Classroom Chat' })).toHaveAttribute('href', '/');
        expect(toast.error).not.toHaveBeenCalled();
        expect(button()).toBeEnabled();
    });

    it('says so from the start when the server was asleep on arrival, until it answers', async () => {
        const user = userEvent.setup();
        useAuthStore.setState({ isServerOffline: true });
        server.use(http.post(ROUTE, refused('Wrong sign-in or password.', 401)));
        render(<DeleteAccount />);

        expect(screen.getByRole('alert')).toHaveTextContent('Classroom Chat is Sleeping');

        await submit(user);

        await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    });
});
