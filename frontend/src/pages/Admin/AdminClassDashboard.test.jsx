import { render, screen, waitFor, fireEvent, act, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BrowserRouter } from 'react-router-dom';
import AdminClassDashboard from './AdminClassDashboard';
import client from '../../api/client';
import toast from 'react-hot-toast';

const socketListeners = {};
const mockSocket = {
    on: vi.fn((event, cb) => {
        socketListeners[event] = cb;
    }),
    off: vi.fn((event) => {
        delete socketListeners[event];
    }),
    emit: vi.fn(),
};

vi.mock('../../hooks/useChatSocket', () => ({
    getSocket: () => mockSocket,
    default: () => ({ sendMessage: vi.fn() }),
}));

vi.mock('../../api/client', () => ({
    default: {
        get: vi.fn(),
        put: vi.fn(),
        post: vi.fn(),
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

// The Stream tab embeds the full Chat experience; stub it out for unit tests.
vi.mock('../Chat/Chat', () => ({
    default: () => <div data-testid="mock-chat" />
}));

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        useNavigate: () => mockNavigate,
        useParams: () => ({ classId: 'cls123' })
    };
});

describe('AdminClassDashboard', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    const renderWithRouter = (ui) => {
        return render(<BrowserRouter>{ui}</BrowserRouter>);
    };

    const mockClassroomApi = (classroom, users = []) => {
        client.get.mockImplementation((url) => {
            if (url.includes('/join-code')) {
                return Promise.resolve({ data: {} });
            }
            if (url.includes('/api/admin/classrooms/')) {
                return Promise.resolve({ data: { classroom } });
            }
            if (url.includes('/api/admin/users')) {
                return Promise.resolve({ data: { users } });
            }
            return Promise.resolve({ data: {} });
        });
    };

    it('renders loading state initially', () => {
        client.get.mockImplementation(() => new Promise(() => {})); // Never resolves
        renderWithRouter(<AdminClassDashboard />);
        expect(screen.getAllByTestId("skeleton-title")[0]).toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent(/Loading class/);
    });

    it('fetches and displays classroom details and students', async () => {
        mockClassroomApi(
            {
                id: 'cls123',
                name: 'Python Level 1',
                language: 'Python',
                course_id: 'py1',
                url: 'http://example.com',
                students: [
                    { id: 10, username: 'student1', nickname: 'John Doe', is_online: true }
                ],
                course_assignments: []
            },
            [
                { id: 10, username: 'student1', nickname: 'John Doe', role: 'student' },
                { id: 11, username: 'student2', nickname: 'Jane Doe', role: 'student' }
            ]
        );

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });

        expect(screen.getByAltText('Python')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('tab', { name: 'People' }));
        expect(screen.getByText('John Doe')).toBeInTheDocument();
        expect(screen.getByText('@student1')).toBeInTheDocument();
    });

    describe('secondary loads', () => {
        const classroom = { id: 'cls123', name: 'Python Level 1', language: 'Python', students: [], course_assignments: [] };

        it('links each tab to its panel', async () => {
            mockClassroomApi(classroom);
            renderWithRouter(<AdminClassDashboard />);
            await screen.findByText('Python Level 1');

            for (const [name, id] of [['Stream', 'pane-stream'], ['Classwork', 'pane-classwork'], ['People', 'pane-people']]) {
                const tab = screen.getByRole('tab', { name });
                fireEvent.click(tab);
                expect(tab).toHaveAttribute('aria-controls', id);
                expect(screen.getByRole('tabpanel')).toHaveAttribute('id', id);
                expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', tab.id);
            }
        });

        it('asks only for students and follows every page of them', async () => {
            client.get.mockImplementation((url) => {
                if (url.includes('/join-code')) return Promise.resolve({ data: {} });
                if (url.includes('/api/admin/classrooms/')) return Promise.resolve({ data: { classroom } });
                if (url.includes('/api/admin/users')) {
                    const page = Number(new URL(url, 'http://x').searchParams.get('page'));
                    return Promise.resolve({ data: { users: [{ id: page, username: `s${page}`, role: 'student' }], pages: 2 } });
                }
                return Promise.resolve({ data: {} });
            });
            renderWithRouter(<AdminClassDashboard />);
            await screen.findByText('Python Level 1');

            await waitFor(() => {
                const userCalls = client.get.mock.calls.map(([url]) => url).filter(url => url.includes('/api/admin/users'));
                expect(userCalls).toHaveLength(2);
                expect(userCalls[0]).toContain('role=student');
                expect(userCalls[1]).toContain('page=2');
            });
        });

        it('says so when the student, course or join code loads fail', async () => {
            const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
            client.get.mockImplementation((url) => {
                if (url.includes('/join-code')) return Promise.reject(new Error('down'));
                if (url.includes('/api/admin/classrooms/')) return Promise.resolve({ data: { classroom } });
                return Promise.reject(new Error('down'));
            });
            renderWithRouter(<AdminClassDashboard />);
            await screen.findByText('Python Level 1');

            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('Failed to load the student list.');
                expect(toast.error).toHaveBeenCalledWith('Failed to load the course list.');
                expect(toast.error).toHaveBeenCalledWith('Failed to load the join code.');
            });
            consoleError.mockRestore();
        });
    });

    describe('when the class cannot be read', () => {
        const classroom = { id: 'cls123', name: 'Python Level 1', students: [], course_assignments: [] };
        const failure = (status, error) => Object.assign(new Error(error), { response: { status, data: { error } } });
        const classroomRequests = (next) => (url) => {
            if (url.includes('/join-code')) return Promise.resolve({ data: {} });
            if (url.includes('/api/admin/classrooms/')) return next();
            return Promise.resolve({ data: {} });
        };

        beforeEach(() => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
        });

        it('returns to the directory with the reason for an unknown class', async () => {
            client.get.mockImplementation(classroomRequests(() => Promise.reject(failure(404, 'Classroom not found'))));
            renderWithRouter(<AdminClassDashboard />);

            await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/admin/classes'));
            expect(toast.error).toHaveBeenCalledWith('Classroom not found');
        });

        it('offers a retry after any other failure of the first load', async () => {
            let reads = 0;
            client.get.mockImplementation(classroomRequests(() => {
                reads += 1;
                return reads === 1 ? Promise.reject(failure(500, 'Database busy')) : Promise.resolve({ data: { classroom } });
            }));
            renderWithRouter(<AdminClassDashboard />);

            expect(await screen.findByRole('alert')).toHaveTextContent('Database busy');
            fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

            expect(await screen.findByText('Python Level 1')).toBeInTheDocument();
            expect(mockNavigate).not.toHaveBeenCalled();
        });

        it('keeps the page when the reload after a saved rename fails', async () => {
            let reads = 0;
            client.get.mockImplementation(classroomRequests(() => {
                reads += 1;
                return reads === 1 ? Promise.resolve({ data: { classroom } }) : Promise.reject(new Error('timeout'));
            }));
            client.put.mockResolvedValue({ data: { success: true } });
            renderWithRouter(<AdminClassDashboard />);
            await screen.findByText('Python Level 1');

            fireEvent.click(screen.getByRole('button', { name: 'Edit classroom name' }));
            fireEvent.change(screen.getByRole('textbox', { name: 'Classroom name' }), { target: { value: 'Python Level 2' } });
            fireEvent.click(screen.getByRole('button', { name: 'Save classroom name' }));

            await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to load classroom details.'));
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
            expect(mockNavigate).not.toHaveBeenCalled();
        });
    });

    it('enrolls a new student', async () => {
        mockClassroomApi(
            {
                id: 'cls123',
                name: 'Python Level 1',
                students: [],
                course_assignments: []
            },
            [
                { id: 11, username: 'student2', nickname: 'Jane Doe', role: 'student' }
            ]
        );

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('tab', { name: 'People' }));

        fireEvent.click(screen.getByRole('button', { name: 'Enroll Student' }));

        const select = document.getElementById('student-select-list');
        fireEvent.change(select, { target: { value: '11' } });

        client.post.mockResolvedValueOnce({
            data: { success: true, message: 'Enrolled' }
        });

        fireEvent.click(screen.getByRole('button', { name: /Invite/i }));

        await waitFor(() => {
            expect(client.post).toHaveBeenCalledWith('/api/admin/classrooms/cls123/enroll', { student_id: 11 });
        });
        
    });

    it('unenrolls a student', async () => {
        mockClassroomApi(
            {
                id: 'cls123',
                name: 'Python Level 1',
                students: [
                    { id: 10, username: 'student1', nickname: 'John Doe', is_online: true }
                ],
                course_assignments: []
            },
            [
                { id: 10, username: 'student1', nickname: 'John Doe', role: 'student' }
            ]
        );

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('tab', { name: 'People' }));
        expect(screen.getByText('John Doe')).toBeInTheDocument();

        showConfirm.mockResolvedValue(true);

        client.post.mockResolvedValueOnce({
            data: { success: true, message: 'Unenrolled' }
        });

        fireEvent.click(screen.getByRole('button', { name: /Remove/i }));

        await waitFor(() => {
            expect(showConfirm).toHaveBeenCalled();
            expect(client.post).toHaveBeenCalledWith('/api/admin/classrooms/cls123/unenroll', { student_id: 10 });
        });
    });

    it('shows the default capitalised language as on and removes it on toggle', async () => {
        mockClassroomApi({
            id: 'cls123',
            name: 'Python Level 1',
            language: 'Python,java',
            url: 'http://example.com',
            course_id: '',
            students: [],
            course_assignments: []
        });
        client.put.mockResolvedValueOnce({ data: { success: true } });

        renderWithRouter(<AdminClassDashboard />);
        fireEvent.click(await screen.findByRole('tab', { name: 'Classwork' }));

        const python = await screen.findByTitle('Toggle Python');
        expect(python).toHaveAttribute('aria-pressed', 'true');
        fireEvent.click(python);

        await waitFor(() => expect(client.put).toHaveBeenCalledWith('/api/admin/classrooms/cls123', {
            name: 'Python Level 1',
            language: 'java'
        }));
    });

    it('adds a language without duplicating the capitalised default', async () => {
        mockClassroomApi({
            id: 'cls123',
            name: 'Python Level 1',
            language: 'Python',
            url: 'http://example.com',
            course_id: '',
            students: [],
            course_assignments: []
        });
        client.put.mockResolvedValueOnce({ data: { success: true } });

        renderWithRouter(<AdminClassDashboard />);
        fireEvent.click(await screen.findByRole('tab', { name: 'Classwork' }));
        fireEvent.click(await screen.findByTitle('Toggle JavaScript'));

        await waitFor(() => expect(client.put).toHaveBeenCalledWith('/api/admin/classrooms/cls123', {
            name: 'Python Level 1',
            language: 'python,javascript'
        }));
    });

    it('saves the classroom name without leading or trailing spaces', async () => {
        mockClassroomApi({
            id: 'cls123',
            name: 'Python Level 1',
            language: 'python',
            students: [],
            course_assignments: []
        });

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: 'Edit classroom name' }));
        fireEvent.change(screen.getByLabelText('Classroom name'), { target: { value: '  New Name  ' } });

        client.put.mockResolvedValueOnce({ data: { success: true, message: 'Updated' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save classroom name' }));

        await waitFor(() => {
            expect(client.put).toHaveBeenCalledWith('/api/admin/classrooms/cls123', expect.objectContaining({
                name: 'New Name',
                language: 'python'
            }));
        });
    });

    it('does not save a name that only differs by surrounding spaces', async () => {
        mockClassroomApi({
            id: 'cls123',
            name: 'Python Level 1',
            language: 'python',
            students: [],
            course_assignments: []
        });

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: 'Edit classroom name' }));
        fireEvent.change(screen.getByLabelText('Classroom name'), { target: { value: ' Python Level 1 ' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save classroom name' }));

        expect(client.put).not.toHaveBeenCalled();
    });

    it('renders connected courses in the classwork tab', async () => {
        mockClassroomApi({
            id: 'cls123',
            name: 'Python Level 1',
            language: 'python',
            students: [],
            course_assignments: [
                { id: 'inst1', course_id: 'course-py', course_name: 'Python Basics' },
                { id: 'inst2', course_id: 'course-js' }
            ]
        });

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('tab', { name: 'Classwork' }));

        expect(screen.getByRole('button', { name: 'Add Connected Course' })).toBeInTheDocument();
        expect(screen.getByText('Python Basics')).toBeInTheDocument();
        expect(screen.getByText('course-js')).toBeInTheDocument();
    });

    it('shows an empty state in the classwork tab when no courses are connected', async () => {
        mockClassroomApi({
            id: 'cls123',
            name: 'Python Level 1',
            students: [],
            course_assignments: []
        });

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('tab', { name: 'Classwork' }));

        expect(screen.getByText('No courses connected.')).toBeInTheDocument();
    });

    it('opens add course modal and connects a course in classwork tab', async () => {
        client.get.mockImplementation((url) => {
            if (url.includes('/api/admin/crud/courses')) {
                return Promise.resolve({ data: { data: [{ id: 'course-py', name: 'Python Basics' }] } });
            }
            if (url.includes('/join-code')) {
                return Promise.resolve({ data: { success: true, join_code: 'ABC123' } });
            }
            if (url.includes('/api/admin/classrooms/')) {
                return Promise.resolve({
                    data: {
                        classroom: {
                            id: 'cls123',
                            name: 'Python Level 1',
                            students: [],
                            course_assignments: []
                        }
                    }
                });
            }
            if (url.includes('/api/admin/users')) {
                return Promise.resolve({ data: { users: [] } });
            }
            return Promise.reject(new Error('not found'));
        });

        client.post.mockResolvedValue({ data: { data: { id: 'inst1', classroom_id: 'cls123', course_id: 'course-py' } } });

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('tab', { name: 'Classwork' }));

        const addCourseBtn = screen.getByRole('button', { name: 'Add Connected Course' });
        fireEvent.click(addCourseBtn);

        expect(screen.getByText('Connect Course to Classroom')).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Select Course'), { target: { value: 'course-py' } });
        fireEvent.change(screen.getByLabelText(/Instance ID/i), { target: { value: 'inst1' } });
        fireEvent.click(screen.getByRole('button', { name: 'Connect Course' }));

        await waitFor(() => {
            expect(client.post).toHaveBeenCalledWith('/api/admin/crud/courseinstances', expect.objectContaining({
                classroom_id: 'cls123',
                course_id: 'course-py'
            }));
            
        });
    });

    it('disconnects a course in classwork tab', async () => {
        showConfirm.mockResolvedValue(true);

        mockClassroomApi({
            id: 'cls123',
            name: 'Python Level 1',
            students: [],
            course_assignments: [
                { id: 'inst1', course_id: 'course-py', course_name: 'Python Basics' }
            ]
        });
        client.delete.mockResolvedValue({ data: { data: { id: 'inst1' } } });

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('tab', { name: 'Classwork' }));

        const removeBtn = screen.getByRole('button', { name: /disconnect course python basics/i });
        fireEvent.click(removeBtn);

        await waitFor(() => {
            expect(showConfirm).toHaveBeenCalled();
            expect(client.delete).toHaveBeenCalledWith('/api/admin/crud/courseinstances/inst1');
            
        });
    });

    it('displays the join code when the API provides one', async () => {
        client.get.mockImplementation((url) => {
            if (url.includes('/join-code')) {
                return Promise.resolve({ data: { success: true, join_code: 'ABC123' } });
            }
            if (url.includes('/api/admin/classrooms/')) {
                return Promise.resolve({
                    data: {
                        classroom: {
                            id: 'cls123',
                            name: 'Python Level 1',
                            students: [],
                            course_assignments: []
                        }
                    }
                });
            }
            if (url.includes('/api/admin/users')) {
                return Promise.resolve({ data: { users: [] } });
            }
            return Promise.resolve({ data: {} });
        });

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });

        expect(screen.getByText('ABC123')).toBeInTheDocument();
    });

    it('displays join code and allows regenerating join code in People tab', async () => {
        showConfirm.mockResolvedValue(true);

        let currentJoinCode = 'OLD123';
        client.get.mockImplementation((url) => {
            if (url.includes('/join-code')) {
                return Promise.resolve({ data: { success: true, join_code: currentJoinCode } });
            }
            if (url.includes('/api/admin/classrooms/')) {
                return Promise.resolve({
                    data: {
                        classroom: {
                            id: 'cls123',
                            name: 'Python Level 1',
                            students: [],
                            course_assignments: []
                        }
                    }
                });
            }
            if (url.includes('/api/admin/users')) {
                return Promise.resolve({ data: { users: [] } });
            }
            return Promise.resolve({ data: {} });
        });

        client.post.mockImplementation((url) => {
            if (url.includes('/join-code/regenerate')) {
                currentJoinCode = 'NEW456';
                return Promise.resolve({ data: { success: true, join_code: 'NEW456' } });
            }
            return Promise.resolve({ data: {} });
        });

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('tab', { name: 'People' }));

        fireEvent.click(screen.getByRole('button', { name: 'Enroll Student' }));

        expect(screen.getAllByText('OLD123').length).toBeGreaterThan(0);

        const regenerateBtn = screen.getByRole('button', { name: 'Regenerate Join Code' });
        fireEvent.click(regenerateBtn);

        await waitFor(() => {
            expect(client.post).toHaveBeenCalledWith('/api/admin/classrooms/cls123/join-code/regenerate');
            expect(screen.getAllByText('NEW456').length).toBeGreaterThan(0);
        });
    });

    it('keeps the page and the open modal on screen while a reload is in flight', async () => {
        let loads = 0;
        client.get.mockImplementation((url) => {
            if (url.includes('/join-code')) {
                return Promise.resolve({ data: { success: true, join_code: 'OLD123' } });
            }
            if (url.includes('/api/admin/classrooms/')) {
                loads += 1;
                if (loads > 1) return new Promise(() => {});
                return Promise.resolve({ data: { classroom: { id: 'cls123', name: 'Python Level 1', students: [], course_assignments: [] } } });
            }
            return Promise.resolve({ data: { users: [] } });
        });
        client.post.mockResolvedValue({ data: { success: true, join_code: 'NEW456' } });
        showConfirm.mockResolvedValue(true);

        renderWithRouter(<AdminClassDashboard />);
        await screen.findByText('Python Level 1');
        fireEvent.click(screen.getByRole('tab', { name: 'People' }));
        fireEvent.click(screen.getByRole('button', { name: 'Enroll Student' }));
        fireEvent.click(screen.getByRole('button', { name: 'Regenerate Join Code' }));

        await waitFor(() => expect(loads).toBe(2));
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Regenerate Join Code' })).toBeInTheDocument();
    });

    it('shows the invite link the API returns in the invite modal', async () => {
        const joinUrl = 'https://app.example.test/join-class?code=ABC123';
        client.get.mockImplementation((url) => {
            if (url.includes('/join-code')) {
                return Promise.resolve({
                    data: { status: 'success', data: { join_code: 'ABC123', join_url: joinUrl } }
                });
            }
            if (url.includes('/api/admin/classrooms/')) {
                return Promise.resolve({
                    data: {
                        classroom: {
                            id: 'cls123',
                            name: 'Python Level 1',
                            students: [],
                            course_assignments: []
                        }
                    }
                });
            }
            if (url.includes('/api/admin/users')) {
                return Promise.resolve({ data: { users: [] } });
            }
            return Promise.resolve({ data: {} });
        });

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('tab', { name: 'People' }));
        fireEvent.click(screen.getByRole('button', { name: 'Enroll Student' }));

        expect(screen.getByText(joinUrl)).toBeInTheDocument();
    });

    it('displays Enable Sandbox button when sandbox_active is false and toggles it on', async () => {
        mockClassroomApi({
            id: 'cls123',
            name: 'Python Level 1',
            sandbox_active: false,
            students: [],
            course_assignments: []
        });

        client.post.mockImplementation((url) => {
            if (url.includes('/sandbox/toggle')) {
                return Promise.resolve({ data: { success: true, sandbox_active: true } });
            }
            return Promise.resolve({ data: {} });
        });

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });

        const enableBtn = screen.getByRole('button', { name: /Declare "All Tests Passed" \/ Enable Sandbox/i });
        expect(enableBtn).toBeInTheDocument();

        fireEvent.click(enableBtn);

        await waitFor(() => {
            expect(client.post).toHaveBeenCalledWith('/api/admin/classrooms/cls123/sandbox/toggle');
            expect(screen.getByText(/Sandbox Mode Active — All Tests Passed/i)).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /End Sandbox/i })).toBeInTheDocument();
        });
    });

    it('displays End Sandbox button when sandbox_active is true and toggles it off', async () => {
        mockClassroomApi({
            id: 'cls123',
            name: 'Python Level 1',
            sandbox_active: true,
            students: [],
            course_assignments: []
        });

        client.post.mockImplementation((url) => {
            if (url.includes('/sandbox/toggle')) {
                return Promise.resolve({ data: { success: true, sandbox_active: false } });
            }
            return Promise.resolve({ data: {} });
        });

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByText(/Sandbox Mode Active — All Tests Passed/i)).toBeInTheDocument();
        });

        const endBtn = screen.getByRole('button', { name: /End Sandbox/i });
        expect(endBtn).toBeInTheDocument();

        fireEvent.click(endBtn);

        await waitFor(() => {
            expect(client.post).toHaveBeenCalledWith('/api/admin/classrooms/cls123/sandbox/toggle');
            expect(screen.getByRole('button', { name: /Declare "All Tests Passed" \/ Enable Sandbox/i })).toBeInTheDocument();
        });
    });

    it('updates sandbox state live when sandbox_status_changed socket event is received', async () => {
        mockClassroomApi({
            id: 'cls123',
            name: 'Python Level 1',
            sandbox_active: false,
            students: [],
            course_assignments: []
        });

        renderWithRouter(<AdminClassDashboard />);

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /Declare "All Tests Passed" \/ Enable Sandbox/i })).toBeInTheDocument();
        });

        expect(socketListeners['sandbox_status_changed']).toBeDefined();
        act(() => {
            socketListeners['sandbox_status_changed']({
                classroom_id: 'cls123',
                sandbox_active: true,
            });
        });

        await waitFor(() => {
            expect(screen.getByText(/Sandbox Mode Active — All Tests Passed/i)).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /End Sandbox/i })).toBeInTheDocument();
        });
    });

    it('shows the reason the server gives when the sandbox cannot be toggled', async () => {
        mockClassroomApi({
            id: 'cls123',
            name: 'Python Level 1',
            sandbox_active: false,
            students: [],
            course_assignments: []
        });
        client.post.mockRejectedValueOnce({
            response: { status: 403, data: { status: 'error', data: null, error: 'Admin access required' } }
        });

        renderWithRouter(<AdminClassDashboard />);
        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: /Declare "All Tests Passed" \/ Enable Sandbox/i }));

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('Admin access required');
        });
    });

    it('shows the reason the server gives when a student cannot be unenrolled', async () => {
        mockClassroomApi(
            {
                id: 'cls123',
                name: 'Python Level 1',
                students: [{ id: 10, username: 'student1', nickname: 'John Doe', is_online: true }],
                course_assignments: []
            },
            [{ id: 10, username: 'student1', nickname: 'John Doe', role: 'student' }]
        );
        showConfirm.mockResolvedValue(true);
        client.post.mockRejectedValueOnce({
            response: { status: 404, data: { success: false, error: 'Student is not enrolled' } }
        });

        renderWithRouter(<AdminClassDashboard />);
        await waitFor(() => {
            expect(screen.getByText('Python Level 1')).toBeInTheDocument();
        });
        fireEvent.click(screen.getByRole('tab', { name: 'People' }));
        fireEvent.click(screen.getByRole('button', { name: /Remove/i }));

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('Student is not enrolled');
        });
    });

    describe('accessible names', () => {
        const classroom = {
            id: 'cls123',
            name: 'Python Level 1',
            students: [
                { id: 10, username: 'student1', nickname: 'John Doe', is_online: true },
                { id: 11, username: 'student2', nickname: 'Jane Doe', is_online: false },
            ],
            course_assignments: []
        };

        it('names the rename field and its save button, and saves the new name', async () => {
            mockClassroomApi(classroom);
            client.put.mockResolvedValue({ data: { success: true } });
            renderWithRouter(<AdminClassDashboard />);
            await screen.findByText('Python Level 1');

            fireEvent.click(screen.getByRole('button', { name: 'Edit classroom name' }));
            fireEvent.change(screen.getByRole('textbox', { name: 'Classroom name' }), { target: { value: 'Python Level 2' } });
            const save = screen.getByRole('button', { name: 'Save classroom name' });
            expect(save).toHaveAttribute('type', 'button');
            fireEvent.click(save);

            await waitFor(() => expect(client.put).toHaveBeenCalledWith(
                '/api/admin/classrooms/cls123',
                expect.objectContaining({ name: 'Python Level 2' })
            ));
        });

        it('tells screen readers whether each student on the roster is online, not just by the colour of a dot', async () => {
            mockClassroomApi(classroom, [
                { id: 10, username: 'student1', nickname: 'John Doe', role: 'student' },
                { id: 11, username: 'student2', nickname: 'Jane Doe', role: 'student' },
            ]);
            renderWithRouter(<AdminClassDashboard />);
            await screen.findByText('Python Level 1');

            fireEvent.click(screen.getByRole('tab', { name: 'People' }));

            const online = screen.getByText('John Doe').closest('.roster-item');
            const offline = screen.getByText('Jane Doe').closest('.roster-item');
            expect(within(online).getByRole('img', { name: 'Online' })).toHaveAttribute('title', 'Online');
            expect(within(offline).getByRole('img', { name: 'Offline' })).toHaveAttribute('title', 'Offline');
        });
    });

    describe('saving', () => {
        const classroom = { id: 'cls123', name: 'Python Level 1', language: 'python,html', students: [], course_assignments: [] };

        it('ignores a second language toggle until the first has been saved and shown', async () => {
            mockClassroomApi(classroom);
            let finish;
            client.put.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
            renderWithRouter(<AdminClassDashboard />);
            fireEvent.click(await screen.findByRole('tab', { name: 'Classwork' }));
            const python = screen.getByRole('button', { name: /^Python/ });
            const javascript = screen.getByRole('button', { name: /^JavaScript/ });

            fireEvent.click(python);
            fireEvent.click(javascript);

            expect(client.put).toHaveBeenCalledTimes(1);
            expect(javascript).toHaveAttribute('aria-disabled', 'true');

            client.put.mockResolvedValueOnce({ data: { success: true } });
            finish({ data: { success: true } });
            await waitFor(() => expect(javascript).toHaveAttribute('aria-disabled', 'false'));
            fireEvent.click(javascript);
            expect(client.put).toHaveBeenCalledTimes(2);
        });

        it('keeps the name field open and says why when the name is blank', async () => {
            mockClassroomApi(classroom);
            renderWithRouter(<AdminClassDashboard />);
            fireEvent.click(await screen.findByRole('button', { name: 'Edit classroom name' }));
            fireEvent.change(screen.getByLabelText('Classroom name'), { target: { value: '   ' } });

            fireEvent.click(screen.getByRole('button', { name: 'Save classroom name' }));

            expect(toast.error).toHaveBeenCalledWith('Classroom name is required.');
            expect(screen.getByLabelText('Classroom name')).toBeInTheDocument();
            expect(client.put).not.toHaveBeenCalled();
        });
    });
});
