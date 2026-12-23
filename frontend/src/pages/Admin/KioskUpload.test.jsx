import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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

    describe('on a phone', () => {
        afterEach(() => vi.restoreAllMocks());

        const openPicker = async () => {
            vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14) Mobile');
            const { container } = render(<KioskUpload />);
            await screen.findByText('Alice');
            fireEvent.click(screen.getByText('Alice'));
            return container.querySelector('input[type="file"]');
        };

        it('leaves the card tappable when the picker is cancelled', async () => {
            await openPicker();

            expect(screen.getByText('Alice').closest('.kiosk-card')).not.toHaveClass('uploading');
            expect(document.querySelector('.kiosk-upload-overlay')).toBeNull();
        });

        it('shows the card as uploading once a file is picked, and uploads for that student', async () => {
            let finish;
            client.post.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
            const input = await openPicker();

            fireEvent.change(input, { target: { files: [new File(['x'], 'note.jpg', { type: 'image/jpeg' })] } });

            await waitFor(() => expect(screen.getByText('Alice').closest('.kiosk-card')).toHaveClass('uploading'));
            expect(client.post.mock.calls[0][1].get('student_id')).toBe('1');
            finish({ data: { success: true } });
            await waitFor(() => expect(screen.getByText('Alice').closest('.kiosk-card')).not.toHaveClass('uploading'));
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

    it('says the classroom is missing only for a 404', async () => {
        client.get.mockRejectedValue({ response: { status: 404, data: { error: 'Classroom not found' } } });
        vi.spyOn(console, 'error').mockImplementation(() => {});

        render(<KioskUpload />);

        expect(await screen.findByText('Classroom not found.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    });

    it('offers a retry when the classroom fails to load for another reason', async () => {
        client.get.mockRejectedValueOnce({ response: { status: 500, data: {} } });
        vi.spyOn(console, 'error').mockImplementation(() => {});

        render(<KioskUpload />);

        expect(await screen.findByText('Failed to load classroom.')).toBeInTheDocument();
        expect(screen.queryByText('Classroom not found.')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

        expect(await screen.findByText('Alice')).toBeInTheDocument();
    });

    it.each([
        [413, 'Photo too large.'],
        [400, 'Photo not accepted.'],
        [500, 'Failed to upload note.'],
        [undefined, 'Failed to upload note.'],
    ])('shows a short kiosk message for a %s upload failure', async (status, text) => {
        client.post.mockRejectedValueOnce(status ? { response: { status, data: { error: 'raw server text' } } } : new Error('Network Error'));
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0)');
        render(<KioskUpload />);
        await screen.findByText('Alice');
        fireEvent.click(screen.getByText('Alice'));
        fireEvent.click(await screen.findByText('Mock Capture'));

        await waitFor(() => expect(toast.promise).toHaveBeenCalled());
        const failure = status ? { response: { status } } : new Error('Network Error');
        expect(toast.promise.mock.calls[0][1].error(failure)).toBe(text);
    });
});
describe('KioskUpload loading state', () => {
    it('announces that the kiosk is loading', () => {
        client.get.mockReturnValue(new Promise(() => {}));

        render(<KioskUpload />);

        expect(screen.getByRole('status')).toHaveTextContent('Loading Kiosk...');
    });
});
