import React from 'react';
import { screen, fireEvent, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Chat from './Chat';
import { renderWithProviders } from '../../test/test-utils';
import { HttpResponse } from 'msw';
import client from '../../api/client';
import toast from 'react-hot-toast';

// ─── Mock dependencies ──────────────────────────────────────────────────────

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../../api/client', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: {} })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

const socketListeners = {};
const mockSocket = {
  connected: false,
  on: vi.fn((event, cb) => {
    socketListeners[event] = cb;
  }),
  off: vi.fn((event) => {
    delete socketListeners[event];
  }),
  emit: vi.fn(),
  disconnect: vi.fn(),
};

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => mockSocket),
}));

vi.mock('emoji-picker-react', () => ({
  default: ({ onEmojiClick }) => (
    <div data-testid="emoji-picker">
      <button onClick={() => onEmojiClick({ emoji: '😊' })}>Pick emoji</button>
    </div>
  ),
}));

// ─── Mock useFeedLogic ──────────────────────────────────────────────────────

const mockHandleSendMessage = vi.fn((e) => e?.preventDefault?.());
const mockHandleTextareaKeyDown = vi.fn();
const mockHandleTextareaChange = vi.fn();
const mockOnEmojiClick = vi.fn();
const mockHandleDeleteMessage = vi.fn();
const mockHandleScroll = vi.fn();
const mockSetShowEmojiPicker = vi.fn();
const mockSetIsGlobal = vi.fn();
const mockSetTargetLive = vi.fn();
const mockSetTargetClassrooms = vi.fn();
const mockSetTargetUsers = vi.fn();

const buildFeedLogic = (overrides = {}) => ({
  user: { id: 1, username: 'testuser', is_admin: false },
  messages: [],
  newMessage: '',
  loading: false,
  isLoadingMore: false,
  hasMore: true,
  showEmojiPicker: false,
  setShowEmojiPicker: mockSetShowEmojiPicker,
  classrooms: [],
  users: [],
  isGlobal: false,
  setIsGlobal: mockSetIsGlobal,
  targetLive: false,
  setTargetLive: mockSetTargetLive,
  targetClassrooms: [],
  setTargetClassrooms: mockSetTargetClassrooms,
  targetUsers: [],
  setTargetUsers: mockSetTargetUsers,
  textareaRef: { current: null },
  emojiPickerRef: { current: null },
  handleSendMessage: mockHandleSendMessage,
  handleTextareaKeyDown: mockHandleTextareaKeyDown,
  handleTextareaChange: mockHandleTextareaChange,
  onEmojiClick: mockOnEmojiClick,
  handleDeleteMessage: mockHandleDeleteMessage,
  handleScroll: mockHandleScroll,
  file: null,
  setFile: vi.fn(),
  ...overrides,
});

vi.mock('../../hooks/useFeedLogic', () => ({
  useFeedLogic: vi.fn(),
}));

import { useFeedLogic } from '../../hooks/useFeedLogic';

