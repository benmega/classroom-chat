import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import CourseProgress from './CourseProgress';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
    const actual = await vi.importActual('react-router-dom');
    return {
        ...actual,
        useNavigate: () => mockNavigate
    };
});

describe('CourseProgress', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('returns null if no total levels completed', () => {
        const target = { course_progress: null, cc_levels: 0, oz_levels: 0 };
        const { container } = render(<CourseProgress target={target} />, { wrapper: MemoryRouter });
        expect(container.firstChild).toBeNull();
    });

    it('renders courses correctly and navigates to tree', () => {
        const target = {
            slug: 'student1',
            cc_levels: 10,
            oz_levels: 5,
            course_progress: {
                codecombat: {
                    breakdown: [
                        { course_name: 'CS1', levels_completed: 5, levels_total: 10 },
                        { course_name: 'CS2', levels_completed: 10, levels_total: 10 }
                    ]
                },
                ozaria: {
                    breakdown: [
                        { course_name: 'Ozaria 1', course_id: 'ozaria-1', levels_completed: 2, levels_total: 5 }
                    ]
                }
            }
        };

        render(<CourseProgress target={target} />, { wrapper: MemoryRouter });

        expect(screen.getByText('Course Progress')).toBeInTheDocument();
        expect(screen.getByText('15')).toBeInTheDocument(); // total levels

        expect(screen.getByText('CS1')).toBeInTheDocument();
        expect(screen.getByText('Ozaria 1')).toBeInTheDocument();
        expect(screen.getByText('CS2')).toBeInTheDocument(); // completed course added

        // Navigate via header
        const header = screen.getByTitle('View Detailed Tree');
        fireEvent.click(header);
        expect(mockNavigate).toHaveBeenCalledWith('/course-progress/student1', { state: { target, highlightCourseName: null } });

        // Navigate via specific course
        const cs1 = screen.getByText('CS1').closest('.progress-item');
        fireEvent.click(cs1);
        expect(mockNavigate).toHaveBeenCalledWith('/course-progress/student1', { state: { target, highlightCourseName: 'CS1' } });
    });

    it('lists in-progress courses of later tracks before completed earlier ones', () => {
        const target = {
            slug: 'student1',
            cc_levels: 30,
            oz_levels: 2,
            course_progress: {
                codecombat: {
                    breakdown: [
                        { course_name: 'Done 1', levels_completed: 10, levels_total: 10 },
                        { course_name: 'Done 2', levels_completed: 10, levels_total: 10 },
                        { course_name: 'Done 3', levels_completed: 10, levels_total: 10 }
                    ]
                },
                ozaria: {
                    breakdown: [
                        { course_name: 'Ozaria Active', course_id: 'ozaria-1', levels_completed: 2, levels_total: 5 }
                    ]
                }
            }
        };

        render(<CourseProgress target={target} />, { wrapper: MemoryRouter });

        expect(screen.getByText('Ozaria Active')).toBeInTheDocument();
        expect(screen.getByText('Done 1')).toBeInTheDocument();
        expect(screen.getByText('Done 2')).toBeInTheDocument();
        expect(screen.queryByText('Done 3')).not.toBeInTheDocument();
    });

    it('links the "+" to the submit path, and has none without one', () => {
        const target = { slug: 'student1', cc_levels: 5, oz_levels: 0, course_progress: null };

        const { unmount } = render(<CourseProgress target={target} />, { wrapper: MemoryRouter });
        expect(screen.queryByTitle('Submit Challenge')).not.toBeInTheDocument();
        unmount();

        render(<CourseProgress target={target} submitPath="/course-progress/student1" />, { wrapper: MemoryRouter });
        expect(screen.getByTitle('Submit Challenge')).toHaveAttribute('href', '/course-progress/student1');
    });

    it('opens the submit page, not the tree, when Enter is pressed on the submit link', () => {
        const target = { slug: 'student1', cc_levels: 5, oz_levels: 0, course_progress: null };

        render(<CourseProgress target={target} submitPath="/course-progress/student1" />, { wrapper: MemoryRouter });

        const submit = screen.getByTitle('Submit Challenge');
        expect(fireEvent.keyDown(submit, { key: 'Enter' })).toBe(true);
        expect(mockNavigate).not.toHaveBeenCalled();

        // A native button: Enter and Space click it
        const tree = screen.getByRole('button', { name: 'Course Progress' });
        expect(tree.tagName).toBe('BUTTON');
        fireEvent.click(tree);
        expect(mockNavigate).toHaveBeenCalledTimes(1);
    });

    it('keeps the panel title a heading, with the submit link outside the button', () => {
        const target = { slug: 'student1', cc_levels: 5, oz_levels: 0, course_progress: null };

        render(<CourseProgress target={target} submitPath="/course-progress/student1" />, { wrapper: MemoryRouter });

        expect(screen.getByRole('heading', { name: 'Course Progress' })).toBeInTheDocument();
        expect(screen.getByTitle('Submit Challenge').closest('button, [role="button"]')).toBeNull();
    });

    it('handles parent view navigation', () => {
        const target = {
            slug: 'student1',
            cc_levels: 5,
            oz_levels: 0,
            course_progress: {
                codecombat: {
                    breakdown: [
                        { course_name: 'CS1', levels_completed: 5, levels_total: 10 }
                    ]
                }
            }
        };

        render(<CourseProgress target={target} isParentView={true} studentId="123" />, { wrapper: MemoryRouter });

        const header = screen.getByTitle('View Detailed Tree');
        fireEvent.click(header);
        expect(mockNavigate).toHaveBeenCalledWith('/parent/course-progress/student1', { state: { target, highlightCourseName: null } });
    });

    it('falls back to the student id in parent view when the target has no slug', () => {
        const target = { cc_levels: 5, course_progress: { codecombat: { breakdown: [{ course_name: 'CS1', levels_completed: 5, levels_total: 10 }] } } };

        render(<CourseProgress target={target} isParentView={true} studentId="123" />, { wrapper: MemoryRouter });

        fireEvent.click(screen.getByTitle('View Detailed Tree'));
        expect(mockNavigate).toHaveBeenCalledWith('/parent/course-progress/123', { state: { target, highlightCourseName: null } });
    });

    it('renders text when no courses started', () => {
        const target = {
            slug: 'student1',
            cc_levels: 1, // manually set total > 0 so it doesn't return null
            oz_levels: 0,
            course_progress: {
                codecombat: { breakdown: [] },
                ozaria: { breakdown: [] }
            }
        };

        render(<CourseProgress target={target} />, { wrapper: MemoryRouter });

        expect(screen.getByText('No courses started yet.')).toBeInTheDocument();
    });

    it('shows progress for a 3D-only student with a 3D bar style', () => {
        const target = {
            slug: 'student3d',
            cc_levels: 0,
            oz_levels: 0,
            td_levels: 4,
            course_progress: {
                codecombat: { breakdown: [] },
                ozaria: { breakdown: [] },
                '3d-modeling': {
                    levels_completed: 4,
                    breakdown: [
                        { course_name: 'TinkerCAD 1', course_id: '3d-1', levels_completed: 4, levels_total: 8 }
                    ]
                }
            }
        };

        const { container } = render(<CourseProgress target={target} />, { wrapper: MemoryRouter });

        expect(container.firstChild).not.toBeNull();
        expect(screen.getByText('TinkerCAD 1')).toBeInTheDocument();
        expect(screen.getByText('50%')).toBeInTheDocument();
        expect(screen.getByText('4')).toBeInTheDocument(); // total levels
        const fill = container.querySelector('.progress-fill');
        expect(fill).toHaveClass('td');
        expect(fill).not.toHaveClass('ozaria');
    });

    it('derives 3D levels from course_progress when td_levels is absent', () => {
        const target = {
            slug: 'student3d',
            course_progress: {
                '3d-modeling': {
                    levels_completed: 2,
                    breakdown: [
                        { course_name: 'Blender 1', course_id: '3d-2', levels_completed: 2, levels_total: 4 }
                    ]
                }
            }
        };

        render(<CourseProgress target={target} />, { wrapper: MemoryRouter });
        expect(screen.getByText('Blender 1')).toBeInTheDocument();
    });
});
