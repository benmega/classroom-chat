import adminCache from '../../utils/adminCache';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BrowserRouter } from 'react-router-dom';
import Classes from './Classes';
import client from '../../api/client';
import toast from 'react-hot-toast';

vi.mock('../../api/client', () => ({
    default: {
        get: vi.fn(),
        post: vi.fn(),
        delete: vi.fn(),
    }
}));

vi.mock('../../hooks/useSidebar', () => ({
    default: () => ({
        isOpen: true,
        toggleSidebar: vi.fn(),
    })
}));

vi.mock('react-hot-toast', () => ({
    default: {
        success: vi.fn(),
        error: vi.fn(),
    }
}));

import { showConfirm } from '../../utils/confirm';

vi.mock('../../utils/confirm', () => ({
    showConfirm: vi.fn()
}));

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        useNavigate: () => mockNavigate,
    };
});

describe('Classes Admin Page', () => {
    beforeEach(() => {
        adminCache.clear();
        vi.clearAllMocks();
        localStorage.clear();
    });

    const renderWithRouter = (ui) => {
        return render(<BrowserRouter>{ui}</BrowserRouter>);
    };

    it('renders skeleton initially and fetches classrooms', async () => {
        client.get.mockResolvedValueOnce({
            data: { classrooms: [] }
        });

        renderWithRouter(<Classes />);
        expect(screen.getByTestId("admin-classes-page")).toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent(/Loading classes/);
        await waitFor(() => {
            expect(screen.getByText('Classroom Directory')).toBeInTheDocument();
        });
        expect(client.get).toHaveBeenCalledWith('/api/admin/classrooms');
    });

    it('displays fetched classrooms and statistics correctly', async () => {
        const mockClassrooms = [
            { id: 'c1', name: 'Math 101', language: 'English', student_count: 20 },
            { id: 'c2', name: 'Science', language: 'Spanish', student_count: 15 }
        ];

        client.get.mockResolvedValueOnce({
            data: { classrooms: mockClassrooms }
        });

        renderWithRouter(<Classes />);
        
        await waitFor(() => {
            expect(screen.getByText('Math 101')).toBeInTheDocument();
        });
        
        expect(screen.getByText('Science')).toBeInTheDocument();
    });

    it('handles fetch error and shows toast message', async () => {
        client.get.mockRejectedValueOnce(new Error('Network Error'));

        renderWithRouter(<Classes />);

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('Failed to load classrooms list.');
        });
    });

    it('shows a retry instead of the empty state when the load fails', async () => {
        client.get.mockRejectedValueOnce(new Error('Network Error'));
        client.get.mockResolvedValueOnce({ data: { classrooms: [{ id: 'c1', name: 'Math 101', language: 'English', student_count: 20 }] } });

        renderWithRouter(<Classes />);

        fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));

        expect(screen.queryByText('No classrooms found.')).not.toBeInTheDocument();
        await waitFor(() => expect(screen.getByText('Math 101')).toBeInTheDocument());
        expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    });

    it('shows empty state when no classrooms exist', async () => {
        client.get.mockResolvedValueOnce({
            data: { classrooms: [] }
        });

        renderWithRouter(<Classes />);

        await waitFor(() => {
            expect(screen.getByText('No classrooms found.')).toBeInTheDocument();
        });

        expect(screen.queryByPlaceholderText(/search/i)).not.toBeInTheDocument();
    });

    it('navigates to class details on row click', async () => {
        const mockClassrooms = [
            { id: 'c1', name: 'Math 101', language: 'English', student_count: 20 }
        ];

        client.get.mockResolvedValueOnce({
            data: { classrooms: mockClassrooms }
        });

        renderWithRouter(<Classes />);
        
        await waitFor(() => {
            expect(screen.getByText('Math 101')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByText('Math 101').closest('.class-card'));
        expect(mockNavigate).toHaveBeenCalledWith('/admin/classes/c1');
    });

    it('navigates to class details when clicking anywhere on the card body', async () => {
        const mockClassrooms = [
            { id: 'c1', name: 'Math 101', language: 'English', student_count: 20 }
        ];

        client.get.mockResolvedValueOnce({
            data: { classrooms: mockClassrooms }
        });

        renderWithRouter(<Classes />);
        
        await waitFor(() => {
            expect(screen.getByText('20')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByText('20'));
        expect(mockNavigate).toHaveBeenCalledWith('/admin/classes/c1');
    });


    describe('with one classroom', () => {
        const mathOnly = () => {
            client.get.mockResolvedValue({
                data: { classrooms: [{ id: 'c1', name: 'Math 101', language: 'English', student_count: 20 }] }
            });
            renderWithRouter(<Classes />);
            return screen.findByText('Math 101');
        };
        const clickDelete = () => {
            fireEvent.click(screen.getByTestId('kebab-trigger'));
            fireEvent.click(screen.getByText(/Delete Class/i));
        };

        it('opens and closes the create modal', async () => {
            await mathOnly();

            fireEvent.click(screen.getByText(/Add Classroom/i));
            expect(await screen.findByTestId('modal-overlay')).toBeInTheDocument();

            fireEvent.click(screen.getByLabelText('Close modal'));
            expect(screen.queryByTestId('modal-overlay')).not.toBeInTheDocument();
        });

        it('creates a classroom and reloads the list', async () => {
            await mathOnly();
            client.post.mockResolvedValueOnce({ data: { success: true } });
            const loads = client.get.mock.calls.length;
            client.get.mockResolvedValue({ data: { classrooms: [{ id: 'c2', name: 'Science', language: 'Python', student_count: 0 }] } });

            fireEvent.click(screen.getByText(/Add Classroom/i));
            fireEvent.change(await screen.findByLabelText('Classroom ID (Unique Identifier)'), { target: { value: 'sci' } });
            fireEvent.change(screen.getByLabelText('Classroom Name'), { target: { value: 'Science' } });
            fireEvent.submit(screen.getByRole('button', { name: 'Create Classroom' }).closest('form'));

            await waitFor(() => expect(client.post).toHaveBeenCalledWith('/api/admin/crud/classroom', { id: 'sci', name: 'Science', language: 'Python' }));
            await waitFor(() => expect(client.get.mock.calls.length).toBe(loads + 1));
            expect(await screen.findByText('Science')).toBeInTheDocument();
            expect(screen.queryByText('Math 101')).not.toBeInTheDocument();
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });

        it('deletes a classroom after confirmation and reloads the list', async () => {
            await mathOnly();
            showConfirm.mockResolvedValue(true);
            client.delete.mockResolvedValueOnce({ data: { success: true, message: 'Classroom deleted' } });
            client.get.mockResolvedValue({ data: { classrooms: [] } });

            clickDelete();

            await waitFor(() => expect(client.delete).toHaveBeenCalledWith('/api/admin/classrooms/c1'));
            expect(showConfirm).toHaveBeenCalledWith(expect.stringContaining('Math 101'), expect.objectContaining({ destructive: true }));
            await waitFor(() => expect(screen.queryByText('Math 101')).not.toBeInTheDocument());
            expect(toast.success).toHaveBeenCalledWith('Classroom deleted');
        });

        it('deletes nothing when the confirmation is declined', async () => {
            await mathOnly();
            showConfirm.mockResolvedValue(false);
            const loads = client.get.mock.calls.length;

            clickDelete();

            await waitFor(() => expect(showConfirm).toHaveBeenCalled());
            expect(client.delete).not.toHaveBeenCalled();
            expect(client.get.mock.calls.length).toBe(loads);
            expect(screen.getByText('Math 101')).toBeInTheDocument();
        });
    });

    it('loads classrooms in order preserved in localStorage', async () => {
        localStorage.setItem('admin_classes_order', JSON.stringify(['c2', 'c1']));
        const mockClassrooms = [
            { id: 'c1', name: 'Math 101', language: 'English', student_count: 20 },
            { id: 'c2', name: 'Science', language: 'Spanish', student_count: 15 }
        ];

        client.get.mockResolvedValueOnce({
            data: { classrooms: mockClassrooms }
        });

        renderWithRouter(<Classes />);

        await waitFor(() => {
            expect(screen.getByText('Science')).toBeInTheDocument();
        });

        const links = screen.getAllByRole('link', { name: /Manage classroom/i });
        expect(links[0]).toHaveTextContent('Science');
        expect(links[1]).toHaveTextContent('Math 101');
    });

    it('supports drag and drop reordering and updates localStorage', async () => {
        const mockClassrooms = [
            { id: 'c1', name: 'Math 101', language: 'English', student_count: 20 },
            { id: 'c2', name: 'Science', language: 'Spanish', student_count: 15 }
        ];

        client.get.mockResolvedValueOnce({
            data: { classrooms: mockClassrooms }
        });

        renderWithRouter(<Classes />);

        await waitFor(() => {
            expect(screen.getByText('Math 101')).toBeInTheDocument();
        });

        const cards = document.querySelectorAll('.class-card');
        expect(cards.length).toBe(2);

        fireEvent.dragStart(cards[0]);
        fireEvent.dragEnter(cards[1]);
        fireEvent.dragOver(cards[1]);
        fireEvent.drop(cards[1]);
        fireEvent.dragEnd(cards[0]);

        await waitFor(() => {
            const reorderedLinks = screen.getAllByRole('link', { name: /Manage classroom/i });
            expect(reorderedLinks[0]).toHaveTextContent('Science');
            expect(reorderedLinks[1]).toHaveTextContent('Math 101');
        });

        expect(JSON.parse(localStorage.getItem('admin_classes_order'))).toEqual(['c2', 'c1']);
    });

    it('keeps the order and saves nothing when a drag is cancelled', async () => {
        client.get.mockResolvedValueOnce({
            data: { classrooms: [
                { id: 'c1', name: 'Math 101', language: 'English', student_count: 20 },
                { id: 'c2', name: 'Science', language: 'Spanish', student_count: 15 }
            ] }
        });

        renderWithRouter(<Classes />);
        await waitFor(() => expect(screen.getByText('Math 101')).toBeInTheDocument());

        const cards = document.querySelectorAll('.class-card');
        fireEvent.dragStart(cards[0]);
        fireEvent.dragEnter(cards[1]);
        fireEvent.dragOver(cards[1]);
        fireEvent.dragEnd(cards[0]);

        const links = screen.getAllByRole('link', { name: /Manage classroom/i });
        expect(links[0]).toHaveTextContent('Math 101');
        expect(localStorage.getItem('admin_classes_order')).toBeNull();
    });

    it('supports keyboard reordering via drag handle arrow keys', async () => {
        const mockClassrooms = [
            { id: 'c1', name: 'Math 101', language: 'English', student_count: 20 },
            { id: 'c2', name: 'Science', language: 'Spanish', student_count: 15 }
        ];

        client.get.mockResolvedValueOnce({
            data: { classrooms: mockClassrooms }
        });

        renderWithRouter(<Classes />);

        await waitFor(() => {
            expect(screen.getByText('Math 101')).toBeInTheDocument();
        });

        const dragHandles = screen.getAllByTestId('class-card-drag-handle');
        expect(dragHandles.length).toBe(2);

        fireEvent.keyDown(dragHandles[0], { key: 'ArrowRight' });

        await waitFor(() => {
            const reorderedLinks = screen.getAllByRole('link', { name: /Manage classroom/i });
            expect(reorderedLinks[0]).toHaveTextContent('Science');
            expect(reorderedLinks[1]).toHaveTextContent('Math 101');
        });

        expect(JSON.parse(localStorage.getItem('admin_classes_order'))).toEqual(['c2', 'c1']);

        const updatedHandles = screen.getAllByTestId('class-card-drag-handle');
        fireEvent.keyDown(updatedHandles[1], { key: 'ArrowLeft' });

        await waitFor(() => {
            const reorderedLinks = screen.getAllByRole('link', { name: /Manage classroom/i });
            expect(reorderedLinks[0]).toHaveTextContent('Math 101');
            expect(reorderedLinks[1]).toHaveTextContent('Science');
        });

        expect(JSON.parse(localStorage.getItem('admin_classes_order'))).toEqual(['c1', 'c2']);
    });

    it('does not trigger card navigation while dragging', async () => {
        const mockClassrooms = [
            { id: 'c1', name: 'Math 101', language: 'English', student_count: 20 },
            { id: 'c2', name: 'Science', language: 'Spanish', student_count: 15 }
        ];

        client.get.mockResolvedValueOnce({
            data: { classrooms: mockClassrooms }
        });

        renderWithRouter(<Classes />);

        await waitFor(() => {
            expect(screen.getByText('Math 101')).toBeInTheDocument();
        });

        const cards = document.querySelectorAll('.class-card');

        fireEvent.dragStart(cards[0]);
        fireEvent.click(cards[0]);

        expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('initializes from admin_classes cache immediately and fetches in background', async () => {
        const cachedClassrooms = [
            { id: 'c_cached', name: 'Cached Classroom', language: 'Python', student_count: 5 }
        ];
        adminCache.set('admin_classes', cachedClassrooms);

        const freshClassrooms = [
            { id: 'c_fresh', name: 'Fresh Classroom', language: 'Python', student_count: 12 }
        ];
        client.get.mockResolvedValueOnce({
            data: { classrooms: freshClassrooms }
        });

        renderWithRouter(<Classes />);

        expect(screen.getByText('Cached Classroom')).toBeInTheDocument();

        await waitFor(() => {
            expect(screen.getByText('Fresh Classroom')).toBeInTheDocument();
        });
        expect(adminCache.get('admin_classes')).toEqual(freshClassrooms);
    });

    it('shows the reason the server gives when a classroom cannot be deleted', async () => {
        client.get.mockResolvedValue({
            data: { classrooms: [{ id: 'c1', name: 'Math 101', language: 'English', student_count: 20 }] }
        });

        renderWithRouter(<Classes />);
        await waitFor(() => {
            expect(screen.getByText('Math 101')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByTestId('kebab-trigger'));
        showConfirm.mockResolvedValue(true);
        // The route is wrapped by @api_response, which answers a failure with a string `error`.
        client.delete.mockRejectedValueOnce({
            response: { status: 403, data: { status: 'error', data: null, error: 'Classroom still has students' } }
        });
        fireEvent.click(screen.getByText(/Delete Class/i));

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('Classroom still has students');
        });
    });

    describe('Create Classroom dialog keyboard behaviour', () => {
        const openDialog = async (user) => {
            client.get.mockResolvedValue({
                data: { classrooms: [{ id: 'c1', name: 'Math 101', language: 'English', student_count: 20 }] }
            });
            renderWithRouter(<Classes />);
            await screen.findByText('Math 101');
            const opener = screen.getByRole('button', { name: 'Add new classroom' });
            await user.click(opener);
            await screen.findByRole('dialog', { name: 'Create New Classroom' });
            return opener;
        };

        it('puts focus on the first field when it opens', async () => {
            await openDialog(userEvent.setup());

            expect(screen.getByLabelText('Classroom ID (Unique Identifier)')).toHaveFocus();
        });

        it('closes on Escape and returns focus to the Add Classroom button', async () => {
            const user = userEvent.setup();
            const opener = await openDialog(user);

            await user.keyboard('{Escape}');

            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(opener).toHaveFocus();
        });

        it('keeps Tab and Shift+Tab inside the dialog', async () => {
            const user = userEvent.setup();
            await openDialog(user);
            const close = screen.getByRole('button', { name: 'Close modal' });
            const create = screen.getByRole('button', { name: 'Create Classroom' });

            create.focus();
            await user.tab();
            expect(close).toHaveFocus();
            await user.tab({ shift: true });
            expect(create).toHaveFocus();
        });

        it('still closes with the close button and Cancel', async () => {
            const user = userEvent.setup();
            await openDialog(user);

            await user.click(screen.getByRole('button', { name: 'Close modal' }));
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: 'Add new classroom' }));
            await user.click(screen.getByRole('button', { name: 'Cancel' }));
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });
    });

    describe('classroom IDs in addresses', () => {
        it('refuses a new ID that would break the class page address', async () => {
            client.get.mockResolvedValue({ data: { classrooms: [] } });
            renderWithRouter(<Classes />);
            fireEvent.click(await screen.findByRole('button', { name: 'Add new classroom' }));
            fireEvent.change(screen.getByLabelText(/Classroom ID/), { target: { value: 'PY#1' } });
            fireEvent.change(screen.getByLabelText('Classroom Name'), { target: { value: 'Python' } });

            fireEvent.submit(screen.getByLabelText(/Classroom ID/).closest('form'));

            expect(toast.error).toHaveBeenCalledWith('Classroom ID: letters, numbers, _ and - only.');
            expect(client.post).not.toHaveBeenCalled();
        });

        it('encodes an existing ID in the links to it', async () => {
            client.get.mockResolvedValue({ data: { classrooms: [{ id: 'PY#1', name: 'Python', language: 'Python' }] } });
            renderWithRouter(<Classes />);

            const link = await screen.findByRole('link', { name: 'Manage classroom Python' });

            expect(link).toHaveAttribute('href', '/admin/classes/PY%231');
        });
    });
});
