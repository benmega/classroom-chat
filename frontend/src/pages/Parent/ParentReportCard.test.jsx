import React from 'react';

import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import ParentReportCard from './ParentReportCard';
import client from '../../api/client';
// eslint-disable-next-line
import toast from 'react-hot-toast';

vi.mock('../../api/client');
vi.mock('react-hot-toast');
vi.mock('react-chartjs-2', () => ({
    Line: () => <div data-testid="line-chart" />,
    Bar: () => <div data-testid="bar-chart" />
}));
vi.mock('../../components/common/DesktopNotice', () => ({
    default: () => <div data-testid="desktop-notice" />
}));

const mockReport = {
    username: 'student1',
    nickname: 'Bob',
    profile_picture_url: '/user/profile_pictures/pfp2.jpg',
    unlocked_achievements: [],
    projects: [],
    notes: [],
    course_progress: { codecombat: { levels_completed: 3 }, ozaria: { levels_completed: 1 } }
};

const mockHistory = {
    duck_history: { labels: ['Aug 1'], data: [5] },
    challenge_history: { labels: ['Aug 1'], data: [1] },
    recent_events: [],
    current_balance: 5,
    has_any_activity_ever: true
};

const attempt = (overrides = {}) => ({
    id: 5,
    status: 'submitted',
    quiz: { slug: 'grade-3-5', title: 'Olympiad 3-5' },
    student: { id: 1, username: 'student1', nickname: 'Bob' },
    started_at: '2026-03-04T10:00:00Z',
    submitted_at: '2026-03-04T10:20:00Z',
    elapsed_seconds: 1200,
    correct: 24,
    total: 30,
    score_percent: 80,
    ...overrides,
});

// Serves the report and history, plus the student's test attempts (none by default)
const serve = ({ report = mockReport, history = mockHistory, attempts = [], attemptsError = null } = {}) => {
    client.get.mockImplementation((url) => {
        if (url.includes('/report')) return Promise.resolve({ data: { data: report } });
        if (url.includes('/history')) return Promise.resolve({ data: { data: history } });
        if (url.includes('/api/quizzes/students/')) {
            return attemptsError
                ? Promise.reject(attemptsError)
                : Promise.resolve({ data: { data: { student: { id: 1 }, attempts } } });
        }
        return Promise.reject(new Error('Not found'));
    });
};

const renderCard = () =>
    render(
        <MemoryRouter initialEntries={['/parent/report/1']}>
            <Routes>
                <Route path="/parent/report/:studentId" element={<ParentReportCard />} />
            </Routes>
        </MemoryRouter>
    );

