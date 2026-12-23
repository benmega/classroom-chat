import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ResetPassword from './ResetPassword';
import { server } from '../../test/mocks/server';
import { http, HttpResponse } from 'msw';
import toast from 'react-hot-toast';

vi.mock('react-hot-toast', () => ({
    default: {
        success: vi.fn(),
        error: vi.fn(),
    }
}));

const LoginPage = () => <div data-testid="login-page">Login Page</div>;

describe('ResetPassword', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('renders with email in title if provided via search params', () => {
        render(
            <MemoryRouter initialEntries={['/reset-password?email=test@example.com']}>
                <ResetPassword />
            </MemoryRouter>
        );

        expect(screen.getByRole('heading', { name: 'Reset Password' })).toBeInTheDocument();
        expect(screen.getByText('Enter the code sent to test@example.com')).toBeInTheDocument();
    });

    it('takes the email from router state', () => {
        render(
            <MemoryRouter initialEntries={[{ pathname: '/reset-password', state: { email: 'test@example.com' } }]}>
                <ResetPassword />
            </MemoryRouter>
        );

        expect(screen.getByText('Enter the code sent to test@example.com')).toBeInTheDocument();
        expect(screen.queryByRole('textbox', { name: 'Email address' })).not.toBeInTheDocument();
    });

    it('sends a new code to the same email, and offers to change it', async () => {
        let body;
        server.use(http.post('*/api/auth/cognito/forgot-password', async ({ request }) => {
            body = await request.json();
            return HttpResponse.json({ success: true });
        }));
        render(
            <MemoryRouter initialEntries={['/reset-password?email=test@example.com']}>
                <ResetPassword />
            </MemoryRouter>
        );

        expect(screen.getByRole('link', { name: 'Change email' })).toHaveAttribute('href', '/forgot-password');
        await userEvent.click(screen.getByRole('button', { name: 'Send a new code' }));

        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Verification code sent to your email!'));
        expect(body).toEqual({ email: 'test@example.com' });
    });

    it('asks for the email when none was passed', () => {
        render(
            <MemoryRouter initialEntries={['/reset-password']}>
                <ResetPassword />
            </MemoryRouter>
        );

        expect(screen.getByRole('textbox', { name: 'Email address' })).toBeInTheDocument();
    });

    it('toggles password visibility', () => {
        render(
            <MemoryRouter initialEntries={['/reset-password?email=test@example.com']}>
                <ResetPassword />
            </MemoryRouter>
        );

        const passwordInput = screen.getByPlaceholderText(/^new password/i);
        const confirmInput = screen.getByPlaceholderText(/confirm new password/i);

        expect(passwordInput).toHaveAttribute('type', 'password');
        expect(confirmInput).toHaveAttribute('type', 'password');

        const toggleBtns = [
            screen.getByRole('button', { name: 'Show new password' }),
            screen.getByRole('button', { name: 'Show confirm new password' }),
        ];
        
        fireEvent.click(toggleBtns[0]);
        expect(passwordInput).toHaveAttribute('type', 'text');
        
        fireEvent.click(toggleBtns[1]);
        expect(confirmInput).toHaveAttribute('type', 'text');
    });

    it('submits the typed email when none was passed', async () => {
        server.use(
            http.post('*/api/auth/cognito/confirm-forgot-password', async ({ request }) => {
                const body = await request.json();
                expect(body.email).toBe('typed@example.com');
                return HttpResponse.json({ success: true });
            })
        );

        render(
            <MemoryRouter initialEntries={['/reset-password']}>
                <Routes>
                    <Route path="/reset-password" element={<ResetPassword />} />
                    <Route path="/login" element={<LoginPage />} />
                </Routes>
            </MemoryRouter>
        );

        fireEvent.change(screen.getByRole('textbox', { name: 'Email address' }), { target: { value: 'typed@example.com' } });
        fireEvent.change(screen.getByPlaceholderText(/verification code/i), { target: { value: '123456' } });
        fireEvent.change(screen.getByPlaceholderText(/^new password/i), { target: { value: 'password123' } });
        fireEvent.change(screen.getByPlaceholderText(/confirm new password/i), { target: { value: 'password123' } });
        fireEvent.submit(screen.getByPlaceholderText(/verification code/i).closest('form'));

        expect(await screen.findByTestId('login-page')).toBeInTheDocument();
    });

    it('shows error toast if passwords do not match', async () => {
        render(
            <MemoryRouter initialEntries={['/reset-password?email=test@example.com']}>
                <ResetPassword />
            </MemoryRouter>
        );

        fireEvent.change(screen.getByPlaceholderText(/verification code/i), { target: { value: '123456' } });
        fireEvent.change(screen.getByPlaceholderText(/^new password/i), { target: { value: 'password123' } });
        fireEvent.change(screen.getByPlaceholderText(/confirm new password/i), { target: { value: 'password456' } });

        const form = screen.getByPlaceholderText(/verification code/i).closest("form");
        fireEvent.submit(form);

        expect(toast.error).toHaveBeenCalledWith('Passwords do not match.');
    });

    it('submits successfully and navigates to login', async () => {
        server.use(
            http.post('*/api/auth/cognito/confirm-forgot-password', async ({ request }) => {
                const body = await request.json();
                expect(body.email).toBe('test@example.com');
                expect(body.code).toBe('123456');
                expect(body.new_password).toBe('password123');
                return HttpResponse.json({ success: true });
            })
        );

        render(
            <MemoryRouter initialEntries={['/reset-password?email=test@example.com']}>
                <Routes>
                    <Route path="/reset-password" element={<ResetPassword />} />
                    <Route path="/login" element={<LoginPage />} />
                </Routes>
            </MemoryRouter>
        );

        fireEvent.change(screen.getByPlaceholderText(/verification code/i), { target: { value: '123456' } });
        fireEvent.change(screen.getByPlaceholderText(/^new password/i), { target: { value: 'password123' } });
        fireEvent.change(screen.getByPlaceholderText(/confirm new password/i), { target: { value: 'password123' } });

        const form = screen.getByPlaceholderText(/verification code/i).closest("form");
        fireEvent.submit(form);

        expect(screen.getByRole('button', { name: /Resetting.../i })).toBeInTheDocument();

        await waitFor(() => {
            expect(toast.success).toHaveBeenCalledWith('Password reset successfully! Please log in.');
            expect(screen.getByTestId('login-page')).toBeInTheDocument();
        });
    });

    it('shows error toast on submission failure', async () => {
        server.use(
            http.post('*/api/auth/cognito/confirm-forgot-password', () => {
                return HttpResponse.json({ error: 'Invalid verification code' }, { status: 400 });
            })
        );

        render(
            <MemoryRouter initialEntries={['/reset-password?email=test@example.com']}>
                <ResetPassword />
            </MemoryRouter>
        );

        fireEvent.change(screen.getByPlaceholderText(/verification code/i), { target: { value: 'wrong_code' } });
        fireEvent.change(screen.getByPlaceholderText(/^new password/i), { target: { value: 'password123' } });
        fireEvent.change(screen.getByPlaceholderText(/confirm new password/i), { target: { value: 'password123' } });

        const form = screen.getByPlaceholderText(/verification code/i).closest("form");
        fireEvent.submit(form);

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('Invalid verification code');
        });
    });

    it('shows generic error toast on network failure', async () => {
        server.use(
            http.post('*/api/auth/cognito/confirm-forgot-password', () => {
                return HttpResponse.error();
            })
        );

        render(
            <MemoryRouter initialEntries={['/reset-password?email=test@example.com']}>
                <ResetPassword />
            </MemoryRouter>
        );

        fireEvent.change(screen.getByPlaceholderText(/verification code/i), { target: { value: '123456' } });
        fireEvent.change(screen.getByPlaceholderText(/^new password/i), { target: { value: 'password123' } });
        fireEvent.change(screen.getByPlaceholderText(/confirm new password/i), { target: { value: 'password123' } });

        const form = screen.getByPlaceholderText(/verification code/i).closest("form");
        fireEvent.submit(form);

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('Failed to reset password.');
        });
    });

    describe('labels and keyboard use', () => {
        const renderReset = () => render(
            <MemoryRouter initialEntries={['/reset-password?email=test@example.com']}>
                <ResetPassword />
            </MemoryRouter>
        );

        it('names every field independently of its placeholder', () => {
            renderReset();

            const code = screen.getByRole('textbox', { name: 'Verification code' });
            expect(code).toHaveAttribute('autocomplete', 'one-time-code');
            expect(screen.getByLabelText('New password', { selector: 'input' })).toHaveAttribute('type', 'password');
            expect(screen.getByLabelText('Confirm new password', { selector: 'input' })).toHaveAttribute('type', 'password');
        });

        it('reaches both show-password buttons with Tab and announces their state', async () => {
            const user = userEvent.setup();
            renderReset();
            const passwordToggle = screen.getByRole('button', { name: 'Show new password' });
            const confirmToggle = screen.getByRole('button', { name: 'Show confirm new password' });
            expect(screen.getByLabelText('New password', { selector: 'input' })).toHaveAccessibleDescription('At least 8 characters');
            expect(passwordToggle).not.toHaveAttribute('tabindex');
            expect(confirmToggle).not.toHaveAttribute('tabindex');

            await user.tab();
            expect(screen.getByRole('textbox', { name: 'Verification code' })).toHaveFocus();
            await user.tab();
            expect(screen.getByLabelText('New password', { selector: 'input' })).toHaveFocus();
            await user.tab();
            expect(passwordToggle).toHaveFocus();
            expect(passwordToggle).toHaveAttribute('aria-pressed', 'false');
            await user.keyboard('{Enter}');
            expect(passwordToggle).toHaveAttribute('aria-pressed', 'true');
            expect(screen.getByLabelText('New password', { selector: 'input' })).toHaveAttribute('type', 'text');
            await user.tab();
            expect(screen.getByLabelText('Confirm new password', { selector: 'input' })).toHaveFocus();
            await user.tab();
            expect(confirmToggle).toHaveFocus();
        });
    });
});