describe('Chat Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useFeedLogic.mockReturnValue(buildFeedLogic());
  });

  // ─── Loading State ────────────────────────────────────────────────────────

  it('renders loading state when loading is true', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ loading: true }));
    renderWithProviders(<Chat />);

    expect(screen.getByText(/loading feed/i)).toBeInTheDocument();
  });

  it('announces the loading state to screen readers instead of hiding it', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ loading: true }));
    renderWithProviders(<Chat />);

    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-busy', 'true');
    expect(status).toHaveTextContent('Loading Feed...');
    expect(status.querySelector('.d-none')).toBeNull();
  });

  it('does not render the feed container while loading', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ loading: true }));
    renderWithProviders(<Chat />);

    expect(screen.queryByTestId("feed-container")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/what's on your mind/i)).not.toBeInTheDocument();
  });

  // ─── Main Feed Rendering ──────────────────────────────────────────────────

  it('renders the chat input area when loaded', () => {
    renderWithProviders(<Chat />);

    expect(screen.getByPlaceholderText(/what's on your mind/i)).toBeInTheDocument();
  });

  it('renders the Post button', () => {
    renderWithProviders(<Chat />);

    expect(screen.getByRole('button', { name: /^post$/i })).toBeInTheDocument();
  });

  it('renders the emoji toggle button', () => {
    renderWithProviders(<Chat />);

    expect(screen.getByTitle(/add emoji/i)).toBeInTheDocument();
  });

  it('renders the Live targeting checkbox', () => {
    renderWithProviders(<Chat />);

    expect(screen.getByTitle(/send to online users/i)).toBeInTheDocument();
  });

  it('renders "For" targeting label', () => {
    renderWithProviders(<Chat />);

    expect(screen.getByText(/^for$/i)).toBeInTheDocument();
  });

  // ─── Empty Feed State ─────────────────────────────────────────────────────

  it('shows empty message when no messages', () => {
    renderWithProviders(<Chat />);

    expect(screen.getByText(/no messages to display/i)).toBeInTheDocument();
    expect(screen.getByText(/be the first to post/i)).toBeInTheDocument();
  });

  // ─── Messages Rendering ───────────────────────────────────────────────────

  it('renders chat messages when present', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      messages: [
        {
          id: 1,
          content: 'Hello from testuser',
          user_name: 'testuser',
          user_id: 1,
          created_at: new Date().toISOString(),
          is_global: false,
        },
        {
          id: 2,
          content: 'Another message',
          user_name: 'otheruser',
          user_id: 2,
          created_at: new Date().toISOString(),
          is_global: false,
        },
      ],
    }));

    renderWithProviders(<Chat />);

    expect(screen.getByText('Hello from testuser')).toBeInTheDocument();
    expect(screen.getByText('Another message')).toBeInTheDocument();
    expect(screen.queryByText(/no messages to display/i)).not.toBeInTheDocument();
  });

  it('does not show "end of feed" when hasMore is true', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      messages: [{ id: 1, content: 'msg', user_name: 'u', user_id: 1, created_at: new Date().toISOString() }],
      hasMore: true,
    }));

    renderWithProviders(<Chat />);

    expect(screen.queryByText(/reached the end of the feed/i)).not.toBeInTheDocument();
  });

  it('shows "end of feed" message when hasMore is false and messages exist', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      messages: [{ id: 1, content: 'msg', user_name: 'u', user_id: 1, created_at: new Date().toISOString() }],
      hasMore: false,
    }));

    renderWithProviders(<Chat />);

    expect(screen.getByText(/reached the end of the feed/i)).toBeInTheDocument();
  });

  it('shows "loading more" indicator when isLoadingMore is true', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      messages: [{ id: 1, content: 'msg', user_name: 'u', user_id: 1, created_at: new Date().toISOString() }],
      isLoadingMore: true,
    }));

    renderWithProviders(<Chat />);

    expect(screen.getByText(/loading more/i)).toBeInTheDocument();
  });

  // ─── Textarea & Send ──────────────────────────────────────────────────────

  it('textarea displays newMessage value from hook', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ newMessage: 'draft text' }));
    renderWithProviders(<Chat />);

    expect(screen.getByPlaceholderText(/what's on your mind/i).value).toBe('draft text');
  });

  it('calls handleTextareaChange when textarea changes', () => {
    renderWithProviders(<Chat />);

    const textarea = screen.getByPlaceholderText(/what's on your mind/i);
    fireEvent.change(textarea, { target: { value: 'new message text' } });

    expect(mockHandleTextareaChange).toHaveBeenCalledTimes(1);
  });

  it('calls handleTextareaKeyDown on keydown in textarea', () => {
    renderWithProviders(<Chat />);

    const textarea = screen.getByPlaceholderText(/what's on your mind/i);
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false });

    expect(mockHandleTextareaKeyDown).toHaveBeenCalledTimes(1);
  });

  it('Post button is disabled when newMessage is empty', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ newMessage: '' }));
    renderWithProviders(<Chat />);

    expect(screen.getByRole('button', { name: /^post$/i })).toBeDisabled();
  });

  it('Post button is enabled when newMessage has content', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ newMessage: 'some text' }));
    renderWithProviders(<Chat />);

    expect(screen.getByRole('button', { name: /^post$/i })).not.toBeDisabled();
  });

  it('Post button is enabled when file is attached without message', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ file: new File([''], 'test.png', { type: 'image/png' }), newMessage: '' }));
    renderWithProviders(<Chat />);

    expect(screen.getByRole('button', { name: /^post$/i })).not.toBeDisabled();
  });

  it('shows file chip when file is attached', () => {
    const mockSetFile = vi.fn();
    useFeedLogic.mockReturnValue(buildFeedLogic({ 
      file: new File([''], 'test.png', { type: 'image/png' }),
      setFile: mockSetFile
    }));
    renderWithProviders(<Chat />);

    expect(screen.getByText('test.png')).toBeInTheDocument();
    
    const removeBtn = screen.getByText('test.png').nextSibling;
    fireEvent.click(removeBtn);
    expect(mockSetFile).toHaveBeenCalledWith(null);
  });

  it('hides targeting options and shows Admin Inbox text when file attached', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ 
      file: new File([''], 'test.png', { type: 'image/png' })
    }));
    renderWithProviders(<Chat />);

    expect(screen.getByText(/sending to admin inbox/i)).toBeInTheDocument();
    expect(screen.queryByText(/^for$/i)).not.toBeInTheDocument();
  });

  it('calls handleSendMessage on form submit', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ newMessage: 'hello' }));
    renderWithProviders(<Chat />);

    const postBtn = screen.getByRole('button', { name: /^post$/i });
    fireEvent.click(postBtn);

    expect(mockHandleSendMessage).toHaveBeenCalledTimes(1);
  });

  it('calls handleScroll when messages container is scrolled', () => {
    renderWithProviders(<Chat />);

    const messagesDiv = screen.getByTestId("feed-messages");
    if (messagesDiv) {
      fireEvent.scroll(messagesDiv);
      expect(mockHandleScroll).toHaveBeenCalledTimes(1);
    }
  });

  // ─── Emoji Picker ─────────────────────────────────────────────────────────

  it('does not show emoji picker by default', () => {
    renderWithProviders(<Chat />);

    expect(screen.queryByTestId('emoji-picker')).not.toBeInTheDocument();
  });

  it('toggles emoji picker when emoji button is clicked', () => {
    renderWithProviders(<Chat />);

    const emojiBtn = screen.getByTitle(/add emoji/i);
    fireEvent.click(emojiBtn);

    expect(mockSetShowEmojiPicker).toHaveBeenCalledWith(true);
  });

  it('renders emoji picker when showEmojiPicker is true', async () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ showEmojiPicker: true }));
    renderWithProviders(<Chat />);

    expect(await screen.findByTestId('emoji-picker')).toBeInTheDocument();
  });

  it('calls onEmojiClick when an emoji is picked', async () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ showEmojiPicker: true }));
    renderWithProviders(<Chat />);

    fireEvent.click(await screen.findByText('Pick emoji'));

    expect(mockOnEmojiClick).toHaveBeenCalledWith({ emoji: '😊' });
  });

  // ─── Admin-Only Features ──────────────────────────────────────────────────

  it('does not show Global checkbox for non-admin users', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ user: { id: 1, username: 'student', is_admin: false } }));
    renderWithProviders(<Chat />);

    expect(screen.queryByTitle(/send to everyone/i)).not.toBeInTheDocument();
  });

  it.skip('shows Global checkbox for admin users', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      user: { id: 1, username: 'admin', is_admin: true },
      users: [{ id: 2, username: 'student2' }],
    }));
    renderWithProviders(<Chat />);

    expect(screen.getByTitle(/send to everyone/i)).toBeInTheDocument();
  });

  it.skip('calls setIsGlobal when Global checkbox is toggled', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      user: { id: 1, username: 'admin', is_admin: true },
      users: [{ id: 2, username: 'student2' }],
    }));
    renderWithProviders(<Chat />);

    const globalCheckbox = screen.getByTitle(/send to everyone/i).querySelector('input[type="checkbox"]');
    fireEvent.click(globalCheckbox);

    expect(mockSetIsGlobal).toHaveBeenCalledWith(true);
  });

  it('calls setTargetLive when Live checkbox is toggled', () => {
    renderWithProviders(<Chat />);

    const liveLabel = screen.getByTitle(/send to online users/i);
    const liveCheckbox = liveLabel.querySelector('input[type="checkbox"]');
    fireEvent.click(liveCheckbox);

    expect(mockSetTargetLive).toHaveBeenCalledWith(true);
  });

  // ─── Classrooms Dropdown ──────────────────────────────────────────────────

  it('does not render Classes dropdown when classrooms list is empty', () => {
    renderWithProviders(<Chat />);

    expect(screen.queryByText(/classes/i)).not.toBeInTheDocument();
  });

  it('renders Classes dropdown when non-global classrooms exist', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      classrooms: [{ id: 1, name: 'Math 101' }],
    }));
    renderWithProviders(<Chat />);

    expect(screen.getByText(/classes/i)).toBeInTheDocument();
  });

  it('hides the Classes dropdown when the feed is locked to one class', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      classrooms: [{ id: 1, name: 'Math 101' }],
    }));
    renderWithProviders(<Chat filterClassroomId="1" />);

    expect(screen.queryByText(/classes/i)).not.toBeInTheDocument();
  });

  it('says the feed failed to load and retries, instead of showing the empty copy', async () => {
    const retryFeed = vi.fn();
    useFeedLogic.mockReturnValue(buildFeedLogic({ feedError: true, retryFeed }));
    renderWithProviders(<Chat />);

    expect(screen.queryByText(/no messages to display/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /retry/i }));

    expect(retryFeed).toHaveBeenCalledTimes(1);
  });

  it('does not render "global" classroom in the dropdown', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      classrooms: [
        { id: 'global', name: 'Global' },
        { id: 1, name: 'Math 101' },
      ],
    }));
    renderWithProviders(<Chat />);

    expect(screen.queryByText('Global')).not.toBeInTheDocument();
  });

  // ─── Placeholder personalization ──────────────────────────────────────────

  it('uses nickname in placeholder when user has one', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      user: { id: 1, username: 'testuser', nickname: 'Buddy', is_admin: false },
    }));
    renderWithProviders(<Chat />);

    expect(screen.getByPlaceholderText(/what's on your mind, buddy/i)).toBeInTheDocument();
  });

  it('falls back to username in placeholder when no nickname', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      user: { id: 1, username: 'jdoe', is_admin: false },
    }));
    renderWithProviders(<Chat />);

    expect(screen.getByPlaceholderText(/what's on your mind, jdoe/i)).toBeInTheDocument();
  });

  it('falls back to "Student" in placeholder when no user info', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ user: null }));
    renderWithProviders(<Chat />);

    expect(screen.getByPlaceholderText(/what's on your mind, student/i)).toBeInTheDocument();
  });

  // ─── Delete message ───────────────────────────────────────────────────────

  it.skip('renders delete button for admin on messages', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      user: { id: 1, username: 'admin', is_admin: true },
      messages: [
        {
          id: 10,
          content: 'Deletable message',
          user_name: 'someone',
          user_id: 2,
          created_at: new Date().toISOString(),
          is_global: false,
        },
      ],
    }));

    renderWithProviders(<Chat />);

    expect(screen.getByTitle(/delete post/i)).toBeInTheDocument();
  });

  it.skip('calls handleDeleteMessage when delete button is clicked', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      user: { id: 1, username: 'admin', is_admin: true },
      messages: [
        {
          id: 10,
          content: 'Deletable message',
          user_name: 'someone',
          user_id: 2,
          created_at: new Date().toISOString(),
          is_global: false,
        },
      ],
    }));

    renderWithProviders(<Chat />);

    fireEvent.click(screen.getByTitle(/delete post/i));

    expect(mockHandleDeleteMessage).toHaveBeenCalledWith(10);
  });

  // ─── Cooldown / Rate Limiting ─────────────────────────────────────────────

  it('keeps the textarea focusable but read-only and marks Post unavailable during cooldown', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ cooldown: 25, newMessage: 'Hello' }));
    renderWithProviders(<Chat />);

    const textarea = screen.getByPlaceholderText(/please wait 25s/i);
    expect(textarea).not.toBeDisabled();
    expect(textarea).toHaveAttribute('readonly');

    const postBtn = screen.getByRole('button', { name: /wait \(25s\)/i });
    expect(postBtn).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('Wait to post again');
  });

  // ─── Sandbox Mode Tests ───────────────────────────────────────────────────

  it('fetches sandbox status on load and displays sticky banner if sandbox_active is true', async () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      classrooms: [{ id: 'cls123', name: 'Python 1' }],
    }));

    client.get.mockImplementation(async (url) => {
      if (url.includes('/sandbox-status')) {
        return { data: { sandbox_active: true } };
      }
      return { data: {} };
    });

    renderWithProviders(<Chat filterClassroomId="cls123" />);

    await waitFor(() => {
      expect(screen.getByTestId('sandbox-chat-banner')).toBeInTheDocument();
      expect(screen.getByText(/All Tests Passed/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Enter Sandbox Arcade/i })).toBeInTheDocument();
    });
  });

  it('opens SandboxArcadeModal when Enter Sandbox Arcade is clicked', async () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      classrooms: [{ id: 'cls123', name: 'Python 1' }],
    }));

    client.get.mockImplementation((url) => {
      if (url.includes('/sandbox-status')) {
        return Promise.resolve({ data: { sandbox_active: true } });
      }
      if (url.includes('/sandbox-games')) {
        return Promise.resolve({ data: { sandbox_active: true, games: [] } });
      }
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(<Chat filterClassroomId="cls123" />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /enter sandbox arcade/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /enter sandbox arcade/i }));

    await waitFor(() => {
      expect(screen.getByText(/Sandbox Mode!/i)).toBeInTheDocument();
    });
  });

  it('updates isSandboxActive and shows celebratory toast when sandbox_status_changed event is received', async () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      classrooms: [{ id: 'cls123', name: 'Python 1' }],
    }));

    client.get.mockImplementation((url) => {
      if (url.includes('/sandbox-status')) {
        return Promise.resolve({ data: { sandbox_active: false } });
      }
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(<Chat filterClassroomId="cls123" />);

    await waitFor(() => {
      expect(client.get).toHaveBeenCalledWith('/api/classrooms/cls123/sandbox-status');
    });

    expect(screen.queryByText(/All Tests Passed! Sandbox Mode is Active!/i)).not.toBeInTheDocument();

    expect(socketListeners['sandbox_status_changed']).toBeDefined();
    act(() => {
      socketListeners['sandbox_status_changed']({
        classroom_id: 'cls123',
        sandbox_active: true,
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/All Tests Passed! Sandbox Mode is Active!/i)).toBeInTheDocument();
      expect(toast.success).toHaveBeenCalledWith(
        expect.stringContaining('Sandbox Mode is Active!'),
        expect.any(Object)
      );
    });
  });

  it('renders sandbox banner for multi-classroom student when a non-first classroom has sandbox active', async () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      classrooms: [
        { id: 'cls_alpha', name: 'Alpha Class', sandbox_active: false },
        { id: 'cls_beta', name: 'Beta Class', sandbox_active: true },
      ],
    }));

    client.get.mockImplementation((url) => {
      if (url.includes('/cls_alpha/sandbox-status')) {
        return Promise.resolve({ data: { sandbox_active: false } });
      }
      if (url.includes('/cls_beta/sandbox-status')) {
        return Promise.resolve({ data: { sandbox_active: true } });
      }
      if (url.includes('/sandbox-games')) {
        return Promise.resolve({ data: { sandbox_active: true, games: [] } });
      }
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(<Chat />);

    await waitFor(() => {
      expect(screen.getByTestId('sandbox-chat-banner')).toBeInTheDocument();
      expect(screen.getByText(/All Tests Passed! Sandbox Mode is Active!/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /enter sandbox arcade/i }));

    await waitFor(() => {
      expect(screen.getByText(/Sandbox Mode!/i)).toBeInTheDocument();
      expect(client.get).toHaveBeenCalledWith('/api/student/classrooms/cls_beta/sandbox-games');
    });
  });

  it('takes the sandbox status from the context instead of asking once per class', async () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      classrooms: [
        { id: 'cls_alpha', name: 'Alpha Class', sandbox_active: false },
        { id: 'cls_beta', name: 'Beta Class', sandbox_active: true },
      ],
    }));

    renderWithProviders(<Chat />);

    expect(await screen.findByTestId('sandbox-chat-banner')).toBeInTheDocument();
    expect(client.get).not.toHaveBeenCalled();
  });

  it('asks for no sandbox status while the context is still loading', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ contextLoading: true }));

    renderWithProviders(<Chat filterClassroomId="cls123" />);

    expect(client.get).not.toHaveBeenCalled();
  });

  it('updates banner live when socket event arrives for a non-first enrolled classroom', async () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({
      classrooms: [
        { id: 'cls_alpha', name: 'Alpha Class' },
        { id: 'cls_beta', name: 'Beta Class' },
      ],
    }));

    client.get.mockImplementation((url) => {
      if (url.includes('/sandbox-status')) {
        return Promise.resolve({ data: { sandbox_active: false } });
      }
      return Promise.resolve({ data: {} });
    });

    renderWithProviders(<Chat />);

    await waitFor(() => {
      expect(client.get).toHaveBeenCalledWith('/api/classrooms/cls_alpha/sandbox-status');
      expect(client.get).toHaveBeenCalledWith('/api/classrooms/cls_beta/sandbox-status');
    });

    expect(screen.queryByTestId('sandbox-chat-banner')).not.toBeInTheDocument();

    expect(socketListeners['sandbox_status_changed']).toBeDefined();
    act(() => {
      socketListeners['sandbox_status_changed']({
        classroom_id: 'cls_beta',
        sandbox_active: true,
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('sandbox-chat-banner')).toBeInTheDocument();
      expect(toast.success).toHaveBeenCalledWith(
        expect.stringContaining('Sandbox Mode is Active!'),
        expect.any(Object)
      );
    });

    act(() => {
      socketListeners['sandbox_status_changed']({
        classroom_id: 'cls_beta',
        sandbox_active: false,
      });
    });

    await waitFor(() => {
      expect(screen.queryByTestId('sandbox-chat-banner')).not.toBeInTheDocument();
    });
  });

  // ─── Accessibility ────────────────────────────────────────────────────────

  describe('accessible names and keyboard flow', () => {
    it('names the message box independently of its changing placeholder', () => {
      const { unmount } = renderWithProviders(<Chat />);
      expect(screen.getByRole('textbox', { name: 'Write a message' })).toBeInTheDocument();
      unmount();

      useFeedLogic.mockReturnValue(buildFeedLogic({ cooldown: 25 }));
      renderWithProviders(<Chat />);
      expect(screen.getByRole('textbox', { name: 'Write a message' })).toHaveAttribute('readonly');
    });

    it('names the composer toolbar buttons', () => {
      renderWithProviders(<Chat />);

      expect(screen.getByRole('button', { name: 'Attach file' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add emoji' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Post' })).toBeInTheDocument();
    });

    it('exposes the emoji picker state on its toggle', () => {
      const { unmount } = renderWithProviders(<Chat />);
      const closed = screen.getByRole('button', { name: 'Add emoji' });
      expect(closed).toHaveAttribute('aria-haspopup', 'dialog');
      expect(closed).toHaveAttribute('aria-expanded', 'false');
      unmount();

      useFeedLogic.mockReturnValue(buildFeedLogic({ showEmojiPicker: true }));
      renderWithProviders(<Chat />);
      expect(screen.getByRole('button', { name: 'Add emoji' })).toHaveAttribute('aria-expanded', 'true');
    });

    it('labels the emoji picker as a dialog once it is open', async () => {
      useFeedLogic.mockReturnValue(buildFeedLogic({ showEmojiPicker: true }));
      renderWithProviders(<Chat />);

      expect(await screen.findByRole('dialog', { name: 'Emoji picker' })).toBeInTheDocument();
    });

    it('moves focus into the emoji picker and closes it on Escape', async () => {
      const user = userEvent.setup();
      // The hook owns the open state; hold it here so closing is visible
      const emojiPickerRef = { current: null };
      const useOpenPicker = () => {
        const [open, setOpen] = React.useState(false);
        return buildFeedLogic({ showEmojiPicker: open, setShowEmojiPicker: setOpen, emojiPickerRef });
      };
      useFeedLogic.mockImplementation(useOpenPicker);
      renderWithProviders(<Chat />);
      const toggle = screen.getByRole('button', { name: 'Add emoji' });

      await user.click(toggle);
      expect(screen.getByRole('dialog', { name: 'Emoji picker' })).toHaveFocus();

      await user.keyboard('{Escape}');

      expect(screen.queryByRole('dialog', { name: 'Emoji picker' })).not.toBeInTheDocument();
      expect(toggle).toHaveFocus();
    });

    it('names the remove button of the attached file chip after the file', () => {
      const mockSetFile = vi.fn();
      useFeedLogic.mockReturnValue(buildFeedLogic({
        file: new File([''], 'homework.pdf', { type: 'application/pdf' }),
        setFile: mockSetFile,
      }));
      renderWithProviders(<Chat />);

      fireEvent.click(screen.getByRole('button', { name: 'Remove homework.pdf' }));
      expect(mockSetFile).toHaveBeenCalledWith(null);
    });

    it('reaches the composer controls with the Tab key in reading order', async () => {
      const user = userEvent.setup();
      renderWithProviders(<Chat />);

      await user.tab();
      expect(screen.getByRole('textbox', { name: 'Write a message' })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('checkbox', { name: /live/i })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('button', { name: 'Attach file' })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('button', { name: 'Add emoji' })).toHaveFocus();
    });
  });
});

