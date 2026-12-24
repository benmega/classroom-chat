import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Activity from './Activity';
import client from '../../api/client';

vi.mock('../../api/client', () => ({
  default: {
    get: vi.fn(),
  },
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe('Activity Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders skeleton initially and then empty state', async () => {
    client.get.mockResolvedValueOnce({
      data: {
        data: {
          items: [],
          total: 0,
          has_more: false,
          page: 1,
        },
      },
    });

    render(<Activity />);

    await waitFor(() => {
      expect(screen.getByText('Keep Up the Great Work!')).toBeInTheDocument();
    });
  });

  it('renders activity items', async () => {
    client.get.mockResolvedValueOnce({
      data: {
        data: {
          items: [
            { id: 1, kind: 'challenge', status: 'pending', title: 'Pending Challenge', detail: 'Waiting', reward: 50 },
            { id: 2, kind: 'certificate', status: 'approved', title: 'Approved Cert', detail: 'Done', reward: 100 },
          ],
          total: 2,
          has_more: false,
          page: 1,
        },
      },
    });

    render(<Activity />);

    await waitFor(() => {
      expect(screen.getByText('Pending Challenge')).toBeInTheDocument();
      expect(screen.getByText('Approved Cert')).toBeInTheDocument();
    });
  });

  it('shows the submitted date of a UTC timestamp, with or without the UTC mark', async () => {
    client.get.mockResolvedValueOnce({
      data: {
        data: {
          items: [
            { id: 1, kind: 'file', status: 'pending', title: 'Marked', submitted_at: '2024-05-01T23:30:00Z' },
            { id: 2, kind: 'file', status: 'pending', title: 'Bare', submitted_at: '2024-05-01T23:30:00' },
          ],
          total: 2,
          has_more: false,
          page: 1,
        },
      },
    });

    render(<Activity />);

    const expected = new Date('2024-05-01T23:30:00Z').toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    await waitFor(() => expect(screen.getAllByText(expected, { exact: false })).toHaveLength(2));
  });

  it('shows a retry instead of the empty state when the first load fails', async () => {
    client.get.mockRejectedValueOnce(new Error('offline'));
    client.get.mockResolvedValueOnce({
      data: { data: { items: [{ id: 1, kind: 'challenge', status: 'approved', title: 'Done Challenge', detail: 'ok', reward: 5 }], total: 1, has_more: false, page: 1 } },
    });

    render(<Activity />);

    expect(await screen.findByText("We couldn't load your activity.")).toBeInTheDocument();
    expect(screen.queryByText('Keep Up the Great Work!')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Done Challenge')).toBeInTheDocument();
    expect(screen.queryByText("We couldn't load your activity.")).not.toBeInTheDocument();
  });

  it('keeps focus while loading more, then moves it to the first new item and announces the count', async () => {
    const item = (id) => ({ id, kind: 'challenge', status: 'approved', title: `Challenge ${id}`, reward: 5 });
    const page = (items, number, hasMore) => ({
      data: { data: { items, total: 3, has_more: hasMore, page: number } },
    });
    let release;
    client.get.mockResolvedValueOnce(page([item(1)], 1, true));
    client.get.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));

    render(<Activity />);
    const button = await screen.findByRole('button', { name: 'Load more' });
    button.focus();
    fireEvent.click(button);

    expect(button).toHaveFocus();
    expect(button).not.toBeDisabled();
    expect(button).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button);
    expect(client.get).toHaveBeenCalledTimes(2);

    release(page([item(2), item(3)], 2, false));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('2 more loaded'));
    // Focus moves in an effect, which can run after the text is already on screen
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Challenge 2' }).closest('.activity-item')).toHaveFocus());
  });
});
