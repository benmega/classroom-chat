import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import KioskUpload from './KioskUpload';
import client from '../../api/client';
import toast from 'react-hot-toast';

vi.mock('react-router-dom', () => ({
    useParams: () => ({ classId: '123' }),
    useNavigate: () => vi.fn(),
}));

vi.mock('../../api/client', () => ({
    default: {
        get: vi.fn(),
        post: vi.fn(),
    },
}));

vi.mock('react-hot-toast', () => ({
    default: {
        promise: vi.fn((promise) => promise),
        error: vi.fn(),
    },
}));

vi.mock('../../components/profile/CameraModal', () => ({
    default: ({ isOpen, onClose, onCapture }) => (
        isOpen ? (
            <div data-testid="camera-modal">
                <span>Camera Modal Open</span>
                <button onClick={() => onCapture(new File(['test'], 'test.jpg', { type: 'image/jpeg' }))}>
                    Mock Capture
                </button>
                <button onClick={onClose}>Close Camera</button>
            </div>
        ) : null
    ),
}));

describe('KioskUpload Component', () => {
    const mockClassroom = {
        id: 123,
        name: 'Math 101',
        students: [
            { id: 1, username: 'alice', nickname: 'Alice' },
            { id: 2, username: 'bob', nickname: 'Bob' },
        ],
    };

    beforeEach(() => {
        vi.clearAllMocks();
        client.get.mockResolvedValue({ data: { classroom: mockClassroom } });
    });

    it('renders classroom and list of students', async () => {
        render(<KioskUpload />);
        
        await waitFor(() => {
            expect(screen.getByText('Math 101 Upload Kiosk')).toBeInTheDocument();
            expect(screen.getByText('Alice')).toBeInTheDocument();
            expect(screen.getByText('Bob')).toBeInTheDocument();
        });
    });

    it('opens host camera modal when a student card is clicked on desktop', async () => {
        render(<KioskUpload />);

        await waitFor(() => {
            expect(screen.getByText('Alice')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByText('Alice'));

        await waitFor(() => {
            expect(screen.getByTestId('camera-modal')).toBeInTheDocument();
        });
    });

    it('uploads note image captured from camera modal', async () => {
        client.post.mockResolvedValueOnce({ data: { success: true } });

        render(<KioskUpload />);

        await waitFor(() => {
            expect(screen.getByText('Alice')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByText('Alice'));

        await waitFor(() => {
            expect(screen.getByTestId('camera-modal')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByText('Mock Capture'));

        await waitFor(() => {
            expect(client.post).toHaveBeenCalledWith(
                '/notes/kiosk-upload',
                expect.any(FormData)
            );
        });
    });

    it('keeps the next student picked while an earlier upload finishes', async () => {
        let finishFirst;
        client.post.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }));
        client.post.mockResolvedValueOnce({ data: { success: true } });

        render(<KioskUpload />);
        fireEvent.click(await screen.findByText('Alice'));
        fireEvent.click(await screen.findByText('Mock Capture'));
        await waitFor(() => expect(client.post).toHaveBeenCalledTimes(1));

        fireEvent.click(screen.getByText('Bob'));
        finishFirst({ data: { success: true } });
        await new Promise((resolve) => setTimeout(resolve, 0));
        fireEvent.click(screen.getByText('Mock Capture'));

        await waitFor(() => expect(client.post).toHaveBeenCalledTimes(2));
        expect(client.post.mock.calls[1][1].get('student_id')).toBe('2');
    });

    it('shows the reason the server gives when the classroom cannot be loaded', async () => {
        client.get.mockRejectedValue({ response: { status: 404, data: { error: 'Classroom not found' } } });
        vi.spyOn(console, 'error').mockImplementation(() => {});

        render(<KioskUpload />);

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('Classroom not found');
        });
    });
});
describe('KioskUpload loading state', () => {
    it('announces that the kiosk is loading', () => {
        client.get.mockReturnValue(new Promise(() => {}));

        render(<KioskUpload />);

        expect(screen.getByRole('status')).toHaveTextContent('Loading Kiosk...');
    });
});