describe('Chat for a student in no class', () => {
  const noClass = { user: { id: 1, username: 'testuser', role: 'student' }, newMessage: 'hi', hasNoClass: true };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('turns Post off and links to where a class is joined', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic(noClass));
    renderWithProviders(<Chat />);

    expect(screen.getByRole('button', { name: /^post$/i })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Join a class to post' })).toHaveAttribute('href', '/profile');
  });

  it('leaves a Live post, which has someone to reach, alone', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ ...noClass, targetLive: true }));
    renderWithProviders(<Chat />);

    expect(screen.getByRole('button', { name: /^post$/i })).toBeEnabled();
    expect(screen.queryByRole('link', { name: 'Join a class to post' })).not.toBeInTheDocument();
  });
});

describe('Chat reply bar', () => {
  const replyTo = { id: 3, user_name: 'Bob', content: 'the question', target_classroom_ids: ['a'] };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows what is being replied to in place of the targeting choices', () => {
    const cancelReply = vi.fn();
    useFeedLogic.mockReturnValue(buildFeedLogic({ replyTo, cancelReply }));
    renderWithProviders(<Chat />);

    expect(screen.getByText('Replying to Bob')).toBeInTheDocument();
    expect(screen.getByText('Same audience')).toBeInTheDocument();
    expect(screen.queryByTitle('Send to online users')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel reply' }));
    expect(cancelReply).toHaveBeenCalled();
  });

  it('announces who is being replied to and describes the message box with it', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ replyTo }));
    renderWithProviders(<Chat />);

    expect(screen.getByRole('status')).toHaveTextContent('Replying to Bob: the question');
    expect(screen.getByRole('textbox', { name: 'Write a message' }))
      .toHaveAccessibleDescription(/Replying to Bob/);
  });

  it('says a reply to a private message is private', () => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ replyTo: { ...replyTo, target_classroom_ids: [] } }));
    renderWithProviders(<Chat />);

    expect(screen.getByText('Private reply')).toBeInTheDocument();
  });
});

describe('Chat message limit', () => {
  const render500 = (length, overrides = {}) => {
    useFeedLogic.mockReturnValue(buildFeedLogic({ newMessage: 'a'.repeat(length), ...overrides }));
    renderWithProviders(<Chat />);
    return screen.getByRole('textbox', { name: 'Write a message' });
  };
  const paste = (field, text) => fireEvent.paste(field, { clipboardData: { getData: () => text } });

  beforeEach(() => vi.clearAllMocks());

  it('counts down as a student nears the limit', () => {
    expect(render500(480)).toHaveAccessibleDescription('20 left');
  });

  it('shows no count well below the limit', () => {
    render500(100);
    expect(screen.queryByText(/left$/)).not.toBeInTheDocument();
  });

  it('says when a paste is cut short', () => {
    paste(render500(0), 'b'.repeat(700));
    expect(toast.error).toHaveBeenCalledWith('Message shortened to 500 characters.');
  });

  it('stays quiet for a paste that fits', () => {
    paste(render500(0), 'b'.repeat(500));
    expect(toast.error).not.toHaveBeenCalled();
  });
});
