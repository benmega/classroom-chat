import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import AdminGameCatalog from './AdminGameCatalog';
import client from '../../api/client';
import toast from 'react-hot-toast';

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('../../api/client', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock('../../components/admin/GameRewardsCsvModal', () => ({
  default: ({ isOpen }) => (isOpen ? <div data-testid="mock-csv-modal">CSV Modal</div> : null),
}));

describe('AdminGameCatalog Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders catalog controls and displays games when loaded', async () => {
    client.get.mockResolvedValueOnce({
      data: {
        games: [
          {
            id: 1,
            game_name: '2048',
            game_url: 'https://play2048.co/',
            assigned_lesson: 'Ozaria 3.1.1b',
            challenge_slug: 'ozaria-loop-challenge',
            platform: 'Ozaria',
            rating: 9,
            requires_account: false,
            verified: true,
          },
        ],
      },
    });

    render(<AdminGameCatalog />);

    expect(screen.getByText('Upload Game CSV')).toBeInTheDocument();
    expect(screen.getByText('Sample CSV')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('2048')).toBeInTheDocument();
      expect(screen.getByText('Ozaria 3.1.1b')).toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: 'Challenge' })).toBeInTheDocument();
      expect(screen.getByText('ozaria-loop-challenge')).toBeInTheDocument();
      expect(screen.getAllByText('Ozaria').length).toBeGreaterThan(0);
    });
  });

  it('renders empty state when no games exist', async () => {
    client.get.mockResolvedValueOnce({ data: { games: [] } });

    render(<AdminGameCatalog />);

    await waitFor(() => {
      expect(screen.getByText('No games found')).toBeInTheDocument();
    });
  });

  it('shows the reason the server gives when the catalog cannot be loaded', async () => {
    client.get.mockRejectedValueOnce({ response: { status: 500, data: { error: 'Catalog unavailable' } } });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<AdminGameCatalog />);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Catalog unavailable'));
  });

  it('shows a retry, not the empty-catalog copy, when the load fails', async () => {
    client.get.mockRejectedValueOnce(new Error('Network Error'));
    client.get.mockResolvedValueOnce({ data: { games: [{ id: 1, game_name: '2048', game_url: 'https://play2048.co/' }] } });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<AdminGameCatalog />);

    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));

    expect(screen.queryByText(/catalog is empty/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('2048')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('marks a game that needs an account in its title cell', async () => {
    client.get.mockResolvedValueOnce({
      data: {
        games: [
          { id: 1, game_name: 'Needs Login', game_url: 'https://a.example/', requires_account: true },
          { id: 2, game_name: 'Open Play', game_url: 'https://b.example/', requires_account: false },
        ],
      },
    });

    render(<AdminGameCatalog />);

    const rows = await screen.findAllByRole('row');
    expect(rows[1].querySelector('td:first-child .badge-account-inline')).toHaveTextContent('Account');
    expect(rows[2].querySelector('.badge-account-inline')).toBeNull();
  });

  it('links Play only for http and https URLs', async () => {
    client.get.mockResolvedValueOnce({
      data: {
        games: [
          { id: 1, game_name: 'Good', game_url: 'https://a.example/' },
          { id: 2, game_name: 'Blank', game_url: '' },
          { id: 3, game_name: 'Script', game_url: 'javascript:alert(1)' },
        ],
      },
    });

    render(<AdminGameCatalog />);

    await screen.findByText('Good');
    const links = screen.getAllByRole('link', { name: /Play/ });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', 'https://a.example/');
  });

  it('falls back to a generic message when the failure has no body', async () => {
    client.get.mockRejectedValueOnce(new Error('Network Error'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<AdminGameCatalog />);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to load game catalog.'));
  });
});