describe('ParentReportCard Component', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        serve();
    });

    it('clears an error when another child is opened', async () => {
        client.get.mockImplementation((url) => {
            if (url.includes('/student/1/report')) return Promise.reject(new Error('boom'));
            if (url.includes('/report')) return Promise.resolve({ data: { data: mockReport } });
            if (url.includes('/history')) return Promise.resolve({ data: { data: mockHistory } });
            return Promise.reject(new Error('Not found'));
        });
        const Next = () => {
            const navigate = useNavigate();
            return <button onClick={() => navigate('/parent/report/2')}>Next</button>;
        };
        render(
            <MemoryRouter initialEntries={['/parent/report/1']}>
                <Next />
                <Routes>
                    <Route path="/parent/report/:studentId" element={<ParentReportCard />} />
                </Routes>
            </MemoryRouter>
        );

        expect(await screen.findByText('Unable to Load Report')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Next' }));

        await waitFor(() => expect(screen.queryByText('Unable to Load Report')).not.toBeInTheDocument());
        expect(client.get.mock.calls.filter(([url]) => url.includes('/student/1/report'))).toHaveLength(1);
    });

    it('shows the day an achievement was earned from a UTC timestamp, with or without the UTC mark', async () => {
        const report = {
            ...mockReport,
            unlocked_achievements: [
                { id: 1, name: 'Marked', slug: 'marked', earned_at: '2024-05-01T23:30:00Z' },
                { id: 2, name: 'Bare', slug: 'bare', earned_at: '2024-05-01T23:30:00' },
            ],
        };
        client.get.mockImplementation((url) => {
            if (url.includes('/report')) return Promise.resolve({ data: { data: report } });
            if (url.includes('/history')) return Promise.resolve({ data: { data: mockHistory } });
            return Promise.reject(new Error('Not found'));
        });

        render(
            <MemoryRouter initialEntries={['/parent/report/1']}>
                <Routes>
                    <Route path="/parent/report/:studentId" element={<ParentReportCard />} />
                </Routes>
            </MemoryRouter>
        );

        const expected = `Earned ${new Date('2024-05-01T23:30:00Z').toLocaleDateString()}`;
        expect(await screen.findAllByText(expected)).toHaveLength(2);
    });

    it('does not show the empty state for a 3D-only student', async () => {
        const threeDReport = {
            ...mockReport,
            td_levels: 3,
            cc_levels: 0,
            oz_levels: 0,
            slug: 'student3d',
            course_progress: {
                codecombat: { levels_completed: 0, breakdown: [] },
                ozaria: { levels_completed: 0, breakdown: [] },
                '3d-modeling': {
                    levels_completed: 3,
                    breakdown: [
                        { course_name: 'TinkerCAD 1', course_id: '3d-1', levels_completed: 3, levels_total: 6 }
                    ]
                }
            }
        };
        client.get.mockImplementation((url) => {
            if (url.includes('/report')) return Promise.resolve({ data: { data: threeDReport } });
            if (url.includes('/history')) {
                return Promise.resolve({
                    data: { data: { duck_history: { labels: [], data: [] }, challenge_history: { labels: [], data: [] }, recent_events: [] } }
                });
            }
            return Promise.reject(new Error('Not found'));
        });

        render(
            <MemoryRouter initialEntries={['/parent/report/1']}>
                <Routes>
                    <Route path="/parent/report/:studentId" element={<ParentReportCard />} />
                </Routes>
            </MemoryRouter>
        );

        expect(await screen.findByText('TinkerCAD 1')).toBeInTheDocument();
        expect(screen.queryByText(/You'll be able to see your child's activity here/i)).not.toBeInTheDocument();
    });

    it('opens a note from the Digital Notebook, steps through the notes and closes', async () => {
        const notes = [1, 2, 3].map((id) => ({ id, url: `/uploads/note${id}.png` }));
        serve({ report: { ...mockReport, notes } });
        renderCard();

        fireEvent.click(await screen.findByRole('button', { name: 'View note 2' }));
        const viewer = within(await screen.findByRole('dialog', { name: 'Note viewer' }));
        const next = viewer.getByRole('button', { name: 'Next note' });
        const previous = viewer.getByRole('button', { name: 'Previous note' });
        expect(viewer.getByRole('status')).toHaveTextContent('Note 2 of 3');

        fireEvent.click(next);
        expect(viewer.getByRole('status')).toHaveTextContent('Note 3 of 3');
        fireEvent.click(next);
        expect(viewer.getByRole('status')).toHaveTextContent('Note 1 of 3');
        fireEvent.click(previous);
        expect(viewer.getByRole('status')).toHaveTextContent('Note 3 of 3');
        fireEvent.click(previous);
        expect(viewer.getByRole('status')).toHaveTextContent('Note 2 of 3');

        fireEvent.click(viewer.getByRole('button', { name: 'Close slideshow' }));
        expect(screen.queryByRole('dialog', { name: 'Note viewer' })).not.toBeInTheDocument();
    });

    describe('Tests section', () => {
        it('is hidden when the student has no attempts', async () => {
            renderCard();
            expect(await screen.findByText('Bob')).toBeInTheDocument();
            await waitFor(() => expect(client.get).toHaveBeenCalledWith('/api/quizzes/students/1/attempts'));
            expect(screen.queryByRole('heading', { name: /Tests/ })).not.toBeInTheDocument();
        });

        it('is hidden, with a retry, when the attempts request fails', async () => {
            serve({ attemptsError: { response: { status: 403 } } });
            renderCard();
            expect(await screen.findByText('Bob')).toBeInTheDocument();
            await waitFor(() => expect(client.get).toHaveBeenCalledWith('/api/quizzes/students/1/attempts'));
            expect(screen.queryByRole('heading', { name: /Tests/ })).not.toBeInTheDocument();
            expect(await screen.findByText(/Could not load tests/)).toBeInTheDocument();

            serve({ attempts: [attempt()] });
            fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
            expect(await screen.findByRole('heading', { name: /Tests/ })).toBeInTheDocument();
            expect(screen.queryByText(/Could not load/)).not.toBeInTheDocument();
        });

        it('drops the previous child\'s tests while the next child\'s load', async () => {
            client.get.mockImplementation((url) => {
                if (url.includes('/report')) return Promise.resolve({ data: { data: mockReport } });
                if (url.includes('/history')) return Promise.resolve({ data: { data: mockHistory } });
                if (url.includes('/api/quizzes/students/1/')) {
                    return Promise.resolve({ data: { data: { student: { id: 1 }, attempts: [attempt()] } } });
                }
                if (url.includes('/api/quizzes/students/2/')) return new Promise(() => {});
                return Promise.reject(new Error('Not found'));
            });
            const Next = () => {
                const navigate = useNavigate();
                return <button onClick={() => navigate('/parent/report/2')}>Next</button>;
            };
            render(
                <MemoryRouter initialEntries={['/parent/report/1']}>
                    <Next />
                    <Routes>
                        <Route path="/parent/report/:studentId" element={<ParentReportCard />} />
                    </Routes>
                </MemoryRouter>
            );
            expect(await screen.findByRole('link', { name: /Olympiad 3-5/ })).toBeInTheDocument();

            fireEvent.click(screen.getByRole('button', { name: 'Next' }));

            await waitFor(() => expect(client.get).toHaveBeenCalledWith('/api/quizzes/students/2/attempts'));
            expect(await screen.findByText('Bob')).toBeInTheDocument();
            expect(screen.queryByRole('link', { name: /Olympiad 3-5/ })).not.toBeInTheDocument();
        });

        it('shows a failed history, not the welcome state', async () => {
            client.get.mockImplementation((url) => {
                if (url.includes('/report')) return Promise.resolve({ data: { data: { ...mockReport, course_progress: {} } } });
                if (url.includes('/history')) return Promise.reject({ response: { status: 500 } });
                return Promise.resolve({ data: { data: { student: { id: 1 }, attempts: [] } } });
            });
            renderCard();
            expect(await screen.findByText(/Could not load activity/)).toBeInTheDocument();
            expect(screen.queryByText(/Welcome to the classroom chat/)).not.toBeInTheDocument();
        });

        it('lists submitted attempts with score and percent, linked to the result', async () => {
            serve({ attempts: [attempt(), attempt({ id: 4, quiz: { slug: 'g', title: 'Olympiad 6-8' }, correct: 9, total: 30, score_percent: 30 })] });
            renderCard();

            expect(await screen.findByRole('heading', { name: /Tests/ })).toBeInTheDocument();
            const first = screen.getByRole('link', { name: /Olympiad 3-5/ });
            expect(first).toHaveAttribute('href', '/parent/tests/results/5');
            expect(first).toHaveTextContent('24/30');
            expect(first).toHaveTextContent('80%');
            expect(first).toHaveTextContent(new Date('2026-03-04T10:20:00Z').toLocaleDateString());
            const second = screen.getByRole('link', { name: /Olympiad 6-8/ });
            expect(second).toHaveAttribute('href', '/parent/tests/results/4');
            expect(second).toHaveTextContent('9/30');
            expect(second).toHaveTextContent('30%');
        });

        it('shows an unfinished attempt as In progress, without a link', async () => {
            serve({
                attempts: [attempt({ id: 6, status: 'in_progress', submitted_at: null, correct: null, score_percent: null, quiz: { slug: 'g', title: 'Olympiad 9-11' } })],
            });
            renderCard();

            expect(await screen.findByText('Olympiad 9-11')).toBeInTheDocument();
            expect(screen.getByText('In progress')).toBeInTheDocument();
            expect(screen.queryByRole('link', { name: /Olympiad 9-11/ })).not.toBeInTheDocument();
        });

        it('replaces the welcome state when the only activity is test attempts', async () => {
            serve({
                report: { ...mockReport, course_progress: {} },
                history: { duck_history: { labels: [], data: [] }, challenge_history: { labels: [], data: [] }, recent_events: [] },
                attempts: [attempt()],
            });
            renderCard();

            expect(await screen.findByRole('link', { name: /Olympiad 3-5/ })).toBeInTheDocument();
            expect(screen.queryByText(/You'll be able to see your child's activity here/i)).not.toBeInTheDocument();
        });
    });
});
