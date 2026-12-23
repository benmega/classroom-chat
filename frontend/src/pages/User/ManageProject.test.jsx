import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ManageProject from './ManageProject';
import useAuthStore from '../../store/useAuthStore';
import { server } from '../../test/mocks/server';
import { http, HttpResponse } from 'msw';
import toast from 'react-hot-toast';

import { showConfirm } from '../../utils/confirm';

vi.mock('react-hot-toast', () => ({
    default: {
        success: vi.fn(),
        error: vi.fn(),
    }
}));

vi.mock('../../utils/confirm', () => ({
    showConfirm: vi.fn()
}));

window.URL.createObjectURL = vi.fn(() => 'blob:mock-url');

const ProfilePage = () => <div data-testid="profile-page">Profile Page</div>;

const renderCreatePage = async () => {
    render(
        <MemoryRouter initialEntries={['/manage-project']}>
            <ManageProject />
        </MemoryRouter>
    );
    await screen.findByLabelText('Project Name');
};

describe('ManageProject', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        
        useAuthStore.setState({
            user: {
                username: 'testuser',
                role: 'student',
            },
            checkAuth: vi.fn(),
            isAuthenticated: true,
            isChecking: false
        });

        server.use(
            http.get('*/api/project-templates', () => {
                return HttpResponse.json({ data: { templates: { 'Template A': {}, 'Template B': {} } } });
            })
        );
    });

    it('renders create mode and tabs correctly', async () => {
        render(
            <MemoryRouter initialEntries={['/manage-project']}>
                <ManageProject />
            </MemoryRouter>
        );

        expect(await screen.findByText('1. Core Info')).toBeInTheDocument();
        expect(screen.getByPlaceholderText(/What is this project about\? What did you learn\?/i)).toBeInTheDocument();
        
        expect(screen.getByRole('button', { name: /Next/i })).toBeInTheDocument();
    });

    it('renders edit mode when project is passed in route params', async () => {
        server.use(
            http.get('*/user/project/edit/1', async () => {
                return HttpResponse.json({ status: 'success', data: { project: { id: 1, name: 'My Cool Game', description: 'A game I built', image_url: 'cover.jpg' } } });
            })
        );

        render(
            <MemoryRouter initialEntries={['/manage-project/1']}>
                <Routes>
                    <Route path="/manage-project/:projectId" element={<ManageProject />} />
                </Routes>
            </MemoryRouter>
        );

        expect(await screen.findByText('1. Core Info')).toBeInTheDocument();
        expect(screen.getByDisplayValue('My Cool Game')).toBeInTheDocument();
        expect(screen.getByDisplayValue('A game I built')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Delete Project/i })).toBeInTheDocument();
    });

    it('renders code snippet and teacher comment in preview', async () => {
        server.use(
            http.get('*/user/project/edit/1', async () => {
                return HttpResponse.json({ status: 'success', data: { project: { id: 1, name: 'My Cool Game', description: 'A game I built', image_url: 'cover.jpg', status: 'approved', teacher_comment: 'Great job!', code_snippet: 'print("hello")', link: 'http://example.com' } } });
            })
        );

        render(
            <MemoryRouter initialEntries={['/manage-project/1']}>
                <Routes>
                    <Route path="/manage-project/:projectId" element={<ManageProject />} />
                </Routes>
            </MemoryRouter>
        );

        expect(await screen.findByText('1. Core Info')).toBeInTheDocument();
        expect(screen.getByText('Teacher Note: Great job!')).toBeInTheDocument();
        expect(screen.getByText('print("hello")')).toBeInTheDocument();
    });

    describe('review feedback', () => {
        const openProject = async (project) => {
            server.use(
                http.get('*/user/project/edit/1', () =>
                    HttpResponse.json({ status: 'success', data: { project: { id: 1, name: 'Maze', ...project } } })
                )
            );
            render(
                <MemoryRouter initialEntries={['/manage-project/1']}>
                    <Routes>
                        <Route path="/manage-project/:projectId" element={<ManageProject />} />
                    </Routes>
                </MemoryRouter>
            );
            await screen.findByText('1. Core Info');
        };
        const previewNote = () => document.querySelector('.preview-section-core .card-teacher-feedback');

        it('shows the revision banner and the feedback of a rejected project and offers to resubmit', async () => {
            await openProject({ status: 'rejected', teacher_comment: 'Add comments to the loop' });

            const banner = document.querySelector('.revision-notice-banner');
            expect(banner).toHaveTextContent('Revision Requested');
            expect(banner).toHaveTextContent('"Add comments to the loop"');
            expect(banner).toHaveTextContent('save to resubmit your project for review');
            expect(previewNote()).toHaveTextContent('Revision Note: Add comments to the loop');
            expect(previewNote()).toHaveClass('revision-feedback');

            fireEvent.click(screen.getByRole('button', { name: /Next/i }));
            fireEvent.click(screen.getByRole('button', { name: /Next/i }));
            expect(screen.getByRole('button', { name: 'Resubmit for Review' })).toBeInTheDocument();
        });

        it('shows the banner but no feedback note for a rejected project without a comment', async () => {
            await openProject({ status: 'rejected', teacher_comment: null });

            const banner = document.querySelector('.revision-notice-banner');
            expect(banner).toHaveTextContent('Revision Requested');
            expect(banner.querySelector('.revision-notice-feedback')).toBeNull();
            expect(previewNote()).toBeNull();
        });

        it('shows no revision banner on an approved project and calls its comment a teacher note', async () => {
            await openProject({ status: 'approved', teacher_comment: 'Well done' });

            expect(document.querySelector('.revision-notice-banner')).toBeNull();
            expect(previewNote()).toHaveTextContent('Teacher Note: Well done');
            expect(previewNote()).not.toHaveClass('revision-feedback');
            expect(previewNote()).not.toHaveClass('pending-feedback');
        });

        it('does not call the old revision note of a resubmitted project a teacher note', async () => {
            // A rejected project that was edited goes back to pending but keeps its comment
            await openProject({ status: 'pending', teacher_comment: 'Add comments to the loop' });

            expect(document.querySelector('.revision-notice-banner')).toBeNull();
            expect(previewNote()).toHaveTextContent('Feedback: Add comments to the loop');
            expect(previewNote()).toHaveClass('pending-feedback');
            expect(screen.queryByText(/Teacher Note/)).not.toBeInTheDocument();
        });

        it('does not call the first comment an admin types on a new project a previous note', async () => {
            // The server keeps an admin's comment on a new project, which starts out pending
            useAuthStore.setState({ user: { id: 1, username: 'teacher', role: 'admin' } });
            server.use(
                http.get('*/user/project/new', () => HttpResponse.json({ status: 'success', data: { students: [] } }))
            );
            render(
                <MemoryRouter initialEntries={['/manage-project']}>
                    <ManageProject />
                </MemoryRouter>
            );
            await screen.findByText('1. Core Info');
            fireEvent.click(screen.getByRole('button', { name: /4. Review/i }));

            fireEvent.change(await screen.findByLabelText('Teacher Comment'), { target: { value: 'Great start, keep going' } });

            expect(previewNote()).toHaveTextContent('Feedback: Great start, keep going');
            expect(previewNote()).not.toHaveTextContent(/Previous/);
            expect(previewNote()).toHaveClass('pending-feedback');
        });
    });

    it('navigates through tabs', async () => {
        render(
            <MemoryRouter initialEntries={['/manage-project']}>
                <ManageProject />
            </MemoryRouter>
        );

        expect(await screen.findByPlaceholderText(/What is this project about\? What did you learn\?/i)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Next/i }));
        
        expect(await screen.findByRole('heading', { name: 'Cover Image' })).toBeInTheDocument();
        expect(screen.getByPlaceholderText(/YouTube\/Vimeo URL/i)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Next/i }));
        expect(screen.getByRole('heading', { name: 'Source Files' })).toBeInTheDocument();
        
        expect(screen.getByRole('button', { name: /Create Project/i })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Back/i }));
        expect(screen.getByRole('heading', { name: 'Cover Image' })).toBeInTheDocument();
    });

    it('has one stable heading, and labels the preview, whose title is not a heading', async () => {
        await renderCreatePage();

        fireEvent.change(screen.getByLabelText('Project Name'), { target: { value: 'My Robot' } });

        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('New project');
        const preview = screen.getByRole('region', { name: 'Project preview' });
        expect(within(preview).getByText('My Robot')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'My Robot' })).not.toBeInTheDocument();
    });

    it('moves focus to the step that Next and Back open, so it is not lost with the pressed button', async () => {
        await renderCreatePage();
        const press = (name) => {
            const button = screen.getByRole('button', { name });
            button.focus();
            fireEvent.click(button);
        };

        press(/Next/i);
        expect(screen.getByRole('group', { name: 'Media' })).toHaveFocus();
        press(/Next/i);
        // Next is gone on the last step
        expect(screen.queryByRole('button', { name: /Next/i })).not.toBeInTheDocument();
        expect(screen.getByRole('group', { name: 'Code & Files' })).toHaveFocus();
        press(/Back/i);
        press(/Back/i);
        expect(screen.getByRole('group', { name: 'Core Info' })).toHaveFocus();
    });

    it('gives Next and the submit button separate DOM nodes, so Next cannot submit the form', async () => {
        // A browser applies a click's default action after React has updated the DOM. Were one node to
        // serve both buttons, the click on Next that reveals the submit button would land on a node that
        // is a submit button by then, and the form would be sent a step early (seen in Playwright).
        render(
            <MemoryRouter initialEntries={['/manage-project']}>
                <ManageProject />
            </MemoryRouter>
        );
        expect(await screen.findByPlaceholderText(/What is this project about\? What did you learn\?/i)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /Next/i }));

        const nextButton = screen.getByRole('button', { name: /Next/i });
        fireEvent.click(nextButton);

        const submitButton = screen.getByRole('button', { name: /Create Project/i });
        expect(submitButton).not.toBe(nextButton);
        expect(nextButton.isConnected).toBe(false);
    });

    it('handles image and video file selection', async () => {
        render(
            <MemoryRouter initialEntries={['/manage-project']}>
                <ManageProject />
            </MemoryRouter>
        );

        await screen.findByText('1. Core Info');

        fireEvent.click(screen.getByRole('button', { name: /Next/i }));

        const imageInput = screen.getByLabelText(/Upload Image/i);
        const imageFile = new File(['img'], 'cover.jpg', { type: 'image/jpeg' });
        fireEvent.change(imageInput, { target: { files: [imageFile] } });

        const videoInput = screen.getByLabelText(/Upload Video/i);
        const videoFile = new File(['vid'], 'demo.mp4', { type: 'video/mp4' });
        fireEvent.change(videoInput, { target: { files: [videoFile] } });
        expect(screen.getByText('Selected: demo.mp4')).toBeInTheDocument();
        // The phone layout hides the word, so the button needs an icon
        expect(screen.getByRole('button', { name: 'Remove selected video' }).querySelector('svg')).not.toBeNull();
    });

    it('announces that the project is loading', async () => {
        render(
            <MemoryRouter initialEntries={['/manage-project']}>
                <ManageProject />
            </MemoryRouter>
        );

        expect(screen.getByRole('status')).toHaveTextContent('Loading project...');
        await screen.findByLabelText('Project Name');
        expect(screen.queryByText('Loading project...')).not.toBeInTheDocument();
    });

    it('creates project successfully and navigates to profile', async () => {
        let sent;
        server.use(
            http.post('*/user/project/new', async ({ request }) => {
                sent = Object.fromEntries(await request.formData());
                return HttpResponse.json({ status: 'success', data: { project: { id: 2 } } });
            })
        );

        render(
            <MemoryRouter initialEntries={['/manage-project']}>
                <Routes>
                    <Route path="/manage-project" element={<ManageProject />} />
                    <Route path="/profile" element={<ProfilePage />} />
                </Routes>
            </MemoryRouter>
        );

        await screen.findByPlaceholderText(/What is this project about\? What did you learn\?/i);
        fireEvent.change(screen.getByPlaceholderText(/What is this project about\? What did you learn\?/i), { target: { value: 'My cool desc' } });
        
        fireEvent.click(screen.getByRole('button', { name: /Next/i }));
        fireEvent.click(screen.getByRole('button', { name: /Next/i }));

        const submitBtn = screen.getByRole('button', { name: /Create Project/i });
        fireEvent.click(submitBtn);

        expect(screen.getByRole('button', { name: /Saving.../i })).toBeInTheDocument();

        await waitFor(() => {
            expect(screen.getByTestId('profile-page')).toBeInTheDocument();
        });
        // What the form sent: the typed description, and no student, which only an admin assigns
        expect(sent.description).toBe('My cool desc');
        expect(toast.success).toHaveBeenCalledWith('Project created!');
    });

    it('updates project successfully', async () => {
        let sent;
        server.use(
            http.get('*/user/project/edit/1', async () => {
                return HttpResponse.json({ status: 'success', data: { project: { id: 1, name: 'Old Name' } } });
            }),
            http.post('*/user/project/edit/1', async ({ request }) => {
                sent = Object.fromEntries(await request.formData());
                return HttpResponse.json({ status: 'success' });
            })
        );

        render(
            <MemoryRouter initialEntries={['/manage-project/1']}>
                <Routes>
                    <Route path="/manage-project/:projectId" element={<ManageProject />} />
                    <Route path="/profile" element={<ProfilePage />} />
                </Routes>
            </MemoryRouter>
        );

        await screen.findByText('1. Core Info');

        fireEvent.click(screen.getByRole('button', { name: /Next/i }));
        fireEvent.click(screen.getByRole('button', { name: /Next/i }));

        const submitBtn = screen.getByRole('button', { name: /Update Project/i });
        fireEvent.click(submitBtn);

        // Back on the profile page, with the project saved under its own id
        expect(await screen.findByTestId('profile-page')).toBeInTheDocument();
        expect(sent.name).toBe('Old Name');
        expect(toast.success).toHaveBeenCalledWith('Project updated!');
    });

    it('allows updating project directly from Step 1 in edit mode without clicking Next', async () => {
        let sent;
        server.use(
            http.get('*/user/project/edit/1', async () => {
                return HttpResponse.json({ status: 'success', data: { project: { id: 1, name: 'Original Name' } } });
            }),
            http.post('*/user/project/edit/1', async ({ request }) => {
                sent = Object.fromEntries(await request.formData());
                return HttpResponse.json({ status: 'success' });
            })
        );

        render(
            <MemoryRouter initialEntries={['/manage-project/1']}>
                <Routes>
                    <Route path="/manage-project/:projectId" element={<ManageProject />} />
                    <Route path="/profile" element={<ProfilePage />} />
                </Routes>
            </MemoryRouter>
        );

        await screen.findByText('1. Core Info');

        // Both Next and Update Project buttons should be visible on Step 1 in edit mode
        expect(screen.getByRole('button', { name: /Next/i })).toBeInTheDocument();
        const updateBtn = screen.getByRole('button', { name: /Update Project/i });
        expect(updateBtn).toBeInTheDocument();

        // Edit the name directly on Step 1
        fireEvent.change(screen.getByLabelText('Project Name'), { target: { value: 'Updated from Step 1' } });

        // Click Update Project without clicking Next
        fireEvent.click(updateBtn);

        expect(await screen.findByTestId('profile-page')).toBeInTheDocument();
        expect(sent.name).toBe('Updated from Step 1');
        expect(toast.success).toHaveBeenCalledWith('Project updated!');
    });

    it('allows editing GitHub Link on Step 1 and sends it in form data on save', async () => {
        let sent;
        server.use(
            http.get('*/user/project/edit/1', async () => {
                return HttpResponse.json({
                    status: 'success',
                    data: { project: { id: 1, name: 'GitHub Project', github_link: 'https://github.com/orig/repo' } }
                });
            }),
            http.post('*/user/project/edit/1', async ({ request }) => {
                sent = Object.fromEntries(await request.formData());
                return HttpResponse.json({ status: 'success' });
            })
        );

        render(
            <MemoryRouter initialEntries={['/manage-project/1']}>
                <Routes>
                    <Route path="/manage-project/:projectId" element={<ManageProject />} />
                    <Route path="/profile" element={<ProfilePage />} />
                </Routes>
            </MemoryRouter>
        );

        await screen.findByText('1. Core Info');

        const githubInput = screen.getByLabelText(/GitHub Link/i);
        expect(githubInput).toHaveValue('https://github.com/orig/repo');

        fireEvent.change(githubInput, { target: { value: 'https://github.com/new/repo' } });

        const updateBtn = screen.getByRole('button', { name: /Update Project/i });
        fireEvent.click(updateBtn);

        expect(await screen.findByTestId('profile-page')).toBeInTheDocument();
        expect(sent.github_link).toBe('https://github.com/new/repo');
    });

    it('shows selected video row, replace hint, and compact model card', async () => {
        server.use(
            http.get('*/user/project/edit/1', async () => {
                return HttpResponse.json({
                    status: 'success',
                    data: { project: { id: 1, name: 'Video Project', video_url: 'https://youtube.com/watch?v=123', project_type: 'code', files: [] } }
                });
            })
        );

        render(
            <MemoryRouter initialEntries={['/manage-project/1']}>
                <Routes>
                    <Route path="/manage-project/:projectId" element={<ManageProject />} />
                </Routes>
            </MemoryRouter>
        );

        await screen.findByText('1. Core Info');
        fireEvent.click(screen.getByRole('button', { name: '2. Media' }));
        await screen.findByText('Cover Image');

        // Model card should have compact-model-card class because project is not 3D and has no model files
        const modelHeading = screen.getByRole('heading', { level: 4, name: /3D Model/i });
        const modelCard = modelHeading.closest('.media-input-card');
        expect(modelCard).toHaveClass('compact-model-card');

        // Select a video file
        const videoInput = screen.getByLabelText(/Upload Video/i);
        const videoFile = new File(['vid'], 'presentation.mp4', { type: 'video/mp4' });
        fireEvent.change(videoInput, { target: { files: [videoFile] } });

        // Selected video row should appear
        expect(screen.getByText('Selected: presentation.mp4')).toBeInTheDocument();
        const selectedRow = screen.getByText('Selected: presentation.mp4').closest('.file-selected-row');
        expect(selectedRow).toBeInTheDocument();

        // Subtle hint when both video_url and projectVideo are present
        expect(screen.getByText('Uploaded video will replace the video URL when saved.')).toBeInTheDocument();
    });

    it('says so when the last video upload failed, until a new video is chosen', async () => {
        server.use(
            http.get('*/user/project/edit/1', async () => HttpResponse.json({
                status: 'success',
                data: { project: { id: 1, name: 'Video Project', video_status: 'failed', project_type: 'code', files: [] } }
            }))
        );

        render(
            <MemoryRouter initialEntries={['/manage-project/1']}>
                <Routes>
                    <Route path="/manage-project/:projectId" element={<ManageProject />} />
                </Routes>
            </MemoryRouter>
        );

        await screen.findByText('1. Core Info');
        fireEvent.click(screen.getByRole('button', { name: '2. Media' }));
        expect(await screen.findByText('Video upload failed. Upload it again.')).toBeInTheDocument();

        const videoFile = new File(['vid'], 'again.mp4', { type: 'video/mp4' });
        fireEvent.change(screen.getByLabelText(/Upload Video/i), { target: { files: [videoFile] } });
        expect(screen.queryByText('Video upload failed. Upload it again.')).not.toBeInTheDocument();
    });

    it('deletes project after confirmation', async () => {
        showConfirm.mockResolvedValue(true);
        server.use(
            http.get('*/user/project/edit/1', async () => {
                return HttpResponse.json({ status: 'success', data: { project: { id: 1, name: 'To Delete' } } });
            }),
            http.post('*/user/project/edit/1', async () => {
                return HttpResponse.json({ status: 'success' });
            })
        );

        render(
            <MemoryRouter initialEntries={['/manage-project/1']}>
                <Routes>
                    <Route path="/manage-project/:projectId" element={<ManageProject />} />
                    <Route path="/profile" element={<ProfilePage />} />
                </Routes>
            </MemoryRouter>
        );

        await screen.findByText('1. Core Info');
        
        fireEvent.click(screen.getByRole('button', { name: /Delete Project/i }));

        await waitFor(() => {
            expect(showConfirm).toHaveBeenCalledWith('Are you sure you want to delete this project?', { title: 'Delete Project', destructive: true });
        });

        await waitFor(() => {
            
            expect(screen.getByTestId('profile-page')).toBeInTheDocument();
        });
    });

    it('does not delete if confirmation is cancelled', async () => {
        showConfirm.mockResolvedValue(false);
        
        server.use(
            http.get('*/user/project/edit/1', async () => {
                return HttpResponse.json({ status: 'success', data: { project: { id: 1, name: 'To Keep' } } });
            })
        );

        render(
            <MemoryRouter initialEntries={['/manage-project/1']}>
                <Routes>
                    <Route path="/manage-project/:projectId" element={<ManageProject />} />
                </Routes>
            </MemoryRouter>
        );

        await screen.findByText('1. Core Info');
        
        fireEvent.click(screen.getByRole('button', { name: /Delete Project/i }));

        await waitFor(() => {
            expect(showConfirm).toHaveBeenCalledWith('Are you sure you want to delete this project?', { title: 'Delete Project', destructive: true });
        });
        expect(screen.queryByTestId('profile-page')).not.toBeInTheDocument();
    });

    it('shows error toast on save failure', async () => {
        server.use(
            http.post('*/user/project/new', () => {
                return HttpResponse.json({ error: 'Failed to create' }, { status: 400 });
            })
        );

        render(
            <MemoryRouter initialEntries={['/manage-project']}>
                <ManageProject />
            </MemoryRouter>
        );

        await screen.findByText('1. Core Info');

        fireEvent.click(screen.getByRole('button', { name: /Next/i }));
        fireEvent.click(screen.getByRole('button', { name: /Next/i }));

        fireEvent.click(screen.getByRole('button', { name: /Create Project/i }));

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('Failed to create');
        });
    });

    describe('admin controls', () => {
        const students = [
            { id: 5, username: 'amy', slug: 'amy-slug' },
            { id: 6, username: 'bob', slug: 'bob-slug' },
        ];
        let studentListRequests;

        beforeEach(() => {
            studentListRequests = 0;
            server.use(
                http.get('*/user/project/new', () => {
                    studentListRequests += 1;
                    return HttpResponse.json({ status: 'success', data: { students } });
                })
            );
        });

        const renderNewProject = () =>
            render(
                <MemoryRouter initialEntries={['/manage-project']}>
                    <Routes>
                        <Route path="/manage-project" element={<ManageProject />} />
                        <Route path="/profile" element={<ProfilePage />} />
                        <Route path="/profile/:slug" element={<div data-testid="student-profile">Student profile</div>} />
                    </Routes>
                </MemoryRouter>
            );

        it('shows the admin controls with every student to pick from', async () => {
            useAuthStore.setState({ user: { id: 1, username: 'teacher', role: 'admin' } });

            renderNewProject();
            await screen.findByText('1. Core Info');
            fireEvent.click(screen.getByRole('button', { name: /4. Review/i }));

            expect(await screen.findByText('Admin Controls')).toBeInTheDocument();
            const select = screen.getByLabelText('Assign to Student');
            await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(3));
            expect(within(select).getByRole('option', { name: 'Select Student' })).toBeInTheDocument();
            expect(within(select).getByRole('option', { name: 'amy' })).toBeInTheDocument();
            expect(within(select).getByRole('option', { name: 'bob' })).toBeInTheDocument();
            expect(select).toBeRequired();
            expect(screen.getByLabelText('Teacher Comment')).toBeInTheDocument();
            expect(studentListRequests).toBe(1);
        });

        it('shows no admin controls to a student, and never asks for the student list', async () => {
            renderNewProject();

            await screen.findByText('1. Core Info');

            expect(screen.queryByText('Admin Controls')).not.toBeInTheDocument();
            expect(screen.queryByLabelText('Assign to Student')).not.toBeInTheDocument();
            expect(screen.queryByLabelText('Teacher Comment')).not.toBeInTheDocument();
            expect(studentListRequests).toBe(0);
        });

        it('shows no admin controls to a parent either', async () => {
            useAuthStore.setState({ user: { id: 2, username: 'mum', role: 'parent' } });
            renderNewProject();

            await screen.findByText('1. Core Info');

            expect(screen.queryByText('Admin Controls')).not.toBeInTheDocument();
            expect(studentListRequests).toBe(0);
        });

        it('sends the chosen student and the teacher comment, then opens that student\'s profile', async () => {
            useAuthStore.setState({ user: { id: 1, username: 'teacher', role: 'admin' } });
            let sent;
            server.use(
                http.post('*/user/project/new', async ({ request }) => {
                    sent = Object.fromEntries(await request.formData());
                    return HttpResponse.json({ status: 'success', data: { project: { id: 9 } } });
                })
            );
            renderNewProject();
            await screen.findByText('1. Core Info');
            fireEvent.change(screen.getByLabelText('Project Name'), { target: { value: 'Maze' } });
            
            fireEvent.click(screen.getByRole('button', { name: /4. Review/i }));
            const select = await screen.findByLabelText('Assign to Student');
            await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(3));

            fireEvent.change(select, { target: { value: '6' } });
            fireEvent.change(screen.getByLabelText('Teacher Comment'), { target: { value: 'Well done' } });

            fireEvent.click(screen.getByRole('button', { name: /Create Project/i }));

            expect(await screen.findByTestId('student-profile')).toBeInTheDocument();
            expect(sent.student_id).toBe('6');
            expect(sent.teacher_comment).toBe('Well done');
            expect(sent.name).toBe('Maze');
        });

        it('marks a project whose name matches a template with a Template badge, and switches to custom when renamed', async () => {
            server.use(
                http.get('*/user/project/edit/1', () =>
                    HttpResponse.json({ status: 'success', data: { project: { id: 1, name: 'Template A', user_id: 5 } } })
                )
            );
            render(
                <MemoryRouter initialEntries={['/manage-project/1']}>
                    <Routes>
                        <Route path="/manage-project/:projectId" element={<ManageProject />} />
                    </Routes>
                </MemoryRouter>
            );

            await screen.findByText('1. Core Info');
            expect(await screen.findByText('Template')).toBeInTheDocument();
            expect(screen.getByLabelText('Project Name')).not.toHaveAttribute('readonly');

            fireEvent.change(screen.getByLabelText('Project Name'), { target: { value: 'My Custom Name' } });
            expect(screen.queryByText('Template')).not.toBeInTheDocument();
        });

        it('shows the admin the owner and the earlier teacher comment of the project being edited', async () => {
            useAuthStore.setState({ user: { id: 1, username: 'teacher', role: 'admin' } });
            server.use(
                http.get('*/user/project/edit/1', () =>
                    HttpResponse.json({
                        status: 'success',
                        data: { project: { id: 1, name: 'Maze', user_id: 6, teacher_comment: 'Needs comments' } },
                    })
                )
            );
            render(
                <MemoryRouter initialEntries={['/manage-project/1']}>
                    <Routes>
                        <Route path="/manage-project/:projectId" element={<ManageProject />} />
                    </Routes>
                </MemoryRouter>
            );

            await screen.findByText('1. Core Info');
            fireEvent.click(screen.getByRole('button', { name: /4. Review/i }));

            const select = await screen.findByLabelText('Assign to Student');
            await waitFor(() => expect(select).toHaveValue('6'));
            expect(screen.getByLabelText('Teacher Comment')).toHaveValue('Needs comments');
        });

        it('walks an admin on from Code & Files to the review step and back', async () => {
            useAuthStore.setState({ user: { id: 1, username: 'teacher', role: 'admin' } });
            renderNewProject();
            await screen.findByText('1. Core Info');
            fireEvent.click(screen.getByRole('button', { name: '3. Code & Files' }));

            fireEvent.click(screen.getByRole('button', { name: /Next/i }));
            expect(await screen.findByText('Admin Controls')).toBeInTheDocument();

            fireEvent.click(screen.getByRole('button', { name: /Back/i }));
            expect(screen.getByRole('heading', { name: 'Source Files' })).toBeInTheDocument();
        });
    });

    it('goes back to the profile on Cancel without saving', async () => {
        render(
            <MemoryRouter initialEntries={['/manage-project']}>
                <Routes>
                    <Route path="/manage-project" element={<ManageProject />} />
                    <Route path="/profile" element={<ProfilePage />} />
                </Routes>
            </MemoryRouter>
        );
        await screen.findByText('1. Core Info');

        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

        expect(await screen.findByTestId('profile-page')).toBeInTheDocument();
    });

    it('asks before discarding edits on Cancel', async () => {
        showConfirm.mockResolvedValue(false);
        render(
            <MemoryRouter initialEntries={['/manage-project']}>
                <Routes>
                    <Route path="/manage-project" element={<ManageProject />} />
                    <Route path="/profile" element={<ProfilePage />} />
                </Routes>
            </MemoryRouter>
        );
        await screen.findByText('1. Core Info');
        fireEvent.change(screen.getByLabelText(/Description/i), { target: { name: 'description', value: 'Typed' } });

        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(showConfirm).toHaveBeenCalledWith('Discard your changes?', expect.anything()));
        expect(screen.queryByTestId('profile-page')).not.toBeInTheDocument();
    });

    describe('keyboard and screen reader access', () => {
        const openProject = async () => {
            render(
                <MemoryRouter initialEntries={['/manage-project']}>
                    <ManageProject />
                </MemoryRouter>
            );
            await screen.findByText('1. Core Info');
        };

        it('makes the wizard steps real buttons and marks the current one', async () => {
            await openProject();

            const core = screen.getByRole('button', { name: '1. Core Info' });
            const media = screen.getByRole('button', { name: '2. Media' });
            const code = screen.getByRole('button', { name: '3. Code & Files' });
            [core, media, code].forEach((step) => {
                expect(step.tagName).toBe('BUTTON');
                expect(step).toHaveAttribute('type', 'button');
            });
            expect(core).toHaveAttribute('aria-current', 'step');
            expect(media).not.toHaveAttribute('aria-current');
            expect(code).not.toHaveAttribute('aria-current');
        });

        it('switches steps with the mouse and keeps aria-current in step', async () => {
            await openProject();

            fireEvent.click(screen.getByRole('button', { name: '2. Media' }));
            expect(await screen.findByText('Cover Image')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: '2. Media' })).toHaveAttribute('aria-current', 'step');
            expect(screen.getByRole('button', { name: '1. Core Info' })).not.toHaveAttribute('aria-current');

            fireEvent.click(screen.getByRole('button', { name: '3. Code & Files' }));
            expect(screen.getByRole('heading', { name: 'Source Files' })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: '3. Code & Files' })).toHaveAttribute('aria-current', 'step');

            fireEvent.click(screen.getByRole('button', { name: '1. Core Info' }));
            expect(screen.getByLabelText('Project Name')).toBeInTheDocument();
        });

        it('switches steps from the keyboard', async () => {
            const user = userEvent.setup();
            await openProject();

            screen.getByRole('button', { name: '2. Media' }).focus();
            await user.keyboard('{Enter}');
            expect(await screen.findByText('Cover Image')).toBeInTheDocument();

            await user.tab();
            expect(screen.getByRole('button', { name: '3. Code & Files' })).toHaveFocus();
            await user.keyboard(' ');
            expect(screen.getByRole('heading', { name: 'Source Files' })).toBeInTheDocument();
        });

        it('names the video URL field', async () => {
            await openProject();
            fireEvent.click(screen.getByRole('button', { name: '2. Media' }));

            const field = await screen.findByRole('textbox', { name: 'Video URL (YouTube or Vimeo)' });
            expect(field).toHaveAttribute('placeholder', 'YouTube/Vimeo URL');
        });

        it('names the code snippet field', async () => {
            await openProject();
            fireEvent.click(screen.getByRole('button', { name: '3. Code & Files' }));

            expect(await screen.findByRole('textbox', { name: /Highlighted Code Snippet/ })).toHaveAttribute('name', 'code_snippet');
        });

        it('keeps both file inputs focusable (visually hidden, not display:none)', async () => {
            const user = userEvent.setup();
            await openProject();
            fireEvent.click(screen.getByRole('button', { name: '2. Media' }));
            await screen.findByText('Cover Image');

            const image = screen.getByLabelText(/Upload Image/i);
            const video = screen.getByLabelText(/Upload Video/i);
            [image, video].forEach((input) => {
                expect(input).toHaveClass('sr-only');
                expect(input).not.toHaveAttribute('hidden');
            });

            // The info tips are focusable buttons that sit between the controls
            const tabPast = async (target) => {
                for (let i = 0; i < 4 && document.activeElement !== target; i += 1) await user.tab();
                expect(target).toHaveFocus();
            };
            screen.getByRole('button', { name: '3. Code & Files' }).focus();
            await tabPast(image);
            await tabPast(screen.getByRole('textbox', { name: 'Video URL (YouTube or Vimeo)' }));
            await tabPast(video);
        });
    });
});
