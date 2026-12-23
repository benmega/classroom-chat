import React from 'react';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import AdminStudentActivity from './AdminStudentActivity';
import client from '../../api/client';

vi.mock('../../api/client', () => ({
    default: {
        get: vi.fn(),
    },
}));

describe('AdminStudentActivity', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('announces the loading skeletons through a status region until the activity loads', () => {
        client.get.mockImplementation(() => new Promise(() => {})); // Never resolves
        render(<AdminStudentActivity />);
        expect(screen.getByRole('status')).toHaveTextContent(/Loading student activity/);
    });

    it('says in words, not only in colour, whether each student is online', async () => {
        client.get.mockResolvedValue({
            data: {
                data: {
                    students: [
                        { id: 1, username: 'sam', nickname: 'Sam', is_online: true, current_activity: 'Loops', profile_picture_url: '/a.png' },
                        { id: 2, username: 'kim', nickname: 'Kim', is_online: false, profile_picture_url: '/b.png' },
                    ],
                },
            },
        });

        render(<AdminStudentActivity />);

        const sam = (await screen.findByText('Sam')).closest('.activity-card');
        const kim = screen.getByText('Kim').closest('.activity-card');
        expect(within(sam).getByRole('img', { name: 'Online' })).toHaveAttribute('title', 'Online');
        expect(within(kim).getByRole('img', { name: 'Offline' })).toHaveAttribute('title', 'Offline');
        expect(within(sam).getByText('Loops')).toBeInTheDocument();
        expect(within(kim).getByText('No recent activity')).toBeInTheDocument();
    });

    it('loads avatars from the API host, keeping the bundled default on the page host', async () => {
        vi.stubEnv('VITE_API_URL', 'https://api.example.com');
        client.get.mockResolvedValue({
            data: {
                data: {
                    students: [
                        { id: 1, username: 'sam', is_online: true, profile_picture_url: '/user/profile_pictures/sam.png' },
                        { id: 2, username: 'kim', is_online: false, profile_picture_url: '/static/images/Default_pfp.jpg' },
                    ],
                },
            },
        });

        render(<AdminStudentActivity />);

        expect(await screen.findByAltText('sam')).toHaveAttribute('src', 'https://api.example.com/user/profile_pictures/sam.png');
        expect(screen.getByAltText('kim')).toHaveAttribute('src', '/static/images/Default_pfp.jpg');
    });

    it('shows an empty state when there are no students', async () => {
        client.get.mockResolvedValue({ data: { data: { students: [] } } });

        render(<AdminStudentActivity />);

        expect(await screen.findByText('No students found.')).toBeInTheDocument();
    });

    it('shows the error when the activity cannot be loaded', async () => {
        client.get.mockRejectedValue({ response: { data: { error: 'Admin access required' } } });

        render(<AdminStudentActivity />);

        expect(await screen.findByText('Admin access required')).toBeInTheDocument();
    });

    it('asks for only the online students when the checkbox is ticked', async () => {
        client.get.mockResolvedValue({ data: { data: { students: [] } } });
        render(<AdminStudentActivity />);
        await waitFor(() => expect(client.get).toHaveBeenCalledWith('/api/admin/student_activity?is_online=false'));

        fireEvent.click(screen.getByRole('checkbox', { name: 'Show Online Only' }));

        await waitFor(() => expect(client.get).toHaveBeenCalledWith('/api/admin/student_activity?is_online=true'));
    });

    it('says nobody is online, not that there are no students, when the online filter is empty', async () => {
        client.get.mockResolvedValue({ data: { data: { students: [] } } });
        render(<AdminStudentActivity />);

        fireEvent.click(screen.getByRole('checkbox', { name: 'Show Online Only' }));

        expect(await screen.findByText('No students online.')).toBeInTheDocument();
        expect(screen.queryByText('No students found.')).not.toBeInTheDocument();
    });
});
