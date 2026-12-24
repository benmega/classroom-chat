import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import toast from 'react-hot-toast';
import { CreateUserModal, AdjustDucksModal, AdjustPacketsModal, ResetPasswordModal, ManageChildrenModal, ConnectionCardModal, BulkConnectionCardsModal, AddCourseModal, EnrollStudentModal } from './AdminModals';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

describe('AdminModals', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('CreateUserModal', () => {
    it('renders and submits correctly', async () => {
      const onClose = vi.fn();
      const onSubmit = vi.fn((e) => e.preventDefault());
      
      render(
        <CreateUserModal 
          isOpen={true} 
          onClose={onClose} 
          onSubmit={onSubmit} 
          formErrors={{}} 
          loading={false} 
        />
      );

      expect(screen.getByText('Create New User')).toBeInTheDocument();
      
      const usernameInput = document.querySelector('input[name="username"]');
      const passwordInput = document.querySelector('input[name="password"]');
      
      await userEvent.type(usernameInput, 'testuser');
      await userEvent.type(passwordInput, 'password123');
      
      const toggleBtn = screen.getByRole('button', { name: 'Show password' });
      await userEvent.click(toggleBtn);
      expect(passwordInput).toHaveAttribute('type', 'text');
      await userEvent.click(toggleBtn);
      expect(passwordInput).toHaveAttribute('type', 'password');

      await userEvent.click(screen.getByRole('button', { name: 'Create User' }));
      expect(onSubmit).toHaveBeenCalled();
    });

    it('shows errors and loading state', () => {
      render(
        <CreateUserModal 
          isOpen={true} 
          onClose={vi.fn()} 
          onSubmit={vi.fn()} 
          formErrors={{ username: 'Username is taken', password: 'Password too short' }} 
          loading={true} 
        />
      );

      expect(screen.getByText('Username is taken')).toBeInTheDocument();
      expect(screen.getByText('Password too short')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Creating...' })).toBeDisabled();
    });

    it('ties each error to its field, announces it and focuses the first invalid field', () => {
      const props = { isOpen: true, onClose: vi.fn(), onSubmit: vi.fn(), loading: false };
      const { rerender } = render(<CreateUserModal {...props} formErrors={{}} />);
      const username = screen.getByLabelText('Username');
      const password = screen.getByLabelText('Initial Password');
      expect(username).not.toHaveAttribute('aria-invalid');

      rerender(<CreateUserModal {...props} formErrors={{ password: 'Initial password is required' }} />);

      expect(password).toHaveAttribute('aria-invalid', 'true');
      expect(password).toHaveAccessibleDescription('Initial password is required');
      expect(screen.getByRole('alert')).toHaveTextContent('Initial password is required');
      expect(password).toHaveFocus();
      expect(username).not.toHaveAttribute('aria-invalid');

      rerender(<CreateUserModal {...props} formErrors={{ username: 'Username is required', password: 'Initial password is required' }} />);

      expect(username).toHaveAccessibleDescription('Username is required');
      expect(username).toHaveFocus();
    });

    it('renders role selector and switches duck balance field visibility', async () => {
      render(
        <CreateUserModal 
          isOpen={true} 
          onClose={vi.fn()} 
          onSubmit={vi.fn()} 
          formErrors={{}} 
          loading={false} 
        />
      );

      const roleSelect = screen.getByLabelText('Role');
      expect(roleSelect).toHaveValue('student');
      expect(screen.getByLabelText('Starting Duck Balance')).toBeInTheDocument();

      await userEvent.selectOptions(roleSelect, 'parent');
      expect(screen.queryByLabelText('Starting Duck Balance')).not.toBeInTheDocument();
      expect(document.querySelector('input[type="hidden"][name="ducks"]')).toHaveValue('0');

      await userEvent.selectOptions(roleSelect, 'observer');
      expect(screen.queryByLabelText('Starting Duck Balance')).not.toBeInTheDocument();
      expect(document.querySelector('input[type="hidden"][name="ducks"]')).toHaveValue('0');

      await userEvent.selectOptions(roleSelect, 'admin');
      expect(screen.queryByLabelText('Starting Duck Balance')).not.toBeInTheDocument();
      expect(document.querySelector('input[type="hidden"][name="ducks"]')).toHaveValue('0');
    });

    it('respects defaultRole prop', () => {
      render(
        <CreateUserModal 
          isOpen={true} 
          onClose={vi.fn()} 
          onSubmit={vi.fn()} 
          formErrors={{}} 
          loading={false} 
          defaultRole="parent"
        />
      );

      expect(screen.getByLabelText('Role')).toHaveValue('parent');
      expect(screen.queryByLabelText('Starting Duck Balance')).not.toBeInTheDocument();
    });
  });

  describe('AdjustDucksModal', () => {
    const users = [
      { id: '1', username: 'user1', duck_balance: 10 },
      { id: '2', username: 'user2', duck_balance: 5 }
    ];

    it('renders with specific user', () => {
      render(
        <AdjustDucksModal 
          isOpen={true} 
          onClose={vi.fn()} 
          onSubmit={vi.fn()} 
          user={users[0]} 
          users={users} 
          formErrors={{}} 
          loading={false} 
        />
      );

      expect(screen.getByText('user1')).toBeInTheDocument();
      expect(screen.getByText('@user1')).toBeInTheDocument();
      expect(document.querySelector('input[name="amount"]')).toBeInTheDocument();
    });

    it('renders with select when no specific user', async () => {
      const onSubmit = vi.fn((e) => e.preventDefault());
      render(
        <AdjustDucksModal 
          isOpen={true} 
          onClose={vi.fn()} 
          onSubmit={onSubmit} 
          user={null} 
          users={users} 
          formErrors={{}} 
          loading={false} 
        />
      );

      expect(screen.getByRole('combobox')).toBeInTheDocument();
      const options = screen.getAllByRole('option');
      expect(options).toHaveLength(3);
      expect(screen.getByText('user1 (Balance: 🦆 10.0)')).toBeInTheDocument();

      await userEvent.selectOptions(screen.getByRole('combobox'), 'user1');
      await userEvent.type(document.querySelector('input[name="amount"]'), '5');
      await userEvent.click(screen.getByRole('button', { name: 'Apply Adjustment' }));

      expect(onSubmit).toHaveBeenCalled();
    });
  });

  describe('AdjustPacketsModal', () => {
    const users = [
      { id: '1', username: 'user1', packets: 2.5 }
    ];

    it('renders and submits', async () => {
      const onSubmit = vi.fn((e) => e.preventDefault());
      render(
        <AdjustPacketsModal 
          isOpen={true} 
          onClose={vi.fn()} 
          onSubmit={onSubmit} 
          user={users[0]} 
          users={users} 
          formErrors={{}} 
          loading={false} 
        />
      );

      expect(screen.getByText('user1')).toBeInTheDocument();
      await userEvent.type(document.querySelector('input[name="amount"]'), '1.5');
      await userEvent.click(screen.getByRole('button', { name: 'Apply Adjustment' }));
      expect(onSubmit).toHaveBeenCalled();
    });
  });



  describe('ResetPasswordModal', () => {
    it('renders and toggles passwords', async () => {
      const user = { username: 'resetuser' };
      const onSubmit = vi.fn((e) => e.preventDefault());

      render(
        <ResetPasswordModal 
          isOpen={true} 
          onClose={vi.fn()} 
          onSubmit={onSubmit} 
          user={user} 
          formErrors={{}} 
          loading={false} 
        />
      );

      const newPassInput = document.querySelector('input[name="new_password"]');
      const confirmPassInput = document.querySelector('input[name="confirm_password"]');

      expect(newPassInput).toHaveAttribute('type', 'password');
      
      const toggleBtns = [
        screen.getByRole('button', { name: 'Show new password' }),
        screen.getByRole('button', { name: 'Show confirm password' }),
      ];

      await userEvent.click(toggleBtns[0]);
      expect(newPassInput).toHaveAttribute('type', 'text');

      await userEvent.click(toggleBtns[1]);
      expect(confirmPassInput).toHaveAttribute('type', 'text');

      await userEvent.type(newPassInput, 'newpass');
      await userEvent.type(confirmPassInput, 'newpass');
      await userEvent.click(screen.getByRole('button', { name: 'Reset Password' }));
      expect(onSubmit).toHaveBeenCalled();
    });
  });

  describe('ManageChildrenModal', () => {
    const users = [
      { id: 'student1', role: 'student', username: 'stud1' },
      { id: 'student2', role: 'student', username: 'stud2' }
    ];
    const parentChildren = [{ id: 'student1' }];

    it('renders and toggles link', async () => {
      const parent = { id: 'parent1', username: 'parentuser' };
      const onToggleLink = vi.fn();

      render(
        <ManageChildrenModal 
          isOpen={true} 
          onClose={vi.fn()} 
          parent={parent}
          students={users}
          parentChildren={parentChildren}
          onToggleLink={onToggleLink}
          loading={false}
        />
      );

      expect(screen.getByText('Manage Children: parentuser')).toBeInTheDocument();
      expect(screen.getByText('stud1')).toBeInTheDocument();
      expect(screen.getByText('stud2')).toBeInTheDocument();

      // Each button names the account it changes
      const unlinkBtn = screen.getByRole('button', { name: 'Unlink stud1 (@stud1)' });
      const linkBtn = screen.getByRole('button', { name: 'Link stud2 (@stud2)' });

      await userEvent.click(unlinkBtn);
      expect(onToggleLink).toHaveBeenCalledWith('parent1', 'student1', true);

      await userEvent.click(linkBtn);
      expect(onToggleLink).toHaveBeenCalledWith('parent1', 'student2', false);
    });
  });

  describe('accessibility', () => {
    const users = [{ id: '1', username: 'user1', duck_balance: 10, packets: 2 }];

    it('lets keyboard users reach the password toggle and tells screen readers whether the password is shown', async () => {
      const user = userEvent.setup();
      render(<CreateUserModal isOpen onClose={vi.fn()} onSubmit={vi.fn()} formErrors={{}} loading={false} />);
      const passwordInput = document.querySelector('input[name="password"]');
      const toggle = screen.getByRole('button', { name: 'Show password' });

      expect(toggle).not.toHaveAttribute('tabindex', '-1');
      expect(toggle).toHaveAttribute('aria-pressed', 'false');
      passwordInput.focus();
      await user.tab();
      expect(toggle).toHaveFocus();

      await user.keyboard('{Enter}');

      expect(passwordInput).toHaveAttribute('type', 'text');
      expect(toggle).toHaveAttribute('aria-pressed', 'true');
    });

    it('names both password toggles of the reset form and reaches them in order', async () => {
      const user = userEvent.setup();
      render(<ResetPasswordModal isOpen onClose={vi.fn()} onSubmit={vi.fn()} user={{ username: 'u' }} formErrors={{}} loading={false} />);

      document.querySelector('input[name="new_password"]').focus();
      await user.tab();
      expect(screen.getByRole('button', { name: 'Show new password' })).toHaveFocus();
      await user.tab();
      expect(document.querySelector('input[name="confirm_password"]')).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('button', { name: 'Show confirm password' })).toHaveFocus();
      await user.keyboard(' ');

      expect(screen.getByRole('button', { name: 'Show confirm password' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'Show new password' })).toHaveAttribute('aria-pressed', 'false');
    });

    const adjustModals = [
      ['AdjustDucksModal', (props) => <AdjustDucksModal {...props} />],
      ['AdjustPacketsModal', (props) => <AdjustPacketsModal {...props} />],
    ];
    const adjustProps = { isOpen: true, onClose: vi.fn(), onSubmit: vi.fn(), users, formErrors: {}, loading: false };

    it.each(adjustModals)('%s labels the user select when there is no specific user', (_name, renderModal) => {
      render(renderModal({ ...adjustProps, user: null }));

      expect(screen.getByLabelText('Target User')).toBe(screen.getByRole('combobox'));
    });

    it.each(adjustModals)('%s names the user badge instead of pointing a label at a hidden input', (_name, renderModal) => {
      render(renderModal({ ...adjustProps, user: users[0] }));

      const badge = screen.getByRole('group', { name: 'Target User' });
      expect(badge).toHaveTextContent('@user1');
      expect(screen.getByText('Target User').tagName).not.toBe('LABEL');
      expect(document.querySelector('input[type="hidden"]')).toHaveValue('user1');
    });

    it('names the list of students in the manage-children dialog', () => {
      render(
        <ManageChildrenModal
          isOpen
          onClose={vi.fn()}
          parent={{ id: 'p', username: 'pat' }}
          students={[{ id: 's1', role: 'student', username: 'stud1' }]}
          parentChildren={[]}
          onToggleLink={vi.fn()}
          loading={false}
        />
      );

      const list = screen.getByRole('group', { name: 'Select Students to Link' });
      expect(list).toHaveTextContent('stud1');
      expect(document.querySelector('label[for="input-280"]')).toBeNull();
    });
  });

  describe('ConnectionCardModal', () => {
    it('renders with student and code', () => {
      const student = { username: 'conn_stud' };
      render(
        <ConnectionCardModal 
          isOpen={true} 
          onClose={vi.fn()} 
          student={student} 
          connectionCode="ABC-123" 
        />
      );

      expect(screen.getByText('conn_stud')).toBeInTheDocument();
      expect(screen.getByText('@conn_stud')).toBeInTheDocument();
      expect(screen.getByText('ABC-123')).toBeInTheDocument();
    });
  });

  describe('BulkConnectionCardsModal', () => {
    it('renders and fetches data on open', async () => {
      const fetchClassroomCards = vi.fn();

      const { rerender } = render(
        <BulkConnectionCardsModal 
          isOpen={true} 
          onClose={vi.fn()} 
          classroomCards={[]}
          isFetchingCards={false}
          fetchClassroomCards={fetchClassroomCards}
        />
      );

      expect(fetchClassroomCards).toHaveBeenCalled();

      rerender(
        <BulkConnectionCardsModal 
          isOpen={true} 
          onClose={vi.fn()} 
          classroomCards={[{ id: 'card1', username: 'stud1', connection_code: 'XYZ-987' }]}
          isFetchingCards={false}
          fetchClassroomCards={fetchClassroomCards}
        />
      );

      expect(screen.getByText('stud1')).toBeInTheDocument();
      expect(screen.getByText('XYZ-987')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Print 1 Cards' })).toBeInTheDocument();
    });
  });

  describe('connection QR codes', () => {
    it('draws the card QR in the page, not through a third-party service', () => {
      render(<ConnectionCardModal isOpen onClose={vi.fn()} student={{ username: 'kid' }} connectionCode="CODE123" />);

      const src = screen.getByAltText('QR Code').getAttribute('src');
      expect(src.startsWith('data:image/svg+xml')).toBe(true);
      expect(src).not.toContain('CODE123');
    });

    it('draws every cohort card QR in the page', () => {
      render(
        <BulkConnectionCardsModal
          isOpen
          onClose={vi.fn()}
          classroomCards={[{ id: 1, username: 'kid', connection_code: 'CODE123' }]}
          isFetchingCards={false}
        />
      );

      expect(screen.getByAltText('QR Code for kid').getAttribute('src').startsWith('data:image/svg+xml')).toBe(true);
    });
  });

  describe('BulkConnectionCardsModal after a failed load', () => {
    it('says the cards failed instead of calling the classroom empty', () => {
      render(
        <BulkConnectionCardsModal
          isOpen={true}
          onClose={vi.fn()}
          classroomCards={[]}
          isFetchingCards={false}
          cardsFailed={true}
          fetchClassroomCards={vi.fn()}
        />
      );

      expect(screen.getByText('Cards failed to load.')).toBeInTheDocument();
      expect(screen.queryByText('No students found in this classroom.')).not.toBeInTheDocument();
    });
  });

  describe('EnrollStudentModal', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    const renderEnroll = (availableStudents) => render(
      <EnrollStudentModal
        isOpen={true}
        onClose={vi.fn()}
        onEnroll={vi.fn()}
        availableStudents={availableStudents}
        joinCode="ABC123"
        onRegenerateJoinCode={vi.fn()}
        loading={false}
      />
    );

    it('does not enroll a selected student the search has filtered out', async () => {
      const onEnroll = vi.fn();
      render(
        <EnrollStudentModal
          isOpen={true}
          onClose={vi.fn()}
          onEnroll={onEnroll}
          availableStudents={[{ id: 1, username: 'sam' }, { id: 2, username: 'kim' }]}
          joinCode="ABC123"
          onRegenerateJoinCode={vi.fn()}
          loading={false}
        />
      );

      await userEvent.click(screen.getByTestId('user-row-1'));
      expect(screen.getByRole('button', { name: 'Invite' })).toBeEnabled();

      await userEvent.type(screen.getByLabelText('Search students to enroll'), 'kim');
      expect(screen.getByRole('button', { name: 'Invite' })).toBeDisabled();

      await userEvent.click(screen.getByTestId('user-row-2'));
      await userEvent.click(screen.getByRole('button', { name: 'Invite' }));
      expect(onEnroll).toHaveBeenCalledTimes(1);
      expect(onEnroll).toHaveBeenCalledWith('2');
    });

    describe('copying the invite link', () => {
      const renderLink = () => render(
        <EnrollStudentModal
          isOpen={true}
          onClose={vi.fn()}
          onEnroll={vi.fn()}
          availableStudents={[]}
          joinCode="ABC123"
          joinUrl="https://app.example.test/join-class?code=ABC123"
          onRegenerateJoinCode={vi.fn()}
          loading={false}
        />
      );

      it('copies the link shown, then says so', async () => {
        const user = userEvent.setup();
        const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
        renderLink();

        await user.click(screen.getByRole('button', { name: 'Copy Link' }));

        expect(write).toHaveBeenCalledWith('https://app.example.test/join-class?code=ABC123');
        expect(toast.success).toHaveBeenCalledWith('Invite link copied');
      });

      it('reports a refused clipboard write instead of claiming success', async () => {
        const user = userEvent.setup();
        vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
        renderLink();

        await user.click(screen.getByRole('button', { name: 'Copy Link' }));

        expect(toast.error).toHaveBeenCalledWith('Could not copy');
        expect(toast.success).not.toHaveBeenCalled();
      });
    });

    it('loads each student avatar from the API host and falls back to the bundled default', () => {
      vi.stubEnv('VITE_API_URL', 'https://api.example.com');

      renderEnroll([
        { id: 1, username: 'sam', profile_picture: 'sam.png' },
        { id: 2, username: 'kim', profile_picture: null },
      ]);

      expect(screen.getByAltText('sam')).toHaveAttribute('src', 'https://api.example.com/user/profile_pictures/sam.png');
      expect(screen.getByAltText('kim')).toHaveAttribute('src', '/static/images/Default_pfp.jpg');
    });
  });

  describe('AddCourseModal', () => {
    it('renders course options and handles submission', async () => {
      const onClose = vi.fn();
      const onSubmit = vi.fn();
      const courses = [
        { id: 'course-py', name: 'Python Basics' },
        { id: 'course-js', name: 'JavaScript Basics' }
      ];

      render(
        <AddCourseModal
          isOpen={true}
          onClose={onClose}
          onSubmit={onSubmit}
          courses={courses}
          loading={false}
        />
      );

      expect(screen.getByText('Connect Course to Classroom')).toBeInTheDocument();

      const select = screen.getByLabelText('Select Course');
      await userEvent.selectOptions(select, 'course-py');

      const instanceInput = screen.getByLabelText(/Instance ID/i);
      await userEvent.type(instanceInput, 'inst-123');

      const submitBtn = screen.getByRole('button', { name: 'Connect Course' });
      await userEvent.click(submitBtn);

      expect(onSubmit).toHaveBeenCalledWith({
        course_id: 'course-py',
        instance_id: 'inst-123'
      });
    });

    it('allows entering custom course ID', async () => {
      const onSubmit = vi.fn();

      render(
        <AddCourseModal
          isOpen={true}
          onClose={vi.fn()}
          onSubmit={onSubmit}
          courses={[]}
          loading={false}
        />
      );

      const select = screen.getByLabelText('Select Course');
      await userEvent.selectOptions(select, 'custom');

      const customInput = screen.getByLabelText('Custom Course ID');
      await userEvent.type(customInput, 'Custom_Python_101');
      await userEvent.type(screen.getByLabelText(/Instance ID/i), 'inst-9');

      const submitBtn = screen.getByRole('button', { name: 'Connect Course' });
      await userEvent.click(submitBtn);

      expect(onSubmit).toHaveBeenCalledWith({
        course_id: 'Custom_Python_101',
        instance_id: 'inst-9'
      });
    });
  });
});
