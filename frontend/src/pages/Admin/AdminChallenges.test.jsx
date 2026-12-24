import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import AdminChallenges from './AdminChallenges';
import client from '../../api/client';
import toast from 'react-hot-toast';
import { showConfirm } from '../../utils/confirm';

vi.mock('../../api/client', () => ({
    default: {
        get: vi.fn(),
        post: vi.fn(),
        put: vi.fn(),
        delete: vi.fn(),
    },
}));

vi.mock('react-hot-toast', () => ({
    default: {
        success: vi.fn(),
        error: vi.fn(),
    },
}));

vi.mock('../../utils/confirm', () => ({
    showConfirm: vi.fn(),
}));

const challenges = [
    { id: 1, name: 'Loops', slug: 'loops', value: 2 },
    { id: 2, name: 'Arrays', slug: 'arrays', value: 3 },
];

const rejection = (data, status = 400) => ({ response: { status, data } });

describe('AdminChallenges', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        client.get.mockReset();
        client.post.mockReset();
        client.put.mockReset();
        client.delete.mockReset();
        showConfirm.mockResolvedValue(true);
        client.get.mockImplementation((url) => {
            if (url.includes('/api/admin/crud/courses')) {
                return Promise.resolve({ data: { data: [{ id: 'cs1', name: 'CS One', domain: 'codecombat.com' }] } });
            }
            if (url.includes('/api/admin/challenges/all_grouped')) {
                return Promise.resolve({ data: { data: { challenges: { cs1: challenges } } } });
            }
            return Promise.resolve({ data: {} });
        });
    });

    const openCourse = async () => {
        render(<AdminChallenges />);
        fireEvent.click(await screen.findByText('CS One'));
        await screen.findByText('Loops');
    };

    it('lists the challenges of a course', async () => {
        await openCourse();

        expect(screen.getByText('Arrays')).toBeInTheDocument();
        expect(screen.getByText('loops')).toBeInTheDocument();
    });

    it('deletes a challenge after confirmation and reloads the list', async () => {
        client.delete.mockResolvedValueOnce({ data: { data: { message: 'Challenge deleted.' } } });
        await openCourse();
        const loadsBefore = client.get.mock.calls.filter(([url]) => url.includes('all_grouped')).length;

        fireEvent.click(screen.getAllByTitle('Delete Challenge')[0]);

        await waitFor(() => expect(client.delete).toHaveBeenCalledWith('/api/admin/challenges/1'));
        expect(showConfirm).toHaveBeenCalledWith(
            'Are you sure you want to delete challenge "Loops"?',
            { title: 'Delete Challenge', destructive: true }
        );
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Challenge deleted.'));
        await waitFor(() => {
            expect(client.get.mock.calls.filter(([url]) => url.includes('all_grouped')).length).toBeGreaterThan(loadsBefore);
        });
    });

    it('does not delete a challenge when the confirmation is cancelled', async () => {
        showConfirm.mockResolvedValue(false);
        await openCourse();

        fireEvent.click(screen.getAllByTitle('Delete Challenge')[0]);

        await waitFor(() => expect(showConfirm).toHaveBeenCalledTimes(1));
        expect(client.delete).not.toHaveBeenCalled();
    });

    it('shows the reason the server gives when a challenge cannot be deleted', async () => {
        client.delete.mockRejectedValueOnce(rejection({ status: 'error', data: null, error: 'Challenge not found' }, 404));
        await openCourse();

        fireEvent.click(screen.getAllByTitle('Delete Challenge')[0]);

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Challenge not found'));
        expect(screen.getByText('Loops')).toBeInTheDocument();
    });

    it('falls back to a generic message when a deletion fails without a body', async () => {
        client.delete.mockRejectedValueOnce(new Error('Network Error'));
        await openCourse();

        fireEvent.click(screen.getAllByTitle('Delete Challenge')[0]);

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to delete challenge.'));
    });

    it('shows the reason the server gives when a challenge cannot be saved', async () => {
        client.post.mockRejectedValueOnce(rejection({ success: false, message: 'Challenge slug already exists' }, 409));
        await openCourse();

        fireEvent.click(screen.getByRole('button', { name: /Add Challenge/ }));
        fireEvent.change(screen.getByLabelText(/Challenge Name/), { target: { value: 'Functions' } });
        fireEvent.change(screen.getByLabelText(/Slug/), { target: { value: 'loops' } });
        fireEvent.submit(screen.getByRole('button', { name: 'Save Challenge' }).closest('form'));

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Challenge slug already exists'));
        expect(client.post).toHaveBeenCalledWith('/api/admin/challenges/add', expect.objectContaining({ name: 'Functions', slug: 'loops', course_id: 'cs1' }));
    });

    it('shows the reason the server gives when a course cannot be added', async () => {
        client.post.mockRejectedValueOnce(rejection({ status: 'error', data: null, error: 'Course already exists' }, 409));
        render(<AdminChallenges />);
        await screen.findByText('CS One');

        fireEvent.click(screen.getByRole('button', { name: /Add Course/ }));
        fireEvent.change(screen.getByLabelText(/Course ID/), { target: { value: 'cs1' } });
        fireEvent.change(screen.getByLabelText(/Course Name/), { target: { value: 'CS One' } });
        fireEvent.submit(screen.getByRole('button', { name: 'Save Course' }).closest('form'));

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Course already exists'));
    });

    it('moves a challenge down with its button and saves the new order', async () => {
        client.put.mockResolvedValueOnce({ data: {} });
        await openCourse();

        fireEvent.click(screen.getByRole('button', { name: 'Move challenge Loops down' }));

        await waitFor(() => expect(client.put).toHaveBeenCalledWith('/api/admin/challenges/reorder', {
            updates: [{ id: 2, sequence: 1 }, { id: 1, sequence: 2 }],
        }));
        const rows = document.querySelectorAll('.challenge-list-item');
        expect(rows[0]).toHaveTextContent('Arrays');
    });

    it('cannot move the first challenge up or the last one down', async () => {
        await openCourse();

        expect(screen.getByRole('button', { name: 'Move challenge Loops up' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Move challenge Arrays down' })).toBeDisabled();
    });

    it('names the open course', async () => {
        await openCourse();

        expect(screen.getByRole('heading', { name: 'CS One' })).toBeInTheDocument();
    });

    it('sends no sequence for a challenge added without one', async () => {
        client.post.mockResolvedValueOnce({ data: { data: { message: 'Challenge added.' } } });
        await openCourse();

        fireEvent.click(screen.getByRole('button', { name: /Add Challenge/ }));
        fireEvent.change(screen.getByLabelText(/Challenge Name/), { target: { value: 'Functions' } });
        fireEvent.change(screen.getByLabelText(/Slug/), { target: { value: 'functions' } });
        fireEvent.submit(screen.getByRole('button', { name: 'Save Challenge' }).closest('form'));

        await waitFor(() => expect(client.post).toHaveBeenCalledWith(
            '/api/admin/challenges/add',
            expect.objectContaining({ slug: 'functions', sequence: null })
        ));
    });

    it('offers a retry instead of bare course ids when the courses fail to load', async () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        let coursesCalls = 0;
        client.get.mockImplementation((url) => {
            if (url.includes('/api/admin/crud/courses')) {
                coursesCalls += 1;
                return coursesCalls === 1
                    ? Promise.reject(new Error('down'))
                    : Promise.resolve({ data: { data: [{ id: 'cs1', name: 'CS One', domain: 'codecombat.com' }] } });
            }
            return Promise.resolve({ data: { data: { challenges: { cs1: challenges } } } });
        });
        render(<AdminChallenges />);

        expect(await screen.findByText(/Failed to load courses\./)).toBeInTheDocument();
        expect(screen.queryByText('cs1')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

        expect(await screen.findByText('CS One')).toBeInTheDocument();
        consoleError.mockRestore();
    });

    it('shows the reason the server gives when a new order cannot be saved', async () => {
        client.put.mockRejectedValueOnce(rejection({ status: 'error', data: null, error: 'Admin access required' }, 403));
        await openCourse();
        const rows = document.querySelectorAll('.challenge-list-item');

        fireEvent.dragStart(rows[0]);
        fireEvent.dragEnter(rows[1]);
        fireEvent.drop(rows[1]);
        fireEvent.dragEnd(rows[0]);

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Admin access required'));
        expect(client.put).toHaveBeenCalledWith('/api/admin/challenges/reorder', {
            updates: [{ id: 2, sequence: 1 }, { id: 1, sequence: 2 }],
        });
    });

    it('reloads the saved order when a new order cannot be saved', async () => {
        client.put.mockRejectedValueOnce(rejection({ status: 'error', data: null, error: 'Admin access required' }, 403));
        await openCourse();
        const loadsBefore = client.get.mock.calls.filter(([url]) => url.includes('all_grouped')).length;
        const rows = document.querySelectorAll('.challenge-list-item');

        fireEvent.dragStart(rows[0]);
        fireEvent.dragEnter(rows[1]);
        fireEvent.drop(rows[1]);
        fireEvent.dragEnd(rows[0]);

        await waitFor(() => expect(client.get.mock.calls.filter(([url]) => url.includes('all_grouped')).length).toBe(loadsBefore + 1));
    });

    it('keeps the order and saves nothing when a drag is cancelled', async () => {
        await openCourse();
        const rows = document.querySelectorAll('.challenge-list-item');

        fireEvent.dragStart(rows[0]);
        fireEvent.dragEnter(rows[1]);
        fireEvent.dragEnd(rows[0]);

        expect(client.put).not.toHaveBeenCalled();
        const names = [...document.querySelectorAll('.challenge-list-item')].map((r) => r.textContent);
        expect(names[0]).toContain('Loops');
        expect(names[1]).toContain('Arrays');
    });

    describe('fractional values', () => {
        it('accepts a fractional value in the challenge form and sends it on', async () => {
            client.post.mockResolvedValueOnce({ data: { data: { message: 'Challenge added.' } } });
            await openCourse();

            fireEvent.click(screen.getByRole('button', { name: /Add Challenge/ }));
            fireEvent.change(screen.getByLabelText(/Challenge Name/), { target: { value: 'Half Way' } });
            fireEvent.change(screen.getByLabelText(/Slug/), { target: { value: 'half-way' } });
            const value = screen.getByLabelText('Value');
            fireEvent.change(value, { target: { value: '1.5' } });

            expect(value).toHaveAttribute('step', 'any');
            expect(value).toBeValid();
            fireEvent.submit(screen.getByRole('button', { name: 'Save Challenge' }).closest('form'));

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Challenge added.'));
            expect(client.post).toHaveBeenCalledWith('/api/admin/challenges/add', expect.objectContaining({ slug: 'half-way', value: '1.5' }));
        });

        it('shows why the server turned down a row of an imported CSV', async () => {
            client.post.mockResolvedValueOnce({ data: { status: 'success', data: { message: 'Skipped 1.', skipped: 1, errors: ['Unknown course: cs9 (challenge: Lost)'] } } });
            await openCourse();
            fireEvent.click(screen.getByRole('button', { name: /Bulk Import/ }));

            fireEvent.change(document.getElementById('csv-upload'), { target: { files: [new File(['name,slug,course_id\nLost,lost,cs9\n'], 'levels.csv', { type: 'text/csv' })] } });
            fireEvent.click(await screen.findByRole('button', { name: 'Import 1 Challenges' }));

            expect(await screen.findByText('Unknown course: cs9 (challenge: Lost)')).toBeInTheDocument();
            expect(screen.getByText('Skipped 1.')).toBeInTheDocument();
        });

        it('keeps the fractional part of values in an imported CSV', async () => {
            client.post.mockResolvedValueOnce({ data: { data: { message: 'Challenges imported.', added: 4, skipped: 0, errors: [] } } });
            await openCourse();
            fireEvent.click(screen.getByRole('button', { name: /Bulk Import/ }));
            const csv = 'name,slug,course_id,value\nHalf Way,half-way,cs1,1.5\nWhole,whole,cs1,2\nBlank,blank,cs1,\nWords,words,cs1,lots\n';

            fireEvent.change(document.getElementById('csv-upload'), { target: { files: [new File([csv], 'levels.csv', { type: 'text/csv' })] } });
            fireEvent.click(await screen.findByRole('button', { name: 'Import 4 Challenges' }));

            await waitFor(() => expect(client.post).toHaveBeenCalledWith('/api/admin/challenges/bulk_add', expect.anything()));
            const { challenges } = client.post.mock.calls[0][1];
            expect(challenges.map((c) => [c.slug, c.value])).toEqual([['half-way', 1.5], ['whole', 2], ['blank', 1], ['words', 1]]);
        });
    });

    it('stays open with the skipped count and row errors of a bulk import', async () => {
        const message = 'Successfully added 1 challenges. Skipped 2 existing or invalid entries.';
        client.post.mockResolvedValueOnce({ data: { status: 'success', data: { message, added: 1, skipped: 2, errors: ['Invalid value for challenge: Words'] } } });
        await openCourse();
        fireEvent.click(screen.getByRole('button', { name: /Bulk Import/ }));
        fireEvent.change(document.getElementById('csv-upload'), { target: { files: [new File(['name,slug,course_id\nHalf Way,half-way,cs1\n'], 'levels.csv', { type: 'text/csv' })] } });
        fireEvent.click(await screen.findByRole('button', { name: 'Import 1 Challenges' }));

        expect(await screen.findByText(message)).toBeInTheDocument();
        expect(screen.getByText('Invalid value for challenge: Words')).toBeInTheDocument();
        expect(toast.success).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Close', exact: true })).toBeInTheDocument();
    });

    it('drops the rows of an earlier file when a later file has no valid challenges', async () => {
        await openCourse();
        fireEvent.click(screen.getByRole('button', { name: /Bulk Import/ }));
        const upload = (csv, name) => fireEvent.change(document.getElementById('csv-upload'), { target: { files: [new File([csv], name, { type: 'text/csv' })] } });

        upload('name,slug,course_id\nHalf Way,half-way,cs1\n', 'good.csv');
        await screen.findByRole('button', { name: 'Import 1 Challenges' });

        upload('title,code\nHalf Way,half-way\n', 'bad.csv');

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('No valid challenges')));
        expect(screen.queryByRole('button', { name: 'Import 1 Challenges' })).not.toBeInTheDocument();
        fireEvent.submit(screen.getByRole('button', { name: /Import\s+Challenges/ }).closest('form'));
        expect(client.post).not.toHaveBeenCalled();
    });

    describe('keyboard', () => {
        it('names each delete button after its challenge', async () => {
            await openCourse();

            expect(screen.getByRole('button', { name: 'Delete challenge Loops' })).toHaveAttribute('title', 'Delete Challenge');
            expect(screen.getByRole('button', { name: 'Delete challenge Arrays' })).toBeInTheDocument();
        });

        it.each([
            ['Enter', '{Enter}'],
            ['Space', ' '],
        ])('opens the editor when %s is pressed on a challenge name', async (_label, key) => {
            const user = userEvent.setup();
            await openCourse();

            screen.getByRole('button', { name: 'Loops' }).focus();
            await user.keyboard(key);

            expect(screen.getByRole('dialog', { name: 'Edit Challenge' })).toBeInTheDocument();
            expect(screen.getByLabelText(/Challenge Name/)).toHaveValue('Loops');
        });

        it.each([
            ['Enter', '{Enter}'],
            ['Space', ' '],
        ])('deletes, rather than opening the editor, when %s is pressed on the delete button', async (_label, key) => {
            const user = userEvent.setup();
            client.delete.mockResolvedValueOnce({ data: { data: { message: 'Challenge deleted.' } } });
            await openCourse();

            screen.getByRole('button', { name: 'Delete challenge Loops' }).focus();
            await user.keyboard(key);

            await waitFor(() => expect(client.delete).toHaveBeenCalledWith('/api/admin/challenges/1'));
            expect(showConfirm).toHaveBeenCalledTimes(1);
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });

        it('tabs from a challenge name to its move buttons and then its delete button, with nothing inert in between', async () => {
            const user = userEvent.setup();
            await openCourse();
            const row = document.querySelector('.challenge-list-item');
            expect(row).not.toHaveAttribute('role');
            expect(row.querySelector('.drag-handle')).toHaveAttribute('aria-hidden', 'true');

            screen.getByRole('button', { name: 'Loops' }).focus();
            await user.tab();
            // The first row cannot move up, so that button is skipped
            expect(screen.getByRole('button', { name: 'Move challenge Loops down' })).toHaveFocus();
            await user.tab();

            expect(screen.getByRole('button', { name: 'Delete challenge Loops' })).toHaveFocus();
        });

        it('still ignores a click on the drag handle', async () => {
            await openCourse();

            fireEvent.click(document.querySelector('.drag-handle'));

            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });
    });

    it.each([
        ['Medium', 'Medium'],
        ['HARD', 'Hard'],
        ['expert', 'expert'],
    ])('shows a stored difficulty of %s and saves it unchanged', async (stored, shown) => {
        const get = client.get.getMockImplementation();
        client.get.mockImplementation((url) => (url.includes('all_grouped')
            ? Promise.resolve({ data: { data: { challenges: { cs1: [{ id: 1, name: 'Loops', slug: 'loops', course_id: 'cs1', value: 2, difficulty: stored }] } } } })
            : get(url)));
        client.put.mockResolvedValueOnce({ data: {} });
        await openCourse();

        fireEvent.click(screen.getByRole('button', { name: 'Loops' }));
        const select = screen.getByLabelText('Difficulty');
        expect(select).toHaveDisplayValue(shown);
        fireEvent.submit(select.closest('form'));

        await waitFor(() => expect(client.put).toHaveBeenCalledWith('/api/admin/challenges/edit/1', expect.objectContaining({ difficulty: stored })));
    });

    const serve = (list) => {
        const get = client.get.getMockImplementation();
        client.get.mockImplementation((url) => (url.includes('all_grouped')
            ? Promise.resolve({ data: { data: { challenges: { cs1: list } } } })
            : get(url)));
    };

    it('shows the stored sequence rather than the position in the list', async () => {
        serve([{ ...challenges[0], sequence: 10 }, { ...challenges[1], sequence: null }]);
        await openCourse();

        const meta = [...document.querySelectorAll('.challenge-list-meta')].map((m) => m.textContent);
        expect(meta[0]).toContain('Seq: 10 ');
        expect(meta[1]).toContain('Seq: \u2014 ');
    });

    it.each([0.5, 0])('saves an edit of a challenge worth %s without changing its value', async (stored) => {
        serve([{ id: 1, name: 'Loops', slug: 'loops', course_id: 'cs1', value: stored }]);
        client.put.mockResolvedValueOnce({ data: {} });
        await openCourse();

        fireEvent.click(screen.getByRole('button', { name: 'Loops' }));
        const value = screen.getByLabelText('Value');
        expect(value).toHaveValue(stored);
        expect(value).toBeValid();
        fireEvent.submit(value.closest('form'));

        await waitFor(() => expect(client.put).toHaveBeenCalledWith('/api/admin/challenges/edit/1', expect.objectContaining({ value: String(stored) })));
    });

    describe('a file with bad rows', () => {
        const upload = async (csv) => {
            await openCourse();
            fireEvent.click(screen.getByRole('button', { name: /Bulk Import/ }));
            fireEvent.change(document.getElementById('csv-upload'), { target: { files: [new File([csv], 'levels.csv', { type: 'text/csv' })] } });
        };

        it('says which rows lack a name, slug or course ID, counting blank lines', async () => {
            await upload('name,slug,course_id\n\nHalf Way,half-way,cs1\n,no-name,cs1\nNo Course,no-course,\n');

            expect(await screen.findByText('2 rows skipped: no name, slug or course ID')).toBeInTheDocument();
            expect(screen.getByRole('list', { name: 'Rejected rows' })).toHaveTextContent('Row 4Row 5');
            expect(screen.getByRole('button', { name: 'Import 1 Challenges' })).toBeInTheDocument();
        });

        it('imports nothing when an unquoted comma shifts a row', async () => {
            await upload('name,slug,course_id,value\nHalf Way,half-way,cs1,1\nLoops, again,loops,cs1,1\n');

            expect(await screen.findByText('File not imported')).toBeInTheDocument();
            expect(screen.getByRole('list', { name: 'Rejected rows' })).toHaveTextContent('Row 3: more cells than the header');
            expect(screen.queryByRole('button', { name: /Import \d+ Challenges/ })).not.toBeInTheDocument();
        });
    });
});

