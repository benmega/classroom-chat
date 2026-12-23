import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BrowserRouter } from 'react-router-dom';
import ProjectInfo from './ProjectInfo';
import client from '../../api/client';
import toast from 'react-hot-toast';
import useAuthStore from '../../store/useAuthStore';

vi.mock('../../api/client', () => ({
    default: {
        get: vi.fn(),
        post: vi.fn(),
    }
}));

vi.mock('react-hot-toast', () => ({
    default: {
        error: vi.fn(),
        success: vi.fn(),
    }
}));

vi.mock('../../store/useAuthStore', () => ({
    default: vi.fn(),
}));

const mockNavigate = vi.fn();
let mockLocationKey;
vi.mock('react-router-dom', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        useNavigate: () => mockNavigate,
        useParams: () => ({ projectId: '1' }),
        useLocation: () => ({ state: null, key: mockLocationKey }),
        Link: ({ children, to, ...props }) => <a href={to} {...props}>{children}</a>,
    };
});

describe('ProjectInfo', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockLocationKey = undefined;
        useAuthStore.mockReturnValue({
            user: { id: 10, username: 'student' }
        });
    });

    const renderWithRouter = (ui) => {
        return render(<BrowserRouter>{ui}</BrowserRouter>);
    };

    it('shows loading state initially', () => {
        // Mock promises that don't resolve immediately to test loading state
        client.get.mockImplementation(() => new Promise(() => {}));
        renderWithRouter(<ProjectInfo />);
        expect(screen.getByText('Loading project details...')).toBeInTheDocument();
    });

    it('fetches project template if not provided in state', async () => {
        client.get.mockImplementation((url) => {
            if (url === '/api/project-templates') {
                return Promise.resolve({
                    data: { data: { templates: { '1': { id: '1', name: 'Test Project', description: 'Test Description' } } } }
                });
            }
            if (url === '/user/profile') {
                return Promise.resolve({
                    data: { data: { target: { projects: [] } } }
                });
            }
            return Promise.resolve({ data: {} });
        });

        renderWithRouter(<ProjectInfo />);

        await waitFor(() => {
            expect(screen.getByText('Test Project')).toBeInTheDocument();
        });
        expect(screen.getByText('Test Description')).toBeInTheDocument();
    });

    it('quotes and encodes the cover image url so names with spaces and parentheses work', async () => {
        client.get.mockImplementation((url) => {
            if (url === '/api/project-templates') {
                return Promise.resolve({
                    data: { data: { templates: { '1': { id: '1', name: 'Test Project', image_url: 'images/projects/Tepun - Text-Based Adventure (2).jpg' } } } }
                });
            }
            if (url === '/user/profile') {
                return Promise.resolve({
                    data: { data: { target: { projects: [] } } }
                });
            }
            return Promise.resolve({ data: {} });
        });

        const { container } = renderWithRouter(<ProjectInfo />);

        await waitFor(() => {
            expect(screen.getByText('Test Project')).toBeInTheDocument();
        });
        const cover = container.querySelector('.project-header-cover-img');
        expect(cover.style.backgroundImage).toContain('Tepun%20-%20Text-Based%20Adventure%20%282%29.jpg');
    });

    it('handles error if project template not found', async () => {
        client.get.mockImplementation((url) => {
            if (url === '/api/project-templates') {
                return Promise.resolve({
                    data: { data: { templates: {} } }
                });
            }
            return Promise.resolve({ data: {} });
        });

        renderWithRouter(<ProjectInfo />);

        await waitFor(() => {
            expect(screen.getByText('Project template not found.')).toBeInTheDocument();
        });
    });

    it('shows "Manage Project" link if already assigned', async () => {
        client.get.mockImplementation((url) => {
            if (url === '/api/project-templates') {
                return Promise.resolve({
                    data: { data: { templates: { '1': { id: '1', name: 'Test Project' } } } }
                });
            }
            if (url === '/user/profile') {
                return Promise.resolve({
                    data: { data: { target: { projects: [{ id: '99', name: 'Test Project' }] } } }
                });
            }
            return Promise.resolve({ data: {} });
        });

        renderWithRouter(<ProjectInfo />);

        await waitFor(() => {
            expect(screen.getByText('Manage Project')).toBeInTheDocument();
        });
        
        const link = screen.getByText('Manage Project');
        expect(link.getAttribute('href')).toBe('/project/edit/99');
    });

    it('allows assigning a project to the user', async () => {
        client.get.mockImplementation((url) => {
            if (url === '/api/project-templates') {
                return Promise.resolve({
                    data: { data: { templates: { '1': { id: '1', name: 'Test Project', description: 'Desc' } } } }
                });
            }
            if (url === '/user/profile') {
                return Promise.resolve({
                    data: { data: { target: { projects: [] } } }
                });
            }
            return Promise.resolve({ data: {} });
        });

        renderWithRouter(<ProjectInfo />);

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /Assign to me/i })).toBeInTheDocument();
        });

        client.post.mockResolvedValueOnce({
            data: { status: 'success' }
        });

        const assignBtn = screen.getByRole('button', { name: /Assign to me/i });
        fireEvent.click(assignBtn);

        await waitFor(() => {
            expect(client.post).toHaveBeenCalledWith('/user/project/new', expect.any(FormData));
        });
        
    });

    it('handles assignment error', async () => {
        client.get.mockImplementation((url) => {
            if (url === '/api/project-templates') {
                return Promise.resolve({
                    data: { data: { templates: { '1': { id: '1', name: 'Test Project' } } } }
                });
            }
            if (url === '/user/profile') {
                return Promise.resolve({
                    data: { data: { target: { projects: [] } } }
                });
            }
            return Promise.resolve({ data: {} });
        });

        renderWithRouter(<ProjectInfo />);

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /Assign to me/i })).toBeInTheDocument();
        });

        client.post.mockResolvedValueOnce({
            data: { status: 'error', error: 'Assignment failed' }
        });

        const assignBtn = screen.getByRole('button', { name: /Assign to me/i });
        fireEvent.click(assignBtn);

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('Assignment failed');
        });
    });

    it('navigates back when clicking back button', async () => {
        client.get.mockImplementation((url) => {
            if (url === '/api/project-templates') {
                return Promise.resolve({
                    data: { data: { templates: { '1': { id: '1', name: 'Test Project' } } } }
                });
            }
            if (url === '/user/profile') {
                return Promise.resolve({
                    data: { data: { target: { projects: [] } } }
                });
            }
            return Promise.resolve({ data: {} });
        });

        renderWithRouter(<ProjectInfo />);

        await waitFor(() => {
            expect(screen.getByText('Back to Map')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByText('Back to Map'));
        expect(mockNavigate).toHaveBeenCalledWith(-1);
    });

    const templateAndProfile = (projects = []) => {
        client.get.mockImplementation((url) => {
            if (url === '/api/project-templates') {
                return Promise.resolve({
                    data: { data: { templates: { '1': { id: '1', name: 'Test Project' } } } }
                });
            }
            if (url === '/user/profile') {
                return Promise.resolve({ data: { data: { target: { projects } } } });
            }
            return Promise.resolve({ data: {} });
        });
    };

    it('goes to the student progress map when the page was opened directly', async () => {
        mockLocationKey = 'default';
        useAuthStore.mockReturnValue({ user: { id: 10, role: 'student', slug: 'abc' } });
        templateAndProfile();
        renderWithRouter(<ProjectInfo />);

        fireEvent.click(await screen.findByText('Back to Map'));
        expect(mockNavigate).toHaveBeenCalledWith('/course-progress/abc', { replace: true });
    });

    it.each(['observer', 'parent'])('offers no Assign to me to a %s', async (role) => {
        useAuthStore.mockReturnValue({ user: { id: 10, role } });
        templateAndProfile();
        renderWithRouter(<ProjectInfo />);

        await screen.findByText('Test Project');
        expect(screen.queryByRole('button', { name: /Assign to me/i })).not.toBeInTheDocument();
    });

    it('shows Manage Project from the create response when the profile reload fails', async () => {
        templateAndProfile();
        renderWithRouter(<ProjectInfo />);
        const assign = await screen.findByRole('button', { name: /Assign to me/i });

        client.get.mockRejectedValue(new Error('offline'));
        client.post.mockResolvedValueOnce({ data: { status: 'success', data: { project_id: 77 } } });
        fireEvent.click(assign);

        const link = await screen.findByText('Manage Project');
        expect(link.getAttribute('href')).toBe('/project/edit/77');
        expect(toast.error).not.toHaveBeenCalled();
    });

    it('shows the message of a failed assignment request, whichever field the route uses', async () => {
        client.get.mockImplementation((url) => {
            if (url === '/api/project-templates') {
                return Promise.resolve({
                    data: { data: { templates: { '1': { id: '1', name: 'Test Project' } } } }
                });
            }
            if (url === '/user/profile') {
                return Promise.resolve({
                    data: { data: { target: { projects: [] } } }
                });
            }
            return Promise.resolve({ data: {} });
        });

        renderWithRouter(<ProjectInfo />);

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /Assign to me/i })).toBeInTheDocument();
        });

        client.post.mockRejectedValueOnce({ response: { data: { success: false, message: 'You already have this project.' } } });
        fireEvent.click(screen.getByRole('button', { name: /Assign to me/i }));

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('You already have this project.');
        });
    });

    it('sends the template id and project_type when assigning', async () => {
        client.get.mockImplementation((url) => {
            if (url === '/api/project-templates') {
                return Promise.resolve({
                    data: { data: { templates: { 'Test Project': { id: 1, name: 'Test Project', description: 'Desc', project_type: '3d' } } } }
                });
            }
            if (url === '/user/profile') {
                return Promise.resolve({ data: { data: { target: { projects: [] } } } });
            }
            return Promise.resolve({ data: {} });
        });
        client.post.mockResolvedValueOnce({ data: { status: 'success' } });

        renderWithRouter(<ProjectInfo />);
        fireEvent.click(await screen.findByRole('button', { name: /Assign to me/i }));

        await waitFor(() => expect(client.post).toHaveBeenCalled());
        const [url, body] = client.post.mock.calls[0];
        expect(url).toBe('/user/project/new');
        expect(body.get('template_id')).toBe('1');
        expect(body.get('name')).toBe('Test Project');
        expect(body.get('project_type')).toBe('3d');
    });

    it('recognises a renamed project through template_id', async () => {
        client.get.mockImplementation((url) => {
            if (url === '/api/project-templates') {
                return Promise.resolve({
                    data: { data: { templates: { 'Test Project': { id: 1, name: 'Test Project' } } } }
                });
            }
            if (url === '/user/profile') {
                return Promise.resolve({
                    data: { data: { target: { projects: [
                        { id: '98', name: 'Test Project', template_id: 2 },
                        { id: '99', name: 'My own name', template_id: 1 },
                    ] } } }
                });
            }
            return Promise.resolve({ data: {} });
        });

        renderWithRouter(<ProjectInfo />);

        const link = await screen.findByText('Manage Project');
        expect(link.getAttribute('href')).toBe('/project/edit/99');
    });

    it('assigns once when Assign to me is clicked twice in the same tick', async () => {
        client.get.mockImplementation((url) => {
            if (url === '/api/project-templates') {
                return Promise.resolve({
                    data: { data: { templates: { '1': { id: '1', name: 'Test Project', description: 'Desc' } } } }
                });
            }
            if (url === '/user/profile') {
                return Promise.resolve({ data: { data: { target: { projects: [] } } } });
            }
            return Promise.resolve({ data: {} });
        });
        let resolvePost;
        client.post.mockReturnValueOnce(new Promise((resolve) => { resolvePost = resolve; }));

        renderWithRouter(<ProjectInfo />);
        const assignBtn = await screen.findByRole('button', { name: /Assign to me/i });

        await act(async () => {
            fireEvent.click(assignBtn);
            fireEvent.click(assignBtn);
        });
        await act(async () => { resolvePost({ data: { status: 'success' } }); });

        expect(client.post).toHaveBeenCalledTimes(1);
    });

    it('leaves out the learning goals and concepts a template does not have', async () => {
        const serveTemplate = (extra) => client.get.mockImplementation((url) => Promise.resolve(
            url === '/api/project-templates'
                ? { data: { data: { templates: { '1': { id: '1', name: 'Test Project', ...extra } } } } }
                : { data: { data: { target: { projects: [] } } } }
        ));
        serveTemplate({ goals: [], concepts: [] });
        const { unmount } = renderWithRouter(<ProjectInfo />);
        await screen.findByText('Test Project');
        expect(screen.queryByText('What You Will Learn')).not.toBeInTheDocument();
        expect(screen.queryByText('Concepts Covered')).not.toBeInTheDocument();
        unmount();

        serveTemplate({ goals: ['Use a loop'], concepts: ['Loops'] });
        renderWithRouter(<ProjectInfo />);
        expect(await screen.findByText('Use a loop')).toBeInTheDocument();
        expect(screen.getByText('Concepts Covered')).toBeInTheDocument();
    });
});
