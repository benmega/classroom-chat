import { describe, it, expect, beforeEach, vi } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/test-utils';
import DuckTransactions from './DuckTransactions';

vi.mock('../../api/client', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock('../../hooks/useSidebar', () => ({
  default: () => ({ toggleSidebar: vi.fn() }),
  useSidebar: () => ({ toggleSidebar: vi.fn() }),
}));

import client from '../../api/client';
import toast from 'react-hot-toast';

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

const mockTransactions = [
  {
    id: 1,
    username: 'alice',
    nickname: 'Alice',
    amount: 10,
    reason: 'Quiz reward',
    timestamp: '2024-01-15T10:30:00',
  },
  {
    id: 2,
    username: 'bob',
    nickname: null,
    amount: -5,
    reason: 'Shop purchase',
    timestamp: '2024-01-15T11:00:00',
  },
];

const successResponse = {
  data: {
    status: 'success',
    data: {
      transactions: mockTransactions,
      total: 2,
      pages: 1,
    },
  },
};

const emptyResponse = {
  data: {
    status: 'success',
    data: {
      transactions: [],
      total: 0,
      pages: 1,
    },
  },
};

const renderComponent = (route = '/admin/transactions') =>
  renderWithProviders(<DuckTransactions />, { route });

describe('DuckTransactions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows loading spinner initially', () => {
    client.get.mockImplementation(() => new Promise(() => {}));
    renderComponent();
    expect(screen.getByText(/Loading transactions/i)).toBeInTheDocument();
  });

  it('announces the loading state to screen readers instead of hiding it', () => {
    client.get.mockImplementation(() => new Promise(() => {}));
    renderComponent();

    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-busy', 'true');
    expect(status).toHaveTextContent('Loading transactions...');
    expect(status.querySelector('.d-none')).toBeNull();
  });

  it('renders page title after loading', async () => {
    client.get.mockResolvedValue(successResponse);
    renderComponent();
    await waitFor(() => expect(screen.getByText('Duck Transactions')).toBeInTheDocument());
  });

  it('renders transaction table headers', async () => {
    client.get.mockResolvedValue(successResponse);
    renderComponent();
    await waitFor(() => {
      expect(screen.getByText('User')).toBeInTheDocument();
      expect(screen.getByText('Amount')).toBeInTheDocument();
      expect(screen.getByText('Reason')).toBeInTheDocument();
      expect(screen.getByText('Date & Time')).toBeInTheDocument();
    });
  });

  it('renders transaction rows with user data', async () => {
    client.get.mockResolvedValue(successResponse);
    renderComponent();
    await waitFor(() => {
      expect(screen.getByText('Alice')).toBeInTheDocument();
      expect(screen.getByText('@alice')).toBeInTheDocument();
      expect(screen.getByText('Quiz reward')).toBeInTheDocument();
    });
  });

  it('renders username when nickname is null', async () => {
    client.get.mockResolvedValue(successResponse);
    renderComponent();
    await waitFor(() => {
      // bob has no nickname, so username is shown
      expect(screen.getByText('@bob')).toBeInTheDocument();
    });
  });

  it('renders positive amount with + prefix', async () => {
    client.get.mockResolvedValue(successResponse);
    renderComponent();
    await waitFor(() => {
      expect(screen.getByText('+10 🦆')).toBeInTheDocument();
    });
  });

  it('renders negative amount correctly', async () => {
    client.get.mockResolvedValue(successResponse);
    renderComponent();
    await waitFor(() => {
      expect(screen.getByText('-5 🦆')).toBeInTheDocument();
    });
  });

  it('shows empty state message when no transactions', async () => {
    client.get.mockResolvedValue(emptyResponse);
    renderComponent();
    await waitFor(() =>
      expect(
        screen.getByText(/No transactions found matching your criteria/i)
      ).toBeInTheDocument()
    );
  });

  it('renders filter tabs: All, Earned, Spent', async () => {
    client.get.mockResolvedValue(successResponse);
    renderComponent();
    await waitFor(() => {
      expect(screen.getByText('All Transactions')).toBeInTheDocument();
      expect(screen.getByText('Ducks Earned (+)')).toBeInTheDocument();
      expect(screen.getByText('Ducks Spent (-)')).toBeInTheDocument();
    });
  });

  it('All Transactions tab is active by default', async () => {
    client.get.mockResolvedValue(successResponse);
    renderComponent();
    await waitFor(() => {
      const allTab = screen.getByText('All Transactions');
      expect(allTab.closest('button')).toHaveClass('active');
    });
  });

  it('clicking Earned tab updates the active tab', async () => {
    client.get.mockResolvedValue(successResponse);
    renderComponent();
    await waitFor(() => screen.getByText('Ducks Earned (+)'));

    const earnedTab = screen.getByText('Ducks Earned (+)');
    fireEvent.click(earnedTab);

    await waitFor(() => {
      expect(earnedTab.closest('button')).toHaveClass('active');
    });
  });

  it('ignores a slow answer for a filter that is no longer selected', async () => {
    const reply = (reason) => ({
      data: { status: 'success', data: { transactions: [{ ...mockTransactions[0], reason }], total: 1, pages: 1 } },
    });
    let releaseAll;
    client.get.mockImplementation((url, { params }) => {
      if (params.type === 'earned') {
        return new Promise((resolve) => { releaseAll = () => resolve(reply('Earned row')); });
      }
      return Promise.resolve(reply(params.type === 'spent' ? 'Spent row' : 'All row'));
    });
    renderComponent();
    await screen.findByText('All row');

    fireEvent.click(screen.getByText('Ducks Earned (+)'));
    fireEvent.click(screen.getByText('Ducks Spent (-)'));
    await screen.findByText('Spent row');

    releaseAll();
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.getByText('Spent row')).toBeInTheDocument();
    expect(screen.queryByText('Earned row')).not.toBeInTheDocument();
  });

  it('shows the loading state again while a changed filter loads', async () => {
    client.get.mockResolvedValueOnce(successResponse).mockImplementation(() => new Promise(() => {}));
    renderComponent();
    await screen.findByText('Alice');

    fireEvent.click(screen.getByText('Ducks Earned (+)'));

    expect(await screen.findByText(/Loading transactions/i)).toBeInTheDocument();
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
  });

  it('renders search input', async () => {
    client.get.mockResolvedValue(successResponse);
    renderComponent();
    await waitFor(() =>
      expect(
        screen.getByPlaceholderText(/Search by user or reason/i)
      ).toBeInTheDocument()
    );
  });

  it('submits search form', async () => {
    client.get.mockResolvedValue(successResponse);
    renderComponent();
    await waitFor(() =>
      expect(screen.getByPlaceholderText(/Search by user or reason/i)).toBeInTheDocument()
    );

    const input = screen.getByPlaceholderText(/Search by user or reason/i);
    fireEvent.change(input, { target: { value: 'alice' } });
    const form = input.closest('form');
    fireEvent.submit(form);

    await waitFor(() => expect(client.get).toHaveBeenCalledTimes(2));
  });

  it('renders Export CSV button', async () => {
    client.get.mockResolvedValue(successResponse);
    renderComponent();
    await waitFor(() => expect(screen.getByText(/Export CSV/i)).toBeInTheDocument());
  });

  it('renders Back to Dashboard link', async () => {
    client.get.mockResolvedValue(successResponse);
    renderComponent();
    await waitFor(() =>
      expect(screen.getByText(/Back to Dashboard/i)).toBeInTheDocument()
    );
  });

  it('renders pagination when transactions exist', async () => {
    const paginatedResponse = {
      data: {
        status: 'success',
        data: {
          transactions: mockTransactions,
          total: 40,
          pages: 2,
        },
      },
    };
    client.get.mockResolvedValue(paginatedResponse);
    renderComponent();
    await waitFor(() => {
      expect(screen.getByText(/Previous/i)).toBeInTheDocument();
      expect(screen.getByText(/Next/i)).toBeInTheDocument();
    });
  });

  it('Previous button is disabled on first page', async () => {
    const paginatedResponse = {
      data: {
        status: 'success',
        data: { transactions: mockTransactions, total: 40, pages: 2 },
      },
    };
    client.get.mockResolvedValue(paginatedResponse);
    renderComponent();
    await waitFor(() => {
      const prevBtn = screen.getByText(/Previous/i).closest('button');
      expect(prevBtn).toBeDisabled();
    });
  });

  it('renders reason text for transactions', async () => {
    client.get.mockResolvedValue(successResponse);
    renderComponent();
    await waitFor(() => {
      expect(screen.getByText('Shop purchase')).toBeInTheDocument();
    });
  });

  it('renders "No reason provided" for transaction without reason', async () => {
    const noReasonResponse = {
      data: {
        status: 'success',
        data: {
          transactions: [{ id: 5, username: 'user5', nickname: null, amount: 5, reason: null, timestamp: null }],
          total: 1,
          pages: 1,
        },
      },
    };
    client.get.mockResolvedValue(noReasonResponse);
    renderComponent();
    await waitFor(() => {
      expect(screen.getByText('No reason provided')).toBeInTheDocument();
    });
  });

  it('shows the reason the server gives when the transactions cannot be loaded', async () => {
    client.get.mockRejectedValue({ response: { status: 403, data: { status: 'error', data: null, error: 'Admin access required' } } });
    renderComponent();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Admin access required'));
  });

  it('falls back to a generic message when the failure has no body', async () => {
    client.get.mockRejectedValue(new Error('Network Error'));
    renderComponent();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to load transactions.'));
  });

  describe('currency toggle', () => {
    const mixedResponse = {
      data: {
        status: 'success',
        data: {
          transactions: [
            { id: 1, currency: 'packets', username: 'alice', nickname: 'Alice', amount: 0.006, reason: 'Project approved: Pong', timestamp: '2024-01-15T12:00:00' },
            { id: 1, currency: 'ducks', username: 'alice', nickname: 'Alice', amount: 10, reason: 'Quiz reward', timestamp: '2024-01-15T10:30:00' },
          ],
          total: 2,
          pages: 1,
        },
      },
    };
    const lastParams = () => client.get.mock.calls.at(-1)[1].params;

    it('shows ducks by default and asks the server for ducks', async () => {
      client.get.mockResolvedValue(successResponse);
      renderComponent();

      await waitFor(() => expect(screen.getByRole('tab', { name: 'Ducks' })).toHaveAttribute('aria-selected', 'true'));
      expect(screen.getByRole('tab', { name: 'Packets' })).toHaveAttribute('aria-selected', 'false');
      expect(screen.getByRole('tab', { name: 'Both' })).toHaveAttribute('aria-selected', 'false');
      expect(lastParams().currency).toBe('ducks');
    });

    it('switches to packets: asks for them, retitles the page and relabels the tabs', async () => {
      client.get.mockResolvedValue(successResponse);
      renderComponent();
      await screen.findByText('Duck Transactions');

      fireEvent.click(screen.getByRole('tab', { name: 'Packets' }));

      await waitFor(() => expect(lastParams().currency).toBe('packets'));
      expect(await screen.findByText('Packet Transactions')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Packets Earned (+)' })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Packets Spent (-)' })).toBeInTheDocument();
    });

    it('lists ducks and packets together with each unit and the fractions of a packet', async () => {
      client.get.mockResolvedValue(mixedResponse);
      renderComponent('/admin/transactions?currency=all');

      expect(await screen.findByText('+0.006 📦')).toBeInTheDocument();
      expect(screen.getByText('+10 🦆')).toBeInTheDocument();
      expect(screen.getByText('Transactions')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Earned (+)' })).toBeInTheDocument();
      expect(lastParams().currency).toBe('all');
    });

    it('keeps the currency when the type filter changes', async () => {
      client.get.mockResolvedValue(mixedResponse);
      renderComponent('/admin/transactions?currency=packets');
      await screen.findByText('Packet Transactions');

      fireEvent.click(screen.getByRole('tab', { name: 'Packets Spent (-)' }));

      await waitFor(() => expect(lastParams()).toMatchObject({ currency: 'packets', type: 'spent' }));
    });

    it('exports the chosen currency and filters', async () => {
      client.get.mockResolvedValue(mixedResponse);
      renderComponent('/admin/transactions?currency=packets&type=spent&search=ann&date=2026-03-08');
      await screen.findByText(/^Packet Breakdown/);
      window.URL.createObjectURL = vi.fn(() => 'blob:x');
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      fireEvent.click(screen.getByText(/Export CSV/i));

      await waitFor(() =>
        expect(client.get).toHaveBeenCalledWith(
          '/api/admin/export/transactions',
          expect.objectContaining({
            params: {
              currency: 'packets',
              type: 'spent',
              search: 'ann',
              date: '2026-03-08',
              tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
              tz_offset: new Date().getTimezoneOffset(),
            },
          })
        )
      );
      await waitFor(() => expect(click).toHaveBeenCalled());
      click.mockRestore();
    });

    it('treats an unknown currency as ducks', async () => {
      client.get.mockResolvedValue(successResponse);
      renderComponent('/admin/transactions?currency=gold');

      await screen.findByText('Duck Transactions');
      expect(lastParams().currency).toBe('ducks');
    });
  });

  describe('keyboard and screen reader access', () => {
    it('makes Back to Dashboard a real link to the dashboard', async () => {
      client.get.mockResolvedValue(successResponse);
      renderComponent();

      const back = await screen.findByRole('link', { name: 'Back to Dashboard' });

      expect(back).toHaveAttribute('href', '/admin');
    });

    it('follows Back to Dashboard with the keyboard', async () => {
      const user = userEvent.setup();
      client.get.mockResolvedValue(successResponse);
      renderComponent();
      const back = await screen.findByRole('link', { name: 'Back to Dashboard' });

      back.focus();
      await user.keyboard('{Enter}');

      expect(window.location.pathname).toBe('/admin');
    });

    it('names the search box', async () => {
      client.get.mockResolvedValue(successResponse);
      renderComponent();

      expect(await screen.findByRole('textbox', { name: 'Search transactions' })).toBeInTheDocument();
    });
  });

  describe('a hand-edited or stale address', () => {
    const params = () => client.get.mock.calls.at(-1)[1].params;

    it('reads a page that is not a number as the first', async () => {
      client.get.mockResolvedValue(successResponse);
      renderComponent('/admin/transactions?page=abc');

      expect(await screen.findByText('Alice')).toBeInTheDocument();
      expect(params().page).toBe(1);
      expect(document.querySelector('.pagination-info')).toHaveTextContent('Showing 1-2 of 2');
    });

    it('goes to the last page from one past the end', async () => {
      client.get.mockImplementation((_url, { params: sent }) => Promise.resolve(
        { data: { status: 'success', data: { transactions: sent.page > 2 ? [] : mockTransactions, total: 22, pages: 2 } } }
      ));
      renderComponent('/admin/transactions?page=9');

      expect(await screen.findByText('Alice')).toBeInTheDocument();
      expect(params().page).toBe(2);
    });

    it.each(['2026-02-30', 'yesterday'])('ignores the date %s', async (date) => {
      client.get.mockResolvedValue(successResponse);
      renderComponent(`/admin/transactions?date=${date}`);

      expect(await screen.findByText('Alice')).toBeInTheDocument();
      expect(params().date).toBe('');
      expect(screen.queryByRole('button', { name: 'Clear date' })).not.toBeInTheDocument();
    });

    it('releases the file address after an export', async () => {
      client.get.mockResolvedValue(successResponse);
      renderComponent();
      await screen.findByText('Alice');
      window.URL.createObjectURL = vi.fn(() => 'blob:x');
      window.URL.revokeObjectURL = vi.fn();
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      fireEvent.click(screen.getByText(/Export CSV/i));

      await waitFor(() => expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:x'));
      click.mockRestore();
    });
  });
});