describe('AdminChallenges - 3D Modeling domain', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        client.get.mockReset();
        client.post.mockReset();
        client.put.mockReset();
        client.delete.mockReset();
        client.get.mockImplementation((url) => {
            if (url.includes('/api/admin/crud/courses')) {
                return Promise.resolve({
                    data: { data: [{ id: '3d-1', name: 'TinkerCAD 1', domain: '3d-modeling' }] }
                });
            }
            if (url.includes('/api/admin/challenges/all_grouped')) {
                return Promise.resolve({
                    data: {
                        data: {
                            challenges: {
                                '3d-1': [{
                                    id: 11, name: 'Make a Cube', slug: 'make-a-cube', course_id: '3d-1',
                                    domain: '3d-modeling', difficulty: 'easy', value: 2, sequence: 1, description: ''
                                }]
                            }
                        }
                    }
                });
            }
            return Promise.resolve({ data: {} });
        });
    });

    it('keeps the 3d-modeling domain when editing a 3D challenge', async () => {
        render(<AdminChallenges />);

        const courseCard = await screen.findByRole('button', { name: /TinkerCAD 1/i });
        fireEvent.click(courseCard);

        fireEvent.click(await screen.findByText('Make a Cube'));

        const domainSelect = await screen.findByLabelText('Domain');
        expect(domainSelect).toHaveValue('3d-modeling');
        expect(screen.getAllByRole('option', { name: '3D Modeling' }).length).toBeGreaterThan(0);
    });

    it('offers 3D Modeling when adding a course', async () => {
        render(<AdminChallenges />);
        await screen.findByRole('button', { name: /TinkerCAD 1/i });

        fireEvent.click(screen.getByRole('button', { name: /Add Course/i }));

        const domainSelect = await screen.findByLabelText('Domain *');
        fireEvent.change(domainSelect, { target: { value: '3d-modeling' } });
        await waitFor(() => expect(domainSelect).toHaveValue('3d-modeling'));
    });
});
