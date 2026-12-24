import adminCache from '../../utils/adminCache';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BrowserRouter } from 'react-router-dom';
import AdminStandardProjects from './AdminStandardProjects';
import client from '../../api/client';
import toast from 'react-hot-toast';

vi.mock('../../api/client', () => ({
    default: {
        get: vi.fn(),
        post: vi.fn(),
        put: vi.fn(),
        delete: vi.fn(),
    }
}));

vi.mock('react-hot-toast', () => ({
    default: {
        error: vi.fn(),
        success: vi.fn(),
    }
}));

import { showConfirm } from '../../utils/confirm';

vi.mock('../../utils/confirm', () => ({
    showConfirm: vi.fn()
}));

vi.mock('../../hooks/useSidebar', () => ({
    default: () => ({
        isOpen: true,
        toggleSidebar: vi.fn(),
    })
}));

describe('AdminStandardProjects', () => {
    beforeEach(() => {
        adminCache.clear();
        vi.clearAllMocks();
    });

    const renderWithRouter = (ui) => {
        return render(<BrowserRouter>{ui}</BrowserRouter>);
    };

    it('renders loading initially and fetches projects', async () => {
        client.get.mockResolvedValueOnce({
            data: { status: 'success', data: { templates: {} } }
        });

        renderWithRouter(<AdminStandardProjects />);
        
        expect(screen.getByText('Loading...')).toBeInTheDocument();
        
        await waitFor(() => {
            expect(screen.getByText('No standard projects found.')).toBeInTheDocument();
        });
    });

    it('displays fetched standard projects', async () => {
        const mockProjects = {
            1: { id: 1, name: 'Project 1', description: 'Desc 1' },
            2: { id: 2, name: 'Project 2', description: 'Desc 2', image_url: 'image.png' }
        };

        client.get.mockResolvedValueOnce({
            data: { status: 'success', data: { templates: mockProjects } }
        });

        renderWithRouter(<AdminStandardProjects />);
        
        await waitFor(() => {
            expect(screen.getByText('Project 1')).toBeInTheDocument();
        });
        expect(screen.getByText('Project 2')).toBeInTheDocument();
        expect(screen.getByText('Desc 1')).toBeInTheDocument();
    });

    it('quotes and encodes thumbnail urls so names with spaces and parentheses work', async () => {
        const mockProjects = {
            1: { id: 1, name: 'Project 1', description: 'Desc 1', image_url: 'images/projects/Tepun - Text-Based Adventure (2).jpg' },
            2: { id: 2, name: 'Project 2', description: 'Desc 2' }
        };

        client.get.mockResolvedValueOnce({
            data: { status: 'success', data: { templates: mockProjects } }
        });

        renderWithRouter(<AdminStandardProjects />);

        await waitFor(() => {
            expect(screen.getByText('Project 1')).toBeInTheDocument();
        });
        const withImage = screen.getByText('Project 1').closest('.project-card').querySelector('.project-card-header');
        expect(withImage.style.backgroundImage).toContain('Tepun%20-%20Text-Based%20Adventure%20%282%29.jpg');
        const withoutImage = screen.getByText('Project 2').closest('.project-card').querySelector('.project-card-header');
        expect(withoutImage.style.backgroundImage).toBe('none');
    });

    it('opens add modal, fills form, and submits new project', async () => {
        client.get.mockResolvedValue({
            data: { status: 'success', data: { templates: {} } }
        });

        renderWithRouter(<AdminStandardProjects />);
        
        await waitFor(() => {
            expect(screen.getByRole('button', { name: /Add Project/i })).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: /Add Project/i }));
        
        expect(screen.getByText('Project Name')).toBeInTheDocument();
        
        const nameInput = screen.getByPlaceholderText(/e.g. Text-Based Adventure/i);
        fireEvent.change(nameInput, { target: { value: 'New Template' } });

        const descInput = screen.getByPlaceholderText(/Description template.../i);
        fireEvent.change(descInput, { target: { value: 'New Desc' } });

        const conceptsInput = screen.getByPlaceholderText(/e.g. Variables/i);
        fireEvent.change(conceptsInput, { target: { value: 'Vars, Loops' } });

        const goalsInput = screen.getByPlaceholderText(/e.g. Create a branching/i);
        fireEvent.change(goalsInput, { target: { value: 'Goal 1\nGoal 2' } });

        client.post.mockResolvedValueOnce({
            data: { status: 'success', message: 'Created successfully.' }
        });

        const saveButtonsNew = screen.getAllByRole('button', { name: /Save Template/i })
            .filter(el => el.tagName === 'BUTTON');
        fireEvent.submit(saveButtonsNew[0].closest('form'));
        
        await waitFor(() => {
            expect(client.post).toHaveBeenCalledWith('/api/project-templates', expect.objectContaining({
                name: 'New Template',
                description: 'New Desc',
                concepts: ['Vars', 'Loops'],
                goals: ['Goal 1', 'Goal 2'],
                project_type: 'code'
            }));
        });
    });

    it('shows error if project name is empty', async () => {
        client.get.mockResolvedValue({
            data: { status: 'success', data: { templates: {} } }
        });

        renderWithRouter(<AdminStandardProjects />);
        await waitFor(() => {
            expect(screen.getByRole('button', { name: /Add Project/i })).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: /Add Project/i }));
        
        const saveButtonsNew = screen.getAllByRole('button', { name: /Save Template/i })
            .filter(el => el.tagName === 'BUTTON');
        fireEvent.submit(saveButtonsNew[0].closest('form'));

        expect(toast.error).toHaveBeenCalledWith('Project Name is required.');
    });

    it('opens edit modal and updates existing project', async () => {
        const mockProjects = {
            1: { id: 1, name: 'Project 1', description: 'Desc 1', concepts: ['C1'], goals: ['G1'] }
        };

        client.get.mockResolvedValue({
            data: { status: 'success', data: { templates: mockProjects } }
        });

        renderWithRouter(<AdminStandardProjects />);
        
        await waitFor(() => {
            expect(screen.getByText('Project 1')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: /^Project 1/ }));
        
        const nameInput = screen.getByPlaceholderText(/e.g. Text-Based Adventure/i);
        expect(nameInput).toHaveValue('Project 1');
        
        fireEvent.change(nameInput, { target: { value: 'Updated Project' } });

        client.put.mockResolvedValueOnce({
            data: { status: 'success', message: 'Updated successfully.' }
        });

        const saveButtons = screen.getAllByRole('button', { name: /Save Template/i })
            .filter(el => el.tagName === 'BUTTON');
        fireEvent.submit(saveButtons[0].closest('form'));
        
        await waitFor(() => {
            expect(client.put).toHaveBeenCalledWith('/api/project-templates/1', expect.objectContaining({
                name: 'Updated Project'
            }));
        });
    });

    it('offers a retry instead of the empty state when loading fails', async () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        client.get.mockRejectedValueOnce(new Error('down'));
        renderWithRouter(<AdminStandardProjects />);

        expect(await screen.findByText(/Failed to load standard projects\./)).toBeInTheDocument();
        expect(screen.queryByText('No standard projects found.')).not.toBeInTheDocument();

        client.get.mockResolvedValueOnce({
            data: { status: 'success', data: { templates: { 1: { id: 1, name: 'Project 1' } } } }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

        expect(await screen.findByText('Project 1')).toBeInTheDocument();
        consoleError.mockRestore();
    });

    it('asks before Cancel drops typed edits', async () => {
        client.get.mockResolvedValue({
            data: { status: 'success', data: { templates: { 1: { id: 1, name: 'Project 1' } } } }
        });
        renderWithRouter(<AdminStandardProjects />);
        await screen.findByText('Project 1');

        fireEvent.click(screen.getByRole('button', { name: /Add Project/i }));
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(showConfirm).not.toHaveBeenCalled();
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

        fireEvent.click(screen.getByRole('button', { name: /Add Project/i }));
        fireEvent.change(screen.getByLabelText(/Project Name/i), { target: { value: 'Draft' } });
        showConfirm.mockResolvedValueOnce(false);
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(showConfirm).toHaveBeenCalled());
        expect(screen.getByLabelText(/Project Name/i)).toHaveValue('Draft');
    });

    it('deletes a project after confirmation', async () => {
        const mockProjects = {
            1: { id: 1, name: 'Project 1', description: 'Desc 1' }
        };

        client.get.mockResolvedValue({
            data: { status: 'success', data: { templates: mockProjects } }
        });

        renderWithRouter(<AdminStandardProjects />);
        
        await waitFor(() => {
            expect(screen.getByText('Project 1')).toBeInTheDocument();
        });

        showConfirm.mockResolvedValueOnce(true);

        client.delete.mockResolvedValueOnce({
            data: { status: 'success', message: 'Deleted successfully.' }
        });

        fireEvent.click(screen.getByTitle(/Delete Project/i));

        await waitFor(() => {
            expect(showConfirm).toHaveBeenCalledWith('Are you sure you want to delete "Project 1"?', { title: 'Delete Project', destructive: true });
        });
        
        await waitFor(() => {
            expect(client.delete).toHaveBeenCalledWith('/api/project-templates/1');
        });
    });

    it('cancels deletion if not confirmed', async () => {
        const mockProjects = {
            1: { id: 1, name: 'Project 1', description: 'Desc 1' }
        };

        client.get.mockResolvedValue({
            data: { status: 'success', data: { templates: mockProjects } }
        });

        renderWithRouter(<AdminStandardProjects />);
        
        await waitFor(() => {
            expect(screen.getByText('Project 1')).toBeInTheDocument();
        });

        showConfirm.mockResolvedValueOnce(false);

        fireEvent.click(screen.getByTitle(/Delete Project/i));

        await waitFor(() => {
            expect(showConfirm).toHaveBeenCalledWith('Are you sure you want to delete "Project 1"?', { title: 'Delete Project', destructive: true });
        });
        
        expect(client.delete).not.toHaveBeenCalled();
    });

    it('closes the modal on cancel', async () => {
        client.get.mockResolvedValue({
            data: { status: 'success', data: { templates: {} } }
        });

        renderWithRouter(<AdminStandardProjects />);
        
        await waitFor(() => {
            expect(screen.getByRole('button', { name: /Add Project/i })).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: /Add Project/i }));
        expect(screen.getByPlaceholderText(/e.g. Text-Based Adventure/i)).toBeInTheDocument();
        
        const cancelButtons = screen.getAllByRole('button', { name: /Cancel/i });
        fireEvent.click(cancelButtons[0]);
        
        expect(screen.queryByPlaceholderText(/e.g. Text-Based Adventure/i)).not.toBeInTheDocument();
    });

    it('displays thumbnail preview when editing an existing project with an image', async () => {
        const mockProjects = {
            1: { id: 1, name: 'Project With Image', description: 'Desc', image_url: '/images/standard_projects/proj_1.jpg' }
        };

        client.get.mockResolvedValue({
            data: { status: 'success', data: { templates: mockProjects } }
        });

        renderWithRouter(<AdminStandardProjects />);
        
        await waitFor(() => {
            expect(screen.getByText('Project With Image')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: /^Project With Image/ }));
        
        expect(screen.getByText('Thumbnail Image')).toBeInTheDocument();
        const preview = screen.getByAltText('Upload preview');
        expect(preview).toBeInTheDocument();
        expect(preview.getAttribute('src')).toContain('proj_1.jpg');

        const directUrlInput = screen.getByLabelText(/Direct Image URL/i);
        expect(directUrlInput).toHaveValue('/images/standard_projects/proj_1.jpg');
    });

    it('removes thumbnail image when remove button is clicked', async () => {
        const mockProjects = {
            1: { id: 1, name: 'Project With Image', description: 'Desc', image_url: '/images/standard_projects/proj_1.jpg' }
        };

        client.get.mockResolvedValue({
            data: { status: 'success', data: { templates: mockProjects } }
        });

        renderWithRouter(<AdminStandardProjects />);
        
        await waitFor(() => {
            expect(screen.getByText('Project With Image')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: /^Project With Image/ }));
        
        const removeBtn = screen.getByRole('button', { name: /Remove image/i });
        fireEvent.click(removeBtn);

        expect(screen.queryByAltText('Upload preview')).not.toBeInTheDocument();
        expect(screen.getByText(/Click to upload or drag and drop/i)).toBeInTheDocument();

        const directUrlInput = screen.getByLabelText(/Direct Image URL/i);
        expect(directUrlInput).toHaveValue('');
    });

    it('uploads a new thumbnail image when a file is selected', async () => {
        client.get.mockResolvedValue({
            data: { status: 'success', data: { templates: {} } }
        });

        client.post.mockResolvedValueOnce({
            data: {
                status: 'success',
                data: {
                    new_url: '/user/project_images/uploaded-uuid.png',
                    filename: 'uploaded-uuid.png'
                }
            }
        });

        renderWithRouter(<AdminStandardProjects />);
        
        await waitFor(() => {
            expect(screen.getByRole('button', { name: /Add Project/i })).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: /Add Project/i }));

        const fileInput = document.querySelector('input[type="file"]');
        expect(fileInput).toBeInTheDocument();

        const file = new File(['mock content'], 'my_thumb.png', { type: 'image/png' });
        fireEvent.change(fileInput, { target: { files: [file] } });

        await waitFor(() => {
            expect(client.post).toHaveBeenCalledWith(
                '/api/project-templates/upload-image',
                expect.any(FormData),
                expect.objectContaining({
                    signal: expect.anything(),
                    onUploadProgress: expect.any(Function)
                })
            );
        });

        await waitFor(() => {
            const directUrlInput = screen.getByLabelText(/Direct Image URL/i);
            expect(directUrlInput).toHaveValue('/user/project_images/uploaded-uuid.png');
        });
    });

    it('initializes from admin_standard_projects cache immediately and fetches in background', async () => {
        const cached = [
            { id: 99, name: 'Cached Template', description: 'Cached Desc' }
        ];
        adminCache.set('admin_standard_projects', cached);

        client.get.mockResolvedValueOnce({
            data: {
                status: 'success',
                data: {
                    templates: {
                        100: { id: 100, name: 'Fresh Template', description: 'Fresh Desc' }
                    }
                }
            }
        });

        renderWithRouter(<AdminStandardProjects />);

        expect(screen.queryByText('Loading...')).not.toBeInTheDocument();
        expect(screen.getByText('Cached Template')).toBeInTheDocument();

        await waitFor(() => {
            expect(screen.getByText('Fresh Template')).toBeInTheDocument();
        });
        expect(adminCache.get('admin_standard_projects')).toEqual([
            { id: 100, name: 'Fresh Template', description: 'Fresh Desc' }
        ]);
    });

    it('shows the reason the server gives when a project cannot be deleted', async () => {
        client.get.mockResolvedValue({
            data: { status: 'success', data: { templates: { 1: { id: 1, name: 'Project 1', description: 'Desc 1' } } } }
        });

        renderWithRouter(<AdminStandardProjects />);
        await waitFor(() => {
            expect(screen.getByText('Project 1')).toBeInTheDocument();
        });

        showConfirm.mockResolvedValueOnce(true);
        client.delete.mockRejectedValueOnce({ response: { status: 400, data: { status: 'error', data: null, error: 'Template not found' } } });
        fireEvent.click(screen.getByTitle(/Delete Project/i));

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('Template not found');
        });
    });

    it('shows the reason the server gives when a project cannot be saved', async () => {
        client.get.mockResolvedValue({
            data: { status: 'success', data: { templates: {} } }
        });

        renderWithRouter(<AdminStandardProjects />);
        await waitFor(() => {
            expect(screen.getByRole('button', { name: /Add Project/i })).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: /Add Project/i }));
        fireEvent.change(screen.getByPlaceholderText(/e.g. Text-Based Adventure/i), { target: { value: 'New Template' } });

        client.post.mockRejectedValueOnce({ response: { status: 400, data: { status: 'error', data: null, error: 'A template with this name already exists.' } } });
        const saveButtons = screen.getAllByRole('button', { name: /Save Template/i })
            .filter(el => el.tagName === 'BUTTON');
        fireEvent.submit(saveButtons[0].closest('form'));

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('A template with this name already exists.');
        });
    });

    describe('project type', () => {
        const templates = {
            1: { id: 1, name: 'Fizz Buzz', description: 'Code one', project_type: 'code' },
            2: { id: 2, name: 'Marble Run', description: 'Model one', project_type: '3d' },
            3: { id: 3, name: 'Legacy Quiz', description: 'Saved before project types' },
        };

        const loadTemplates = async (list = templates) => {
            client.get.mockResolvedValue({ data: { status: 'success', data: { templates: list } } });
            renderWithRouter(<AdminStandardProjects />);
            await screen.findByRole('button', { name: /^Add Project/ });
        };

        const submitForm = () => {
            const save = screen.getAllByRole('button', { name: /Save Template/i }).find(el => el.tagName === 'BUTTON');
            fireEvent.submit(save.closest('form'));
        };

        it('tags only the 3D templates in the list', async () => {
            await loadTemplates();
            await screen.findByText('Marble Run');

            const card = (name) => within(screen.getByText(name).closest('.project-card'));

            expect(card('Marble Run').getByText('3D')).toBeInTheDocument();
            expect(card('Fizz Buzz').queryByText('3D')).not.toBeInTheDocument();
            expect(card('Legacy Quiz').queryByText('3D')).not.toBeInTheDocument();
        });

        it('offers both types and starts a new template as a code project', async () => {
            await loadTemplates({});

            fireEvent.click(screen.getByRole('button', { name: /Add Project/i }));

            const select = screen.getByLabelText('Project type');
            expect(select).toHaveValue('code');
            expect(within(select).getAllByRole('option').map(o => o.textContent)).toEqual(['Code project', '3D model']);
        });

        it('creates a 3D template when the type is switched to 3D model', async () => {
            await loadTemplates({});
            fireEvent.click(screen.getByRole('button', { name: /Add Project/i }));
            fireEvent.change(screen.getByPlaceholderText(/e.g. Text-Based Adventure/i), { target: { value: 'Robot Arm' } });
            fireEvent.change(screen.getByLabelText('Project type'), { target: { value: '3d' } });
            client.post.mockResolvedValueOnce({ data: { status: 'success', message: 'Created successfully.' } });

            submitForm();

            await waitFor(() => {
                expect(client.post).toHaveBeenCalledWith('/api/project-templates', expect.objectContaining({
                    name: 'Robot Arm',
                    project_type: '3d'
                }));
            });
        });

        it('fills the editor with the type of the template and sends it back on update', async () => {
            await loadTemplates();
            await screen.findByText('Marble Run');
            fireEvent.click(screen.getByRole('button', { name: /^Marble Run/ }));
            expect(screen.getByLabelText('Project type')).toHaveValue('3d');
            client.put.mockResolvedValueOnce({ data: { status: 'success', message: 'Updated successfully.' } });

            submitForm();

            await waitFor(() => {
                expect(client.put).toHaveBeenCalledWith('/api/project-templates/2', expect.objectContaining({
                    name: 'Marble Run',
                    project_type: '3d'
                }));
            });
        });

        it('changes the type of an existing template', async () => {
            await loadTemplates();
            await screen.findByText('Fizz Buzz');
            fireEvent.click(screen.getByRole('button', { name: /^Fizz Buzz/ }));
            fireEvent.change(screen.getByLabelText('Project type'), { target: { value: '3d' } });
            client.put.mockResolvedValueOnce({ data: { status: 'success', message: 'Updated successfully.' } });

            submitForm();

            await waitFor(() => {
                expect(client.put).toHaveBeenCalledWith('/api/project-templates/1', expect.objectContaining({ project_type: '3d' }));
            });
        });

        it('treats a template without a type as a code project', async () => {
            await loadTemplates();
            await screen.findByText('Legacy Quiz');
            fireEvent.click(screen.getByRole('button', { name: /^Legacy Quiz/ }));
            expect(screen.getByLabelText('Project type')).toHaveValue('code');
            client.put.mockResolvedValueOnce({ data: { status: 'success', message: 'Updated successfully.' } });

            submitForm();

            await waitFor(() => {
                expect(client.put).toHaveBeenCalledWith('/api/project-templates/3', expect.objectContaining({ project_type: 'code' }));
            });
        });

        it('starts the next new template as a code project again after editing a 3D one', async () => {
            await loadTemplates();
            await screen.findByText('Marble Run');
            fireEvent.click(screen.getByRole('button', { name: /^Marble Run/ }));
            fireEvent.click(screen.getAllByRole('button', { name: /Cancel/i })[0]);

            fireEvent.click(screen.getByRole('button', { name: /Add Project/i }));

            expect(screen.getByLabelText('Project type')).toHaveValue('code');
        });
    });

    describe('keyboard', () => {
        const twoProjects = {
            data: { status: 'success', data: { templates: {
                1: { id: 1, name: 'Project 1', description: 'Desc 1' },
                2: { id: 2, name: 'Project 2', description: 'Desc 2' },
            } } }
        };

        it('reaches each project card, then its delete button, with Tab', async () => {
            const user = userEvent.setup();
            client.get.mockResolvedValue(twoProjects);
            renderWithRouter(<AdminStandardProjects />);
            await screen.findByText('Project 1');

            await user.tab();
            expect(screen.getByRole('button', { name: /Add Project/i })).toHaveFocus();
            await user.tab();
            expect(screen.getByRole('button', { name: /^Project 1/ })).toHaveFocus();
            await user.tab();
            expect(screen.getByRole('button', { name: 'Delete project Project 1' })).toHaveFocus();
            await user.tab();
            expect(screen.getByRole('button', { name: /^Project 2/ })).toHaveFocus();
        });

        it.each([
            ['Enter', '{Enter}'],
            ['Space', ' '],
        ])('opens the edit modal for the focused card with %s', async (_label, key) => {
            const user = userEvent.setup();
            client.get.mockResolvedValue(twoProjects);
            renderWithRouter(<AdminStandardProjects />);
            await screen.findByText('Project 2');

            screen.getByRole('button', { name: /^Project 2/ }).focus();
            await user.keyboard(key);

            expect(screen.getByRole('dialog', { name: 'Edit Standard Project' })).toBeInTheDocument();
            expect(screen.getByPlaceholderText(/e.g. Text-Based Adventure/i)).toHaveValue('Project 2');
        });

        it('asks to delete, and does not open the editor, when Enter is pressed on a delete button', async () => {
            const user = userEvent.setup();
            client.get.mockResolvedValue(twoProjects);
            showConfirm.mockResolvedValueOnce(false);
            renderWithRouter(<AdminStandardProjects />);
            await screen.findByText('Project 1');

            screen.getByRole('button', { name: 'Delete project Project 1' }).focus();
            await user.keyboard('{Enter}');

            await waitFor(() => expect(showConfirm).toHaveBeenCalledTimes(1));
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });

        it('puts focus back on the card when the editor is closed with Escape', async () => {
            const user = userEvent.setup();
            client.get.mockResolvedValue(twoProjects);
            renderWithRouter(<AdminStandardProjects />);
            await screen.findByText('Project 1');
            const card = screen.getByRole('button', { name: /^Project 1/ });

            card.focus();
            await user.keyboard('{Enter}');
            expect(screen.getByRole('dialog')).toBeInTheDocument();
            await user.keyboard('{Escape}');

            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(card).toHaveFocus();
        });
        it('displays icon badge on project card and saves edited icon_url', async () => {
            const projectWithIcon = {
                data: {
                    status: 'success',
                    data: {
                        templates: {
                            1: { id: 1, name: 'Project Icon Test', description: 'Desc', icon_url: '/static/icons/test_icon.svg' }
                        }
                    }
                }
            };
            client.get.mockResolvedValue(projectWithIcon);
            client.put.mockResolvedValueOnce({
                data: { status: 'success', message: 'Updated successfully.' }
            });

            renderWithRouter(<AdminStandardProjects />);
            await screen.findByText('Project Icon Test');

            const badge = document.querySelector('.project-card-icon-badge img');
            expect(badge).toBeInTheDocument();
            expect(badge.getAttribute('src')).toContain('/static/icons/test_icon.svg');

            fireEvent.click(screen.getByRole('button', { name: /^Project Icon Test/ }));
            expect(screen.getByRole('dialog', { name: 'Edit Standard Project' })).toBeInTheDocument();

            const directIconUrlInput = screen.getByLabelText(/Direct Icon URL/i);
            expect(directIconUrlInput).toHaveValue('/static/icons/test_icon.svg');

            fireEvent.change(directIconUrlInput, { target: { value: '/static/icons/new_icon.svg' } });

            const saveBtn = screen.getByRole('button', { name: /Save Template/i });
            fireEvent.submit(saveBtn.closest('form'));

            await waitFor(() => {
                expect(client.put).toHaveBeenCalledWith(
                    '/api/project-templates/1',
                    expect.objectContaining({
                        icon_url: '/static/icons/new_icon.svg'
                    })
                );
            });
        });
    });

    describe('while saving or deleting', () => {
        const serve = (...lists) => {
            lists.forEach((list) => client.get.mockResolvedValueOnce({ data: { data: { templates: list } } }));
        };
        const one = { id: 1, name: 'One' };
        const two = { id: 2, name: 'Two' };

        it('keeps the form open when it is dismissed during a save', async () => {
            serve({ 1: one });
            client.put.mockReturnValueOnce(new Promise(() => {}));
            renderWithRouter(<AdminStandardProjects />);
            fireEvent.click(await screen.findByRole('button', { name: /^One/ }));
            fireEvent.submit(screen.getByRole('button', { name: /Save Template/ }).closest('form'));

            fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));

            expect(screen.getByRole('dialog')).toBeInTheDocument();
        });

        it('keeps the grid and moves focus to the next card after a delete', async () => {
            serve({ 1: one, 2: two }, { 2: two });
            showConfirm.mockResolvedValue(true);
            client.delete.mockResolvedValueOnce({ data: { status: 'success' } });
            renderWithRouter(<AdminStandardProjects />);
            const remove = await screen.findByRole('button', { name: 'Delete project One' });
            remove.focus();

            fireEvent.click(remove);

            await waitFor(() => expect(screen.getByRole('button', { name: /^Two/ })).toHaveFocus());
            expect(screen.queryByText('Loading...')).not.toBeInTheDocument();
            expect(screen.queryByText('One')).not.toBeInTheDocument();
        });
    });
});
