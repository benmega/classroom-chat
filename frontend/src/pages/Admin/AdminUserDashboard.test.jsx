import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BrowserRouter, MemoryRouter } from 'react-router-dom';
import AdminUserDashboard from './AdminUserDashboard';
import client from '../../api/client';

vi.mock('../../api/client', () => ({
    default: {
        get: vi.fn(),
        post: vi.fn(),
        put: vi.fn(),
    }
}));

vi.mock('react-hot-toast', () => ({
    default: {
        success: vi.fn(),
        error: vi.fn(),
    }
}));

vi.mock('../../hooks/useSidebar', () => ({
    default: () => ({
        isOpen: true,
        toggleSidebar: vi.fn(),
    })
}));

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        useNavigate: () => mockNavigate,
        useParams: () => ({ userId: '1' })
    };
});

describe('AdminUserDashboard Component Redesign', () => {
    const mockStudent = {
        id: 1,
        username: 'johndoe',
        nickname: 'John D',
        email: 'john@example.com',
        role: 'student',
        active_track: 'cs',
        can_chat: true,
        is_approved: true,
        duck_balance: 150,
        packets: 5,
        is_online: true,
        current_activity: 'CS 1 - Intro'
    };

    beforeEach(() => {
        vi.clearAllMocks();
        client.get.mockImplementation((url) => {
            if (url.includes('/api/admin/user/1') && !url.includes('connection_card')) {
                return Promise.resolve({ data: { user: mockStudent } });
            }
            if (url.includes('/api/admin/users')) {
                return Promise.resolve({ data: { users: [] } });
            }
            if (url.includes('/api/project-templates')) {
                return Promise.resolve({ data: { data: { templates: { 'Game Template': { description: 'Fun game' } } } } });
            }
            if (url.includes('connection_card')) {
                return Promise.resolve({ data: { status: 'success', data: { connection_code: 'CODE999' } } });
            }
            if (url.includes('/api/admin/students/1/parents')) {
                return Promise.resolve({ data: { success: true, parents: [] } });
            }
            return Promise.resolve({ data: {} });
        });
    });

    const useUser = (overrides) => {
        const base = client.get.getMockImplementation();
        client.get.mockImplementation((url, ...rest) => {
            if (url.includes('/api/admin/user/1') && !url.includes('connection_card')) {
                return Promise.resolve({ data: { user: { ...mockStudent, ...overrides } } });
            }
            return base(url, ...rest);
        });
    };

    it('goes back to the list tab the user was opened from', async () => {
        render(
            <MemoryRouter initialEntries={[{ pathname: '/admin/users/1', state: { usersSearch: '?role=parent' } }]}>
                <AdminUserDashboard />
            </MemoryRouter>
        );

        fireEvent.click(await screen.findByRole('button', { name: 'Back to users' }));

        expect(mockNavigate).toHaveBeenCalledWith('/admin/users?role=parent');
    });

    it('hands the list its search, filters and page back', async () => {
        const usersList = { search: 'sam', page: 2, status: ['active'] };
        render(
            <MemoryRouter initialEntries={[{ pathname: '/admin/users/1', state: { usersSearch: '', usersList } }]}>
                <AdminUserDashboard />
            </MemoryRouter>
        );

        fireEvent.click(await screen.findByRole('button', { name: 'Back to users' }));

        expect(mockNavigate).toHaveBeenCalledWith('/admin/users', { state: { usersList } });
    });

    it('goes back to the plain list when opened without one', async () => {
        render(<BrowserRouter><AdminUserDashboard /></BrowserRouter>);

        fireEvent.click(await screen.findByRole('button', { name: 'Back to users' }));

        expect(mockNavigate).toHaveBeenCalledWith('/admin/users');
    });

    it('shows how long ago an offline user was last active', async () => {
        useUser({ is_online: false, last_activity_time: new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString() });
        render(<BrowserRouter><AdminUserDashboard /></BrowserRouter>);

        expect(await screen.findByText('Last active 3d ago')).toBeInTheDocument();
    });

    it('shows an admin as Administrator rather than Student', async () => {
        useUser({ role: 'admin' });
        render(<BrowserRouter><AdminUserDashboard /></BrowserRouter>);

        await screen.findByRole('button', { name: 'Back to users' });
        fireEvent.click(screen.getByText('Account & Connections'));

        const role = await screen.findByLabelText('Role');
        expect(role).toHaveValue('admin');
        expect(within(role).queryByRole('option', { name: 'Teacher' })).not.toBeInTheDocument();
    });

    it('announces the loading skeletons through a status region while the user loads', () => {
        client.get.mockImplementation(() => new Promise(() => {})); // Never resolves
        render(
            <BrowserRouter>
                <AdminUserDashboard />
            </BrowserRouter>
        );
        expect(screen.getByRole('status')).toHaveTextContent(/Loading user/);
    });

    it('renders hero status bar and does not render retired track cards', async () => {
        render(
            <BrowserRouter>
                <AdminUserDashboard />
            </BrowserRouter>
        );

        await waitFor(() => {
            expect(screen.getByText('John D')).toBeInTheDocument();
            expect(screen.getByText('@johndoe')).toBeInTheDocument();
        });

        expect(screen.getByText('Online Now')).toBeInTheDocument();
        expect(screen.getByText('CS 1 - Intro')).toBeInTheDocument();

        expect(screen.getByText('Chat Enabled')).toBeInTheDocument();

        expect(screen.queryByText('Current Learning Track')).not.toBeInTheDocument();

        expect(screen.getByText('🦆 Ducks')).toBeInTheDocument();
        expect(screen.getByText('📦 Packets')).toBeInTheDocument();
        expect(screen.getByText('150')).toBeInTheDocument();

        expect(screen.getByText('5.0000')).toBeInTheDocument();
    });


    it('says which of its tabs is selected', async () => {
        render(<BrowserRouter><AdminUserDashboard /></BrowserRouter>);
        const standard = await screen.findByRole('button', { name: 'Standard Operations' });
        const sensitive = screen.getByRole('button', { name: 'Sensitive Actions' });
        expect(standard).toHaveAttribute('aria-pressed', 'true');
        expect(sensitive).toHaveAttribute('aria-pressed', 'false');

        fireEvent.click(sensitive);

        expect(standard).toHaveAttribute('aria-pressed', 'false');
        expect(sensitive).toHaveAttribute('aria-pressed', 'true');
    });

    it('opens a parent on the Account tab and a student on the Standard tab', async () => {
        const base = client.get.getMockImplementation();
        client.get.mockImplementation((url, ...rest) => {
            if (url.includes('/api/admin/user/1') && !url.includes('connection_card')) {
                return Promise.resolve({ data: { user: { ...mockStudent, role: 'parent' } } });
            }
            return base(url, ...rest);
        });
        const { unmount } = render(
            <BrowserRouter>
                <AdminUserDashboard />
            </BrowserRouter>
        );

        await screen.findByText('John D');
        expect(screen.getByRole('button', { name: 'Account & Connections' })).toHaveClass('active');
        expect(screen.getByRole('button', { name: 'Standard Operations' })).not.toHaveClass('active');
        unmount();

        client.get.mockImplementation(base);
        render(
            <BrowserRouter>
                <AdminUserDashboard />
            </BrowserRouter>
        );
        await screen.findByText('John D');
        expect(screen.getByRole('button', { name: 'Standard Operations' })).toHaveClass('active');
    });

    it('handles quick duck preset click', async () => {
        render(
            <BrowserRouter>
                <AdminUserDashboard />
            </BrowserRouter>
        );

        await waitFor(() => {
            expect(screen.getByText('+1')).toBeInTheDocument();
        });

        const preset1Btn = screen.getByText('+1');
        fireEvent.click(preset1Btn);

        const duckInputs = screen.getAllByPlaceholderText(/Amount \(\+\/-\)/i);
        expect(duckInputs[0].value).toBe('1');
    });

    it('clears the duck amount once the adjustment is accepted', async () => {
        client.post.mockResolvedValueOnce({ data: { success: true } });
        render(
            <BrowserRouter>
                <AdminUserDashboard />
            </BrowserRouter>
        );

        const amount = await screen.findByRole('spinbutton', { name: 'Duck adjustment amount' });
        fireEvent.click(screen.getByText('+1'));
        expect(amount.value).toBe('1');

        fireEvent.click(screen.getAllByRole('button', { name: /Adjust/ })[0]);

        await waitFor(() => expect(client.post).toHaveBeenCalledWith('/api/admin/adjust_ducks', expect.any(FormData)));
        await waitFor(() => expect(amount.value).toBe(''));
    });

    it('keeps the duck amount when the adjustment fails', async () => {
        client.post.mockRejectedValueOnce(new Error('boom'));
        render(
            <BrowserRouter>
                <AdminUserDashboard />
            </BrowserRouter>
        );

        const amount = await screen.findByRole('spinbutton', { name: 'Duck adjustment amount' });
        fireEvent.click(screen.getByText('+1'));
        fireEvent.click(screen.getAllByRole('button', { name: /Adjust/ })[0]);

        await waitFor(() => expect(client.post).toHaveBeenCalled());
        expect(amount.value).toBe('1');
    });

    it('keeps unsaved Account-tab edits when an action refetches the user', async () => {
        client.post.mockResolvedValueOnce({ data: { success: true } });
        render(
            <BrowserRouter>
                <AdminUserDashboard />
            </BrowserRouter>
        );
        await screen.findByRole('button', { name: 'Back to users' });
        fireEvent.click(screen.getByText('Account & Connections'));
        const nickname = await screen.findByLabelText('Nickname');
        fireEvent.change(nickname, { target: { value: 'Typed' } });
        fireEvent.click(screen.getByText('Standard Operations'));
        fireEvent.click(screen.getByText('+1'));
        const gets = client.get.mock.calls.length;

        fireEvent.click(screen.getAllByRole('button', { name: /Adjust/ })[0]);
        await waitFor(() => expect(client.get.mock.calls.length).toBeGreaterThan(gets));
        await screen.findByRole('button', { name: 'Back to users' });

        fireEvent.click(screen.getByText('Account & Connections'));
        expect(screen.getByLabelText('Nickname')).toHaveValue('Typed');
    });

    it('puts the chat toggle back when the save fails', async () => {
        client.put.mockRejectedValueOnce(new Error('boom'));
        render(
            <BrowserRouter>
                <AdminUserDashboard />
            </BrowserRouter>
        );

        fireEvent.click(await screen.findByText('Chat Enabled'));

        await waitFor(() => expect(client.put).toHaveBeenCalledWith('/api/admin/user/1', { can_chat: false }));
        await waitFor(() => expect(screen.getByText('Chat Enabled')).toBeInTheDocument());
    });

    it('keeps the page up when the refresh after an action fails', async () => {
        client.post.mockResolvedValueOnce({ data: { success: true } });
        render(
            <BrowserRouter>
                <AdminUserDashboard />
            </BrowserRouter>
        );
        await screen.findByRole('button', { name: 'Back to users' });
        const loaded = client.get.getMockImplementation();
        client.get.mockImplementation((url) => (
            url === '/api/admin/user/1' ? Promise.reject(new Error('offline')) : loaded(url)
        ));
        fireEvent.click(screen.getByText('+1'));

        fireEvent.click(screen.getAllByRole('button', { name: /Adjust/ })[0]);

        await waitFor(() => expect(client.get).toHaveBeenCalledWith('/api/admin/user/1'));
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Back to users' })).toBeInTheDocument();
    });

    it('renders recent 3D activity badge for a 3D student', async () => {
        const threeDStudent = {
            ...mockStudent,
            active_track: '3d',
            most_recently_completed_challenge_course: '3d-1',
        };
        client.get.mockImplementation((url) => {
            if (url.includes('/api/admin/user/1') && !url.includes('connection_card')) {
                return Promise.resolve({ data: { user: threeDStudent } });
            }
            return Promise.resolve({ data: {} });
        });

        render(
            <BrowserRouter>
                <AdminUserDashboard />
            </BrowserRouter>
        );

        // Recent activity badge resolves the 3D track (not hidden because of an unknown prefix)
        await waitFor(() => {
            expect(screen.getByText('TinkerCAD 1', { selector: '.course-badge' })).toBeInTheDocument();
        });
        expect(screen.queryByText('Current Learning Track')).not.toBeInTheDocument();
    });

    describe('administrator accounts', () => {
        // The API identifies administrators through `role`; it never sends an is_admin field.
        const renderUser = async (user) => {
            client.get.mockImplementation((url) => {
                if (url.includes('/api/admin/user/1') && !url.includes('connection_card')) {
                    return Promise.resolve({ data: { user } });
                }
                if (url.includes('/api/admin/users')) {
                    return Promise.resolve({ data: { users: [] } });
                }
                if (url.includes('/api/admin/students/1/parents')) {
                    return Promise.resolve({ data: { success: true, parents: [] } });
                }
                return Promise.resolve({ data: {} });
            });
            render(
                <BrowserRouter>
                    <AdminUserDashboard />
                </BrowserRouter>
            );
            await waitFor(() => expect(screen.getByText(`@${user.username}`)).toBeInTheDocument());
            // The edit form is filled from the user in an effect; wait for it before interacting.
            fireEvent.click(screen.getByText('Account & Connections'));
            await waitFor(() => expect(screen.getByLabelText('Username')).toHaveValue(user.username));
        };

        const openSensitiveActions = () => fireEvent.click(screen.getByText('Sensitive Actions'));

        it('offers Delete Account for a student', async () => {
            await renderUser(mockStudent);
            openSensitiveActions();

            expect(screen.getByText('Danger Zone')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /Delete Account/ })).toBeInTheDocument();
            expect(screen.getByLabelText('System Administrator')).not.toBeChecked();
        });

        it('hides Delete Account for an administrator and shows the box checked', async () => {
            await renderUser({ ...mockStudent, id: 1, username: 'boss', nickname: 'Boss', role: 'admin' });
            openSensitiveActions();

            expect(screen.queryByText('Danger Zone')).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: /Delete Account/ })).not.toBeInTheDocument();
            expect(screen.getByLabelText('System Administrator')).toBeChecked();
        });

        it('does not show the pending-approval banner for an unapproved administrator', async () => {
            await renderUser({ ...mockStudent, username: 'boss', role: 'admin', is_approved: false });

            expect(screen.queryByText('Account Pending Approval')).not.toBeInTheDocument();
        });

        it('still shows the pending-approval banner for an unapproved student', async () => {
            await renderUser({ ...mockStudent, is_approved: false });

            expect(screen.getByText('Account Pending Approval')).toBeInTheDocument();
        });

        it('keeps an administrator an administrator when the profile is saved', async () => {
            const admin = { ...mockStudent, username: 'boss', nickname: 'Boss', role: 'admin' };
            client.put.mockResolvedValue({ data: { status: 'success', data: { message: 'Updated profile for @boss', user: admin } } });
            await renderUser(admin);

            fireEvent.click(screen.getByRole('button', { name: /Save Profile/ }));

            await waitFor(() => expect(client.put).toHaveBeenCalledTimes(1));
            const [url, body] = client.put.mock.calls[0];
            expect(url).toBe('/api/admin/user/1');
            expect(body).toEqual(expect.objectContaining({ username: 'boss', role: 'admin', is_admin: true }));
        });

        it('saves a student without the administrator flag', async () => {
            client.put.mockResolvedValue({ data: { status: 'success', data: { message: 'Updated profile for @johndoe', user: mockStudent } } });
            await renderUser(mockStudent);

            fireEvent.click(screen.getByRole('button', { name: /Save Profile/ }));

            await waitFor(() => expect(client.put).toHaveBeenCalledTimes(1));
            expect(client.put.mock.calls[0][1]).toEqual(expect.objectContaining({ role: 'student', is_admin: false }));
        });
    });

    describe('accessible names for icon buttons and bare inputs', () => {
        const renderDashboard = async () => {
            render(
                <BrowserRouter>
                    <AdminUserDashboard />
                </BrowserRouter>
            );
            // The hero bar is the first thing that renders once the user has loaded
            await screen.findByRole('button', { name: 'Back to users' });
        };

        it('names the icon-only back button and public-profile link in the hero bar', async () => {
            await renderDashboard();

            expect(screen.getByRole('button', { name: 'Back to users' })).toHaveAttribute('type', 'button');
            expect(screen.getByRole('link', { name: 'View public profile (opens in a new tab)' })).toBeInTheDocument();
        });

        it('names the amount inputs of the economy panel', async () => {
            await renderDashboard();

            expect(screen.getByRole('spinbutton', { name: 'Duck adjustment amount' })).toBeInTheDocument();
            expect(screen.getByRole('spinbutton', { name: 'Packet adjustment amount' })).toBeInTheDocument();
        });

        it('names the link search and the print button of the connections panel', async () => {
            await renderDashboard();
            fireEvent.click(screen.getByText('Account & Connections'));

            expect(screen.getByRole('textbox', { name: 'Search parents to link' })).toBeInTheDocument();
            expect(await screen.findByRole('button', { name: 'Print connection card' })).toHaveAttribute('type', 'button');
        });

        it('saves the pronouns chosen for a student', async () => {
            client.put.mockResolvedValueOnce({ data: { user: { ...mockStudent, pronouns: 'he/him' } } });
            await renderDashboard();
            fireEvent.click(screen.getByText('Account & Connections'));
            expect(screen.getByLabelText('Pronouns')).toHaveValue('');

            fireEvent.change(screen.getByLabelText('Pronouns'), { target: { value: 'he/him' } });
            fireEvent.click(screen.getByRole('button', { name: /Save Profile/ }));

            await waitFor(() => expect(client.put).toHaveBeenCalledWith('/api/admin/user/1', expect.objectContaining({ pronouns: 'he/him' })));
        });

        it('says which kind of account the link search finds when the user is a parent', async () => {
            const parent = { ...mockStudent, role: 'parent' };
            client.get.mockImplementation((url) => {
                if (url.includes('/api/admin/user/1')) return Promise.resolve({ data: { user: parent } });
                if (url.includes('/api/admin/users')) return Promise.resolve({ data: { users: [] } });
                return Promise.resolve({ data: { success: true, children: [] } });
            });
            await renderDashboard();
            fireEvent.click(screen.getByText('Account & Connections'));

            expect(screen.getByRole('textbox', { name: 'Search students to link' })).toBeInTheDocument();
        });

        it('names both reset-password fields and their show/hide toggles, and reports the toggle state', async () => {
            await renderDashboard();
            fireEvent.click(screen.getByText('Sensitive Actions'));

            const newPassword = screen.getByLabelText('New password');
            const confirmPassword = screen.getByLabelText('Confirm password');
            expect(newPassword).toHaveAttribute('type', 'password');

            const showNew = screen.getByRole('button', { name: 'Show new password' });
            expect(showNew).toHaveAttribute('aria-pressed', 'false');
            fireEvent.click(showNew);
            expect(newPassword).toHaveAttribute('type', 'text');
            expect(showNew).toHaveAttribute('aria-pressed', 'true');

            fireEvent.click(screen.getByRole('button', { name: 'Show confirm password' }));
            expect(confirmPassword).toHaveAttribute('type', 'text');
        });

        it.each([
            ['Assign Project', 'Project template'],
            ['Award Certificate', 'Certificate course'],
            ['Pass Chapter', 'Chapter'],
        ])('names the select in the %s dialog', async (action, selectName) => {
            await renderDashboard();

            fireEvent.click(screen.getByRole('button', { name: action }));

            const dialog = await screen.findByRole('dialog');
            expect(within(dialog).getByRole('combobox', { name: selectName })).toBeInTheDocument();
        });
    });

    describe('Tests section', () => {
        const attempts = [
            {
                id: 11, status: 'submitted', quiz: { slug: 'cs-6-8', title: 'CS 6-8' }, student: { id: 1, username: 'johndoe', nickname: 'John D' },
                started_at: '2026-10-01T10:00:00Z', submitted_at: '2026-10-01T10:30:00Z', elapsed_seconds: 1800, correct: 21, total: 30, score_percent: 70,
            },
            {
                id: 12, status: 'in_progress', quiz: { slug: 'cs-9-11', title: 'CS 9-11' }, student: { id: 1, username: 'johndoe', nickname: 'John D' },
                started_at: '2026-10-02T10:00:00Z', submitted_at: null, elapsed_seconds: 60, correct: null, total: 30, score_percent: null,
            },
        ];

        const serveAttempts = (list) => {
            const base = client.get.getMockImplementation();
            client.get.mockImplementation((url, ...rest) => {
                if (url === '/api/quizzes/students/1/attempts') return Promise.resolve({ data: { data: { attempts: list } } });
                return base(url, ...rest);
            });
        };

        const renderPage = () => render(<BrowserRouter><AdminUserDashboard /></BrowserRouter>);

        it('lists the attempts with score and percent, linking each to its result', async () => {
            serveAttempts(attempts);
            renderPage();

            const table = await screen.findByRole('table', { name: 'Tests' });
            expect(within(table).getByRole('link', { name: 'CS 6-8' })).toHaveAttribute('href', '/admin/tests/results/11');
            expect(within(table).getByRole('link', { name: 'CS 9-11' })).toHaveAttribute('href', '/admin/tests/results/12');
            expect(within(table).getByText('21/30')).toBeInTheDocument();
            expect(within(table).getByText('70%')).toBeInTheDocument();
            expect(within(table).getByText('In progress')).toBeInTheDocument();
            expect(client.get).toHaveBeenCalledWith('/api/quizzes/students/1/attempts');
        });

        it('is hidden when the student has no attempts', async () => {
            serveAttempts([]);
            renderPage();

            await screen.findByText('John D');
            await waitFor(() => expect(client.get).toHaveBeenCalledWith('/api/quizzes/students/1/attempts'));
            expect(screen.queryByRole('table', { name: 'Tests' })).not.toBeInTheDocument();
        });

        it('is hidden when the request fails', async () => {
            const base = client.get.getMockImplementation();
            client.get.mockImplementation((url, ...rest) => {
                if (url === '/api/quizzes/students/1/attempts') return Promise.reject(new Error('boom'));
                return base(url, ...rest);
            });
            renderPage();

            await screen.findByText('John D');
            await waitFor(() => expect(client.get).toHaveBeenCalledWith('/api/quizzes/students/1/attempts'));
            expect(screen.queryByRole('table', { name: 'Tests' })).not.toBeInTheDocument();
        });

        it('is not requested for a parent', async () => {
            const base = client.get.getMockImplementation();
            client.get.mockImplementation((url, ...rest) => {
                if (url.includes('/api/admin/user/1') && !url.includes('connection_card')) {
                    return Promise.resolve({ data: { user: { ...mockStudent, role: 'parent' } } });
                }
                return base(url, ...rest);
            });
            renderPage();

            await screen.findByText('John D');
            expect(client.get).not.toHaveBeenCalledWith('/api/quizzes/students/1/attempts');
        });
    });

    describe('states that must not rest on colour or silence', () => {
        const renderPage = () => render(<BrowserRouter><AdminUserDashboard /></BrowserRouter>);

        it('writes On or Off on each perk', async () => {
            useUser({ has_double_duck: true });
            renderPage();

            expect(await screen.findByRole('button', { name: /2x Duck Earnings/ })).toHaveTextContent('On');
            expect(screen.getByRole('button', { name: /Custom Wallpaper/ })).toHaveTextContent('Off');
        });

        it('names the account on each link button', async () => {
            const base = client.get.getMockImplementation();
            client.get.mockImplementation((url, ...rest) => (url.includes('/api/admin/users')
                ? Promise.resolve({ data: { users: [{ id: 7, username: 'pat', nickname: 'Pat', role: 'parent' }] } })
                : base(url, ...rest)));
            renderPage();
            await screen.findByText('John D');

            fireEvent.click(screen.getByText('Account & Connections'));

            expect(await screen.findByRole('button', { name: 'Link Pat (@pat)' })).toBeInTheDocument();
        });

        it('announces the chapter pass preview', async () => {
            client.post.mockResolvedValue({ data: { status: 'success', data: { preview: { ducks_to_award: 12, challenges_to_complete: 3 } } } });
            renderPage();
            await screen.findByText('John D');
            fireEvent.click(screen.getByRole('button', { name: 'Pass Chapter' }));
            const dialog = await screen.findByRole('dialog');
            const status = within(dialog).getByRole('status');

            fireEvent.change(within(dialog).getByRole('combobox', { name: 'Chapter' }), { target: { value: 'cs1' } });
            fireEvent.click(within(dialog).getByRole('button', { name: /Preview Pass/ }));

            await waitFor(() => expect(status).toHaveTextContent('Pass will grant 12 ducks and complete 3 tasks.'));
        });

        it('says the tests failed to load and offers a retry', async () => {
            const base = client.get.getMockImplementation();
            let calls = 0;
            client.get.mockImplementation((url, ...rest) => {
                if (url !== '/api/quizzes/students/1/attempts') return base(url, ...rest);
                calls += 1;
                return calls === 1 ? Promise.reject(new Error('down')) : Promise.resolve({ data: { data: { attempts: [] } } });
            });
            renderPage();
            expect(await screen.findByText('Could not load tests.')).toBeInTheDocument();

            fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

            await waitFor(() => expect(screen.queryByText('Could not load tests.')).not.toBeInTheDocument());
            expect(calls).toBe(2);
        });
    });
});
