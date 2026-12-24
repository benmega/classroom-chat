import adminCache from '../../utils/adminCache';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import AdminSubmissions from './AdminSubmissions';
import client from '../../api/client';
import toast from 'react-hot-toast';


import { showConfirm } from '../../utils/confirm';

vi.mock('../../api/client', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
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
    showConfirm: vi.fn()
}));

vi.mock('../../components/admin/AdminPageHeader', () => ({
  default: () => <div data-testid="AdminPageHeader">Header</div>
}));

describe('AdminSubmissions Component', () => {
  beforeEach(() => {
    adminCache.clear();
    vi.clearAllMocks();
  });

  it('renders loading skeleton and then empty state', async () => {
    client.get.mockResolvedValueOnce({
      data: { status: 'success', data: { submissions: [] } },
    });

    render(<AdminSubmissions />);
    expect(screen.getByRole('status')).toHaveTextContent(/Loading submissions/);

    await waitFor(() => {
      expect(screen.getByText('No Submissions')).toBeInTheDocument();
    });
  });

  it('renders submissions list', async () => {
    client.get.mockResolvedValueOnce({
      data: {
        status: 'success',
        data: {
          submissions: [
            {
              id: 1,
              username: 'testuser',
              nickname: 'Test User',
              status: 'pending',
              timestamp: '2023-01-01T00:00:00Z',
              original_filename: 'test.pdf',
              file_size: 1024,
              note: 'Here is my file',
            },
          ],
        },
      },
    });

    render(<AdminSubmissions />);

    await waitFor(() => {
      expect(screen.getByText('test.pdf')).toBeInTheDocument();
      expect(screen.getByText('Here is my file')).toBeInTheDocument();
    });

    const input = screen.getByPlaceholderText(/optional note/i);
    fireEvent.change(input, { target: { value: 'Good job!' } });

  });

  it('initializes from admin_submissions cache immediately and fetches in background', async () => {
    const cachedSubmissions = [
      {
        id: 999,
        username: 'cachedstudent',
        nickname: 'Cached Student',
        status: 'pending',
        timestamp: '2023-01-01T00:00:00Z',
        original_filename: 'cached.py',
        file_size: 512,
        note: 'Cached note',
      }
    ];
    adminCache.set('admin_submissions_pending', cachedSubmissions);

    client.get.mockResolvedValueOnce({
      data: {
        status: 'success',
        data: {
          submissions: [
            {
              id: 1000,
              username: 'freshstudent',
              nickname: 'Fresh Student',
              status: 'pending',
              timestamp: '2023-01-01T00:00:00Z',
              original_filename: 'fresh.py',
              file_size: 1024,
              note: 'Fresh note',
            }
          ]
        }
      }
    });

    render(<AdminSubmissions />);

    expect(screen.getByText('cached.py')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('fresh.py')).toBeInTheDocument();
    });
    expect(adminCache.get('admin_submissions_pending')).toEqual([
      expect.objectContaining({ id: 1000, original_filename: 'fresh.py' })
    ]);
  });

  describe('successful actions', () => {
    beforeEach(() => {
      client.get.mockReset();
      client.post.mockReset();
      client.delete.mockReset();
    });

    const pending = {
      id: 1,
      username: 'testuser',
      nickname: 'Test User',
      status: 'pending',
      timestamp: '2023-01-01T00:00:00Z',
      original_filename: 'test.pdf',
      file_size: 1024,
    };
    const renderPending = async () => {
      client.get.mockResolvedValueOnce({ data: { status: 'success', data: { submissions: [pending] } } });
      render(<AdminSubmissions />);
      await waitFor(() => expect(screen.getByText('test.pdf')).toBeInTheDocument());
    };

    it('marks a submission reviewed with the teacher note and removes it from the pending list', async () => {
      await renderPending();
      client.post.mockResolvedValueOnce({ data: { status: 'success' } });

      fireEvent.change(screen.getByPlaceholderText(/optional note/i), { target: { value: 'Good job!' } });
      fireEvent.click(screen.getByTitle(/Mark Reviewed/i));

      await waitFor(() => expect(client.post).toHaveBeenCalledWith('/api/admin/submissions/1/mark-reviewed', { teacher_note: 'Good job!' }));
      await waitFor(() => expect(screen.queryByText('test.pdf')).not.toBeInTheDocument());
      expect(toast.success).toHaveBeenCalledWith('Marked as reviewed.');
    });

    it('deletes a submission after confirmation and removes the row', async () => {
      await renderPending();
      showConfirm.mockResolvedValue(true);
      client.delete.mockResolvedValueOnce({ data: { status: 'success' } });

      fireEvent.click(screen.getByTitle(/Delete/i));

      await waitFor(() => expect(client.delete).toHaveBeenCalledWith('/api/admin/submissions/1'));
      expect(showConfirm).toHaveBeenCalledWith(expect.stringContaining('test.pdf'), expect.objectContaining({ destructive: true }));
      await waitFor(() => expect(screen.queryByText('test.pdf')).not.toBeInTheDocument());
      expect(toast.success).toHaveBeenCalledWith('Submission deleted.');
    });

    it('sends no delete when the confirmation is declined', async () => {
      await renderPending();
      showConfirm.mockResolvedValue(false);

      fireEvent.click(screen.getByTitle(/Delete/i));

      await waitFor(() => expect(showConfirm).toHaveBeenCalled());
      expect(client.delete).not.toHaveBeenCalled();
      expect(screen.getByText('test.pdf')).toBeInTheDocument();
    });
  });

  describe('failed actions', () => {
    beforeEach(() => {
      client.get.mockReset();
      client.post.mockReset();
      client.delete.mockReset();
    });

    const pendingSubmission = {
      id: 1,
      username: 'testuser',
      nickname: 'Test User',
      status: 'pending',
      timestamp: '2023-01-01T00:00:00Z',
      original_filename: 'test.pdf',
      file_size: 1024,
    };
    // Both routes are wrapped by @api_response, which answers a failure with a string `error`.
    const notFound = { response: { status: 404, data: { status: 'error', data: null, error: 'Submission not found' } } };

    const renderPending = async () => {
      client.get.mockResolvedValueOnce({ data: { status: 'success', data: { submissions: [pendingSubmission] } } });
      render(<AdminSubmissions />);
      await waitFor(() => expect(screen.getByText('test.pdf')).toBeInTheDocument());
    };

    it('shows the reason the server gives when a submission cannot be marked reviewed', async () => {
      await renderPending();
      client.post.mockRejectedValueOnce(notFound);

      fireEvent.click(screen.getByTitle(/Mark Reviewed/i));

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Submission not found'));
      expect(screen.getByText('test.pdf')).toBeInTheDocument();
    });

    it('shows the reason the server gives when a submission cannot be deleted', async () => {
      await renderPending();
      showConfirm.mockResolvedValue(true);
      client.delete.mockRejectedValueOnce(notFound);

      fireEvent.click(screen.getByTitle(/Delete/i));

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Submission not found'));
      expect(screen.getByText('test.pdf')).toBeInTheDocument();
    });
  });

  describe('filter switch', () => {
    beforeEach(() => {
      client.get.mockReset();
    });

    const item = (id, name) => ({
      id,
      username: 'testuser',
      nickname: 'Test User',
      status: 'pending',
      timestamp: '2023-01-01T00:00:00Z',
      original_filename: name,
      file_size: 1024,
    });
    const ok = (submissions) => ({ data: { status: 'success', data: { submissions } } });

    it('drops the previous tab list when the new tab fails to load', async () => {
      client.get.mockResolvedValueOnce(ok([item(1, 'pending.pdf')]));
      render(<AdminSubmissions />);
      await waitFor(() => expect(screen.getByText('pending.pdf')).toBeInTheDocument());

      client.get.mockRejectedValueOnce(new Error('boom'));
      fireEvent.click(screen.getByRole('tab', { name: 'All' }));

      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(screen.queryByText('pending.pdf')).not.toBeInTheDocument();
    });

    it('ignores a slow response for a tab that is no longer selected', async () => {
      adminCache.set('admin_submissions_pending', [item(3, 'cached.pdf')]);
      let resolvePending;
      client.get.mockReturnValueOnce(new Promise((resolve) => { resolvePending = resolve; }));
      render(<AdminSubmissions />);

      client.get.mockResolvedValueOnce(ok([item(2, 'all.pdf')]));
      fireEvent.click(screen.getByRole('tab', { name: 'All' }));
      await waitFor(() => expect(screen.getByText('all.pdf')).toBeInTheDocument());

      resolvePending(ok([item(1, 'pending.pdf')]));
      await Promise.resolve();
      await Promise.resolve();
      expect(screen.queryByText('pending.pdf')).not.toBeInTheDocument();
      expect(screen.getByText('all.pdf')).toBeInTheDocument();
    });
  });

  describe('keyboard focus', () => {
    beforeEach(() => {
      client.get.mockReset();
      client.post.mockReset();
    });

    const item = (id, name) => ({
      id,
      username: 'testuser',
      nickname: 'Test User',
      status: 'pending',
      timestamp: '2023-01-01T00:00:00Z',
      original_filename: name,
      file_size: 1024,
    });
    const ok = (submissions) => ({ data: { status: 'success', data: { submissions } } });
    const press = (name) => {
      const button = screen.getByRole('button', { name });
      button.focus();
      fireEvent.click(button);
    };

    it('keeps the filter tabs, and focus on them, while an uncached filter loads', async () => {
      client.get.mockResolvedValueOnce(ok([item(1, 'one.pdf')]));
      render(<AdminSubmissions />);
      await screen.findByText('one.pdf');

      client.get.mockReturnValueOnce(new Promise(() => {}));
      const all = screen.getByRole('tab', { name: 'All' });
      all.focus();
      fireEvent.click(all);

      expect(screen.getByRole('status')).toHaveTextContent(/Loading submissions/);
      expect(screen.getByRole('tab', { name: 'All' })).toBe(all);
      expect(all).toHaveFocus();
    });

    it('moves focus to the next card, then to the filter tab, as pending submissions are reviewed', async () => {
      client.get.mockResolvedValueOnce(ok([item(1, 'one.pdf'), item(2, 'two.pdf')]));
      client.post.mockResolvedValue({ data: { status: 'success' } });
      render(<AdminSubmissions />);
      await screen.findByText('one.pdf');

      press('Mark one.pdf as reviewed');
      await waitFor(() => expect(screen.getByRole('link', { name: 'Download two.pdf' })).toHaveFocus());

      press('Mark two.pdf as reviewed');
      await waitFor(() => expect(screen.getByRole('tab', { name: 'Pending' })).toHaveFocus());
    });

    it('leaves focus alone when it has moved elsewhere during the request', async () => {
      client.get.mockResolvedValueOnce(ok([item(1, 'one.pdf'), item(2, 'two.pdf')]));
      let resolve;
      client.post.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
      render(<AdminSubmissions />);
      await screen.findByText('one.pdf');

      press('Mark one.pdf as reviewed');
      const note = screen.getAllByRole('textbox')[1];
      note.focus();
      resolve({ data: { status: 'success' } });

      await waitFor(() => expect(screen.queryByText('one.pdf')).not.toBeInTheDocument());
      expect(note).toHaveFocus();
    });
  });

  describe('accessible names', () => {
    beforeEach(() => {
      client.get.mockReset();
    });

    const submission = (overrides) => ({
      id: 1,
      username: 'testuser',
      nickname: 'Test User',
      status: 'pending',
      timestamp: '2023-01-01T00:00:00Z',
      original_filename: 'test.pdf',
      file_size: 1024,
      ...overrides,
    });

    it('names the note box, and the download, review and delete icon buttons, after the submission', async () => {
      client.get.mockResolvedValueOnce({ data: { status: 'success', data: { submissions: [submission()] } } });

      render(<AdminSubmissions />);

      expect(await screen.findByRole('textbox', { name: 'Note back to Test User' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Download test.pdf' })).toHaveAttribute('href', expect.stringContaining('/api/admin/submissions/1/download'));
      expect(screen.getByRole('link', { name: 'Download test.pdf' })).toHaveAttribute('target', '_blank');
      expect(screen.getByRole('button', { name: 'Mark test.pdf as reviewed' })).toHaveAttribute('type', 'button');
      expect(screen.getByRole('button', { name: 'Delete test.pdf' })).toHaveAttribute('type', 'button');
    });

    it('falls back to the username in the note box name, and has no note box or review button once reviewed', async () => {
      client.get.mockResolvedValueOnce({
        data: { status: 'success', data: { submissions: [
          submission({ id: 1, nickname: '' }),
          submission({ id: 2, status: 'reviewed', original_filename: 'done.pdf' }),
        ] } },
      });

      render(<AdminSubmissions />);

      expect(await screen.findByRole('textbox', { name: 'Note back to testuser' })).toBeInTheDocument();
      expect(screen.getAllByRole('textbox')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Mark done.pdf as reviewed' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Delete done.pdf' })).toBeInTheDocument();
    });
  });
});
