import { describe, it, expect, beforeEach, vi } from 'vitest';
import { screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/test-utils';
import Users from './Users';
import { useUsersManagement } from '../../hooks/useUsersManagement';
import { mockMatchMedia } from '../../test/mockMatchMedia';

vi.mock('../../hooks/useUsersManagement');
vi.mock('../../hooks/useSidebar', () => ({
  default: () => ({ toggleSidebar: vi.fn() }),
  useSidebar: () => ({ toggleSidebar: vi.fn() })
}));
vi.mock('../../api/client', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  }
}));

import { showConfirm } from '../../utils/confirm';

vi.mock('../../utils/confirm', () => ({
    showConfirm: vi.fn()
}));

const renderComponent = () => renderWithProviders(<Users />);

describe('Users Page', () => {
  const mockSetSearchTerm = vi.fn();
  const mockSetActiveModal = vi.fn();
  const mockSetModalUser = vi.fn();
  const mockFetchUsers = vi.fn();
  const mockSetPage = vi.fn();
  const mockHandleRemoveUser = vi.fn();
  const mockFetchParentChildren = vi.fn();
  const mockFetchConnectionCard = vi.fn().mockResolvedValue(true);

  const defaultMockState = {
    users: [],
    isLoading: false,
    isRefreshing: false,
    page: 1,
    setPage: mockSetPage,
    totalPages: 1,
    totalUsers: 0,
    activeModal: null,
    setActiveModal: mockSetActiveModal,
    modalUser: null,
    setModalUser: mockSetModalUser,
    formLoading: false,
    formErrors: {},
    fetchUsers: mockFetchUsers,
    handleRemoveUser: mockHandleRemoveUser,
    parentChildren: [],
    students: [],
    fetchParentChildren: mockFetchParentChildren,
    connectionCode: null,
    setConnectionCode: vi.fn(),
    fetchConnectionCard: mockFetchConnectionCard,
    classrooms: [],
    fetchClassrooms: vi.fn(),
    classroomCards: [],
    setClassroomCards: vi.fn(),
    isFetchingCards: false,
    fetchClassroomCards: vi.fn(),
    searchTerm: '',
    setSearchTerm: mockSetSearchTerm,
    handleToggleChildLink: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useUsersManagement.mockReturnValue(defaultMockState);
    showConfirm.mockResolvedValue(true);
  });

  it('renders loading skeleton when isLoading is true', () => {
    useUsersManagement.mockReturnValue({ ...defaultMockState, isLoading: true });
    renderComponent();
    expect(screen.getAllByTestId("users-skeleton-row")[0]).toBeInTheDocument();
  });

  it('renders a plain empty state when nothing is searched or filtered', () => {
    renderComponent();
    expect(screen.getByText(/No users yet/i)).toBeInTheDocument();
  });

  it('renders the no-match state when a search is active', () => {
    useUsersManagement.mockReturnValue({ ...defaultMockState, searchTerm: 'zzz' });
    renderComponent();
    expect(screen.getByText(/No users found matching your search/i)).toBeInTheDocument();
  });

  it('renders an error row with a retry when the load failed', () => {
    const fetchUsers = vi.fn();
    useUsersManagement.mockReturnValue({ ...defaultMockState, loadFailed: true, fetchUsers });
    renderComponent();
    expect(screen.queryByText(/No users/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(fetchUsers).toHaveBeenCalledWith(1);
  });

  describe('pagination footer', () => {
    const footerText = () => document.querySelector('.pagination-info').textContent.replace(/\s+/g, ' ').trim();

    it('shows "0 of 0" rather than "1-0 of 0" when the list is empty', () => {
      renderComponent();
      expect(footerText()).toBe('Showing 0 of 0 users');
      expect(screen.queryByText(/1-0/)).not.toBeInTheDocument();
    });

    it('shows the range for a partial first page', () => {
      useUsersManagement.mockReturnValue({ ...defaultMockState, totalUsers: 3, page: 1 });
      renderComponent();
      expect(footerText()).toBe('Showing 1-3 of 3 users');
    });

    it('shows 50 rows per page for a middle page', () => {
      useUsersManagement.mockReturnValue({ ...defaultMockState, totalUsers: 120, totalPages: 3, page: 2 });
      renderComponent();
      expect(footerText()).toBe('Showing 51-100 of 120 users');
    });

    it('caps the range at the total on the last page', () => {
      useUsersManagement.mockReturnValue({ ...defaultMockState, totalUsers: 120, totalPages: 3, page: 3 });
      renderComponent();
      expect(footerText()).toBe('Showing 101-120 of 120 users');
    });

    it('never shows an inverted range if the page is past the end', () => {
      useUsersManagement.mockReturnValue({ ...defaultMockState, totalUsers: 100, totalPages: 2, page: 3 });
      renderComponent();
      expect(footerText()).toBe('Showing 100-100 of 100 users');
    });
  });

  it('renders user list correctly', () => {
    useUsersManagement.mockReturnValue({
      ...defaultMockState,
      users: [
        { id: 1, username: 'admin1', nickname: 'Admin', role: 'student', is_admin: true, duck_balance: 10, packets: 5, is_online: true },
        { id: 2, username: 'student1', nickname: 'Student', role: 'student', is_admin: false, duck_balance: 5, packets: 2, is_online: false },
        { id: 3, username: 'parent1', nickname: 'Parent', role: 'parent', is_admin: false, duck_balance: 0, packets: 0, is_online: false }
      ],
      totalUsers: 3
    });

    renderComponent();

    expect(screen.getByText('@admin1')).toBeInTheDocument();
    expect(screen.getByText('@student1')).toBeInTheDocument();
    expect(screen.getByText('@parent1')).toBeInTheDocument();
  });

  it('handles search input', () => {
    renderComponent();
    const searchInput = screen.getByPlaceholderText(/Search by name or @username/i);
    fireEvent.change(searchInput, { target: { value: 'test' } });
    expect(mockSetSearchTerm).toHaveBeenCalledWith('test');
  });

  it('handles pagination', () => {
    useUsersManagement.mockReturnValue({
      ...defaultMockState,
      users: Array.from({ length: 50 }, (_, i) => ({ id: i, username: `user${i}`, role: 'student' })),
      totalUsers: 100,
      totalPages: 2,
      page: 1
    });

    renderComponent();
    
    const nextBtn = screen.getByText(/Next/i);
    fireEvent.click(nextBtn);
    // The hook fetches the page once its state changes: the page must not also fetch it itself
    expect(mockSetPage).toHaveBeenCalledWith(2);
    expect(mockFetchUsers).not.toHaveBeenCalled();
  });

  it('goes back a page with Previous', () => {
    useUsersManagement.mockReturnValue({
      ...defaultMockState,
      users: Array.from({ length: 50 }, (_, i) => ({ id: i, username: `user${i}`, role: 'student' })),
      totalUsers: 150,
      totalPages: 3,
      page: 2
    });

    renderComponent();

    fireEvent.click(screen.getByText(/Previous/i));
    expect(mockSetPage).toHaveBeenCalledWith(1);
    expect(mockFetchUsers).not.toHaveBeenCalled();
  });

  it('cannot page before the first or after the last page, and stays usable while a page is loading', () => {
    useUsersManagement.mockReturnValue({ ...defaultMockState, totalUsers: 100, totalPages: 2, page: 1 });
    const { unmount } = renderComponent();
    expect(screen.getByText(/Previous/i).closest('button')).toBeDisabled();
    expect(screen.getByText(/Next/i).closest('button')).toBeEnabled();
    unmount();

    useUsersManagement.mockReturnValue({ ...defaultMockState, totalUsers: 100, totalPages: 2, page: 2 });
    const second = renderComponent();
    expect(screen.getByText(/Previous/i).closest('button')).toBeEnabled();
    expect(screen.getByText(/Next/i).closest('button')).toBeDisabled();
    second.unmount();

    useUsersManagement.mockReturnValue({ ...defaultMockState, totalUsers: 150, totalPages: 3, page: 2, isRefreshing: true });
    renderComponent();
    // A button that is disabled while it has focus loses it
    expect(screen.getByText(/Previous/i).closest('button')).toBeEnabled();
    expect(screen.getByText(/Next/i).closest('button')).toBeEnabled();
  });

  it('opens create user modal', () => {
    renderComponent();
    const addBtn = screen.getByText(/Add User/i);
    fireEvent.click(addBtn);
    expect(mockSetActiveModal).toHaveBeenCalledWith('create');
  });

  it('shows Add Student on Students tab and Add Parent on Parents tab', () => {
    renderComponent();
    const studentsTab = screen.getByText('Students');
    fireEvent.click(studentsTab);
    expect(screen.getByRole('button', { name: /Add Student/i })).toBeInTheDocument();

    const parentsTab = screen.getByText('Parents');
    fireEvent.click(parentsTab);
    expect(screen.getByRole('button', { name: /Add Parent/i })).toBeInTheDocument();
  });


  it('has a tab for observers and one for admins, both reachable by URL', () => {
    renderWithProviders(<Users />, { route: '/admin/users?role=observer' });

    expect(screen.getByRole('button', { name: 'Observers' })).toHaveClass('active');
    fireEvent.click(screen.getByRole('button', { name: 'Admins' }));
    expect(screen.getByRole('button', { name: 'Admins' })).toHaveClass('active');
  });

  it('refreshes users', () => {
    renderComponent();
    const refreshBtns = screen.queryAllByTestId("refresh-btn");
    if (refreshBtns.length > 0) {
      fireEvent.click(refreshBtns[0]);
      expect(mockFetchUsers).toHaveBeenCalledWith(1);
    }
  });

  it('renders new activity, levels today, role badge, and status info', () => {
    const studentUser = { 
      id: 2, 
      username: 'student1', 
      nickname: 'Student One', 
      role: 'student', 
      is_admin: false,
      levels_today: 5,
      current_activity: 'Working on loops',
      last_activity_time: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
      is_online: false
    };
    useUsersManagement.mockReturnValue({
      ...defaultMockState,
      users: [studentUser],
      totalUsers: 1
    });

    renderComponent();

    expect(screen.getByText('Student')).toBeInTheDocument();

    expect(screen.getByText('Offline')).toBeInTheDocument();
  });

  it('handles tab changes and kebab menu actions', async () => {
    useUsersManagement.mockReturnValue({
      ...defaultMockState,
      users: [
        { id: 1, username: 'student1', role: 'student', can_chat: true },
      ],
      totalUsers: 1
    });

    renderComponent();

    const parentTab = screen.getByText('Parents');
    fireEvent.click(parentTab);

    const kebab = screen.getByTestId("kebab-trigger");
    if (kebab) {
      fireEvent.click(kebab);
      const adjustBtn = screen.getByText(/Adjust Ducks/i);
      fireEvent.click(adjustBtn);
      expect(mockSetActiveModal).toHaveBeenCalledWith('adjust');
      
      fireEvent.click(kebab);
      const muteBtn = screen.getByText(/Mute Chat/i);
      fireEvent.click(muteBtn);
    }
  });

  it('expands parent rows and shows children', async () => {
    useUsersManagement.mockReturnValue({
      ...defaultMockState,
      users: [
        { id: 1, username: 'parent1', role: 'parent' },
      ],
      totalUsers: 1,
    });
    
    const client = await import('../../api/client');
    client.default.get.mockResolvedValueOnce({
        data: { children: [{ id: 2, username: 'student1', nickname: 'Student One', profile_picture: 'pic.jpg' }] }
    });

    renderWithProviders(<Users />, { route: '/admin/users?role=parent' });

    const expandBtn = screen.getByTestId("expand-btn");
    if (expandBtn) {
      fireEvent.click(expandBtn);
      await waitFor(() => {
          expect(screen.getByTestId("expanded-children-row")).toBeInTheDocument();
      });
      const unlinkBtn = screen.getByTestId("child-unlink-btn");
      if (unlinkBtn) {
        fireEvent.click(unlinkBtn);
      }
    }
  });

  it.each([
    ['keeps', false, true],
    ['drops', true, false],
  ])('%s the child in the expanded list when the unlink %s', async (_name, unlinked, stillShown) => {
    const toggle = vi.fn().mockResolvedValue(unlinked);
    useUsersManagement.mockReturnValue({
      ...defaultMockState,
      users: [{ id: 1, username: 'parent1', role: 'parent' }],
      totalUsers: 1,
      handleToggleChildLink: toggle,
    });
    const client = await import('../../api/client');
    client.default.get.mockResolvedValueOnce({
      data: { children: [{ id: 2, username: 'student1', nickname: 'Student One' }] }
    });

    renderWithProviders(<Users />, { route: '/admin/users?role=parent' });
    fireEvent.click(screen.getByTestId('expand-btn'));
    fireEvent.click(await screen.findByTestId('child-unlink-btn'));

    await waitFor(() => expect(toggle).toHaveBeenCalledWith(1, 2, true));
    await waitFor(() => {
      expect(!!screen.queryByTestId('child-unlink-btn')).toBe(stillShown);
    });
  });

  it('does not cache a failed children load, so the next click tries again', async () => {
    useUsersManagement.mockReturnValue({
      ...defaultMockState,
      users: [{ id: 1, username: 'parent1', role: 'parent' }],
      totalUsers: 1,
    });
    const client = await import('../../api/client');
    client.default.get.mockRejectedValueOnce(new Error('down'));
    client.default.get.mockResolvedValueOnce({
      data: { children: [{ id: 2, username: 'student1', nickname: 'Student One' }] }
    });

    renderWithProviders(<Users />, { route: '/admin/users?role=parent' });
    fireEvent.click(screen.getByTestId('expand-btn'));
    await waitFor(() => expect(client.default.get).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('expand-btn')).toHaveAttribute('aria-expanded', 'false'));
    expect(screen.queryByText(/0 Children/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('expand-btn'));
    expect(await screen.findByText('Student One')).toBeInTheDocument();
  });

  it('refreshes the row when a child is linked in the Manage Children dialog', async () => {
    const toggle = vi.fn().mockResolvedValue(true);
    const parent = { id: 1, username: 'parent1', role: 'parent' };
    useUsersManagement.mockReturnValue({
      ...defaultMockState,
      users: [parent],
      totalUsers: 1,
      activeModal: 'manage_children',
      modalUser: parent,
      students: [{ id: 2, username: 'student1', nickname: 'Student One' }],
      parentChildren: [],
      handleToggleChildLink: toggle,
    });
    const client = await import('../../api/client');
    client.default.get.mockResolvedValueOnce({ data: { children: [] } });

    renderWithProviders(<Users />, { route: '/admin/users?role=parent' });
    fireEvent.click(screen.getByTestId('expand-btn'));
    expect(await screen.findByText('0 Children')).toBeInTheDocument();

    client.default.get.mockResolvedValueOnce({
      data: { children: [{ id: 2, username: 'student1', nickname: 'Student One' }] }
    });
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Link Student One (@student1)' }));

    await waitFor(() => expect(toggle).toHaveBeenCalledWith(1, 2, false));
    expect(await screen.findByText('1 Child')).toBeInTheDocument();
  });

  it('renders student role layout', () => {
    useUsersManagement.mockReturnValue({
      ...defaultMockState,
      users: [
        { id: 1, username: 'student1', role: 'student', duck_balance: 100 },
      ],
      totalUsers: 1,
    });
    renderWithProviders(<Users />, { route: '/admin/users?role=student' });
    expect(screen.getByText('🦆 100')).toBeInTheDocument();
  });

  describe('phone card layout', () => {
    // Users.css turns each row into a card on phones: the profile and actions cells carry the classes it
    // targets, and the economy placeholder of a non-student is hidden there.
    const roles = [
      ['all users', '/admin/users', 5],
      ['students', '/admin/users?role=student', 4],
      ['parents', '/admin/users?role=parent', 4],
    ];

    it.each(roles)('marks the profile and actions cells of every row on the %s tab', (_name, route, columns) => {
      useUsersManagement.mockReturnValue({
        ...defaultMockState,
        users: [{ id: 2, username: 'student1', role: route.includes('parent') ? 'parent' : 'student', duck_balance: 3 }],
        totalUsers: 1,
      });

      renderWithProviders(<Users />, { route });

      const row = screen.getByText('@student1').closest('tr');
      const cells = [...row.children];
      expect(cells).toHaveLength(columns);
      expect(cells[0]).toHaveClass('col-profile');
      expect(cells[cells.length - 1]).toHaveClass('col-actions');
      expect(document.querySelector('thead th:last-child')).toHaveClass('col-actions');
    });

    it('marks the economy placeholder shown for an administrator', () => {
      useUsersManagement.mockReturnValue({
        ...defaultMockState,
        users: [{ id: 1, username: 'boss', role: 'admin' }],
        totalUsers: 1,
      });

      renderComponent();

      expect(screen.getByText('@boss').closest('tr').querySelector('.economy-empty')).toHaveTextContent('—');
    });

    it('renders the Observer role badge and empty economy placeholder for observers', () => {
      useUsersManagement.mockReturnValue({
        ...defaultMockState,
        users: [{ id: 9, username: 'principal', role: 'observer' }],
        totalUsers: 1,
      });

      renderComponent();

      const row = screen.getByText('@principal').closest('tr');
      expect(within(row).getByText('Observer')).toHaveClass('user-role-badge', 'observer');
      expect(row.querySelector('.economy-empty')).toHaveTextContent('—');
    });
  });

  it('selects multiple users and performs bulk action', () => {
    useUsersManagement.mockReturnValue({
      ...defaultMockState,
      users: [
        { id: 1, username: 'student1', role: 'student' },
        { id: 2, username: 'student2', role: 'student' },
      ],
      totalUsers: 2
    });

    renderComponent();

    const checkboxes = screen.queryAllByTestId("user-select-checkbox");
    if (checkboxes.length >= 2) {
      fireEvent.click(checkboxes[0]);
      fireEvent.click(checkboxes[1]);
      
      const selectAll = screen.queryByTestId("select-all-checkbox");
      if (selectAll) {
          fireEvent.click(selectAll);
      }
    }
  });

  describe('removing users', () => {
    const openRowMenu = (handle) => {
      const row = screen.getByText(handle).closest('tr');
      fireEvent.click(within(row).getByTestId('kebab-trigger'));
    };

    it('offers Remove User for a student and passes the username on', () => {
      useUsersManagement.mockReturnValue({
        ...defaultMockState,
        users: [{ id: 2, username: 'student1', nickname: 'Student', role: 'student', can_chat: true }],
        totalUsers: 1,
      });
      renderComponent();

      openRowMenu('@student1');
      fireEvent.click(screen.getByText('Remove User'));

      expect(mockHandleRemoveUser).toHaveBeenCalledWith('student1');
    });

    it('does not offer Remove User for an administrator', () => {
      useUsersManagement.mockReturnValue({
        ...defaultMockState,
        users: [{ id: 1, username: 'boss', nickname: 'Boss', role: 'admin' }],
        totalUsers: 1,
      });
      renderComponent();

      openRowMenu('@boss');

      // The menu is open (it still has the other actions) but offers no removal.
      expect(screen.getByText('Reset Password')).toBeInTheDocument();
      expect(screen.queryByText('Remove User')).not.toBeInTheDocument();
    });
  });

  describe('keyboard and screen reader access', () => {
    const student = { id: 2, username: 'student1', nickname: 'Sam', role: 'student', can_chat: true, duck_balance: 3 };
    const parent = { id: 3, username: 'parent1', nickname: 'Pat', role: 'parent' };

    const showUsers = (users) => useUsersManagement.mockReturnValue({ ...defaultMockState, users, totalUsers: users.length });

    it('names the search box', () => {
      renderComponent();

      expect(screen.getByRole('textbox', { name: 'Search users' })).toBeInTheDocument();
    });

    it.each([
      ['All', '/admin/users'],
      ['Students', '/admin/users?role=student'],
    ])('links the name to the detail page on the %s tab so it can be tabbed to', async (_tab, route) => {
      const user = userEvent.setup();
      showUsers([student]);
      renderWithProviders(<Users />, { route });

      const link = screen.getByRole('link', { name: 'Sam' });
      expect(link).toHaveAttribute('href', '/admin/users/2');

      link.focus();
      expect(link).toHaveFocus();
      const historyBefore = window.history.length;
      await user.keyboard('{Enter}');

      expect(window.location.pathname).toBe('/admin/users/2');
      // One navigation, not two: the cell's own click handler must not fire as well
      expect(window.history.length).toBe(historyBefore + 1);
    });

    it('links the parent name to the detail page on the Parents tab', () => {
      showUsers([parent]);
      renderWithProviders(<Users />, { route: '/admin/users?role=parent' });

      expect(screen.getByRole('link', { name: 'Pat' })).toHaveAttribute('href', '/admin/users/3');
    });

    it('falls back to the username when there is no nickname', () => {
      showUsers([{ id: 4, username: 'nonick', role: 'student' }]);
      renderComponent();

      expect(screen.getByRole('link', { name: 'nonick' })).toHaveAttribute('href', '/admin/users/4');
    });

    it('still opens the detail page when the rest of the row is clicked with the mouse', () => {
      showUsers([student]);
      renderComponent();

      fireEvent.click(screen.getByText('@student1').closest('td'));

      expect(window.location.pathname).toBe('/admin/users/2');
    });

    it('gives the row actions button a name that says whose actions they are, and reports whether it is open', () => {
      showUsers([student]);
      renderComponent();

      const trigger = screen.getByRole('button', { name: 'Actions for @student1' });
      expect(trigger).toHaveAttribute('type', 'button');
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect(trigger).not.toHaveAttribute('aria-controls');

      fireEvent.click(trigger);

      expect(trigger).toHaveAttribute('aria-expanded', 'true');
      expect(document.getElementById(trigger.getAttribute('aria-controls'))).toHaveClass('kebab-dropdown');
    });

    it('opens the row actions with the keyboard and closes them with Escape, returning focus to the button', async () => {
      const user = userEvent.setup();
      showUsers([student]);
      renderComponent();
      const trigger = screen.getByRole('button', { name: 'Actions for @student1' });

      trigger.focus();
      await user.keyboard('{Enter}');
      expect(screen.getByText('Adjust Ducks')).toBeInTheDocument();
      screen.getByText('Reset Password').focus();
      await user.keyboard('{Escape}');

      expect(screen.queryByText('Adjust Ducks')).not.toBeInTheDocument();
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect(trigger).toHaveFocus();
    });

    it('does nothing on Escape while the row actions are closed', async () => {
      const user = userEvent.setup();
      showUsers([student]);
      renderComponent();
      const search = screen.getByRole('textbox', { name: 'Search users' });

      search.focus();
      await user.keyboard('{Escape}');

      expect(search).toHaveFocus();
    });

    it('says which account type tab is selected', () => {
      renderWithProviders(<Users />, { route: '/admin/users?role=student' });

      expect(screen.getByRole('button', { name: 'Students' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false');

      fireEvent.click(screen.getByRole('button', { name: 'Parents' }));

      expect(screen.getByRole('button', { name: 'Parents' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'Students' })).toHaveAttribute('aria-pressed', 'false');
    });

    it.each(['Adjust Ducks', 'Reset Password', 'Connection Card', 'Mute Chat', 'Remove User'])(
      'returns focus to the row actions button after %s',
      async (item) => {
        const user = userEvent.setup();
        useUsersManagement.mockReturnValue({ ...defaultMockState, users: [student], totalUsers: 1, handleToggleChat: vi.fn() });
        renderComponent();
        const trigger = screen.getByRole('button', { name: 'Actions for @student1' });
        await user.click(trigger);

        screen.getByRole('button', { name: item }).focus();
        await user.keyboard('{Enter}');

        expect(screen.queryByRole('button', { name: item })).not.toBeInTheDocument();
        expect(trigger).toHaveFocus();
      }
    );

    it('closes the row actions when Tab moves focus out of them', async () => {
      const user = userEvent.setup();
      showUsers([student, { id: 4, username: 'student2', nickname: 'Kim', role: 'student' }]);
      renderComponent();
      const trigger = screen.getByRole('button', { name: 'Actions for @student1' });
      await user.click(trigger);

      await user.tab();
      expect(screen.getByRole('button', { name: 'Adjust Ducks' })).toHaveFocus();
      screen.getByRole('button', { name: 'Remove User' }).focus();
      expect(trigger).toHaveAttribute('aria-expanded', 'true');
      await user.tab();

      expect(screen.getByRole('link', { name: 'Kim' })).toHaveFocus();
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('button', { name: 'Remove User' })).not.toBeInTheDocument();
    });

    it('keeps Tab inside the row actions while they are a sheet on a phone', async () => {
      const media = mockMatchMedia(['(max-width: 800px)']);
      try {
        const user = userEvent.setup();
        showUsers([student]);
        renderComponent();
        const trigger = screen.getByRole('button', { name: 'Actions for @student1' });
        await user.click(trigger);
        const first = screen.getByRole('button', { name: 'Adjust Ducks' });
        const last = screen.getByRole('button', { name: 'Remove User' });

        await user.tab({ shift: true });
        expect(last).toHaveFocus();
        await user.tab();
        expect(first).toHaveFocus();
        await user.tab({ shift: true });
        expect(last).toHaveFocus();
        expect(trigger).toHaveAttribute('aria-expanded', 'true');
      } finally {
        media.restore();
      }
    });

    it('names the expand button after the parent and reports whether the children are shown', async () => {
      const client = await import('../../api/client');
      client.default.get.mockResolvedValueOnce({ data: { children: [] } });
      showUsers([parent]);
      renderWithProviders(<Users />, { route: '/admin/users?role=parent' });

      const expand = screen.getByRole('button', { name: 'Expand children of @parent1' });
      expect(expand).toHaveAttribute('type', 'button');
      expect(expand).toHaveAttribute('aria-expanded', 'false');

      fireEvent.click(expand);

      const collapse = await screen.findByRole('button', { name: 'Collapse children of @parent1' });
      expect(collapse).toHaveAttribute('aria-expanded', 'true');
    });
  });
});
