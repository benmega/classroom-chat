import { describe, it, expect, beforeEach, vi } from 'vitest';
import { screen, fireEvent, render, act } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import Profile from './index';
import { useProfile } from '../../hooks/useProfile';

vi.mock('../../hooks/useProfile', () => ({
  useProfile: vi.fn(),
}));

// Mock subcomponents to avoid rendering errors or needing heavy state setup
vi.mock('../../components/profile/ProfileHeader', () => ({
  default: ({ onJoinClassroomClick }) => (
    <div data-testid="profile-header">
      ProfileHeader
      <button type="button" onClick={onJoinClassroomClick}>Open join dialog</button>
    </div>
  )
}));
vi.mock('../General/JoinClassroom', () => ({
  default: ({ onJoined }) => <button type="button" onClick={() => onJoined({})}>Finish joining</button>
}));
vi.mock('../../components/profile/CourseProgress', () => ({
  default: () => <div data-testid="course-progress">CourseProgress</div>
}));
vi.mock('../../components/profile/CertificationsList', () => ({
  default: () => <div data-testid="certifications-list">CertificationsList</div>
}));
vi.mock('../../components/profile/AchievementsList', () => ({
  default: () => <div data-testid="achievements-list">AchievementsList</div>
}));
vi.mock('../../components/profile/TechnicalSkills', () => ({
  default: () => <div data-testid="technical-skills">TechnicalSkills</div>
}));
vi.mock('../../components/profile/ProjectPortfolio', () => ({
  default: () => <div data-testid="project-portfolio">ProjectPortfolio</div>
}));
vi.mock('../../components/profile/ContributionGraph', () => ({
  default: () => <div data-testid="contribution-graph">ContributionGraph</div>
}));
vi.mock('../../components/profile/DigitalNotebook', () => ({
  default: () => <div data-testid="digital-notebook">DigitalNotebook</div>
}));
vi.mock('../../components/profile/ProjectModal', () => ({
  default: () => <div data-testid="project-modal">ProjectModal</div>
}));
vi.mock('../../components/profile/NoteSlideshow', () => ({
  default: () => <div data-testid="note-slideshow">NoteSlideshow</div>
}));
vi.mock('../../components/profile/PfpCropModal', () => ({
  default: () => <div data-testid="pfp-crop-modal">PfpCropModal</div>
}));

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

describe('Profile Page Component', () => {
  const defaultProfileData = {
    target: {
      bio: 'Hello, I am a test student!',
      certificates: [],
      achievements: [],
      skills: [],
      projects: [],
      contribution_data: {
        rows: [
          [{ level: 1, count: 1, date: '2026-07-09' }]
        ]
      },
      notes: [],
    }
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders loading state', () => {
    useProfile.mockReturnValue({
      isLoading: true,
      profileData: null,
    });

    render(
      <BrowserRouter>
        <Profile />
      </BrowserRouter>
    );

    expect(screen.getByText('Loading Profile...')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading Profile...');
    expect(screen.getByTestId('profile-skeleton')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(document.querySelectorAll('.skeleton-loader').length).toBeGreaterThan(0);
  });

  it('renders error state when profile data is not found', () => {
    useProfile.mockReturnValue({
      isLoading: false,
      profileData: null,
    });

    render(
      <BrowserRouter>
        <Profile />
      </BrowserRouter>
    );

    expect(screen.getByText('Profile not found.')).toBeInTheDocument();
  });

  it('offers a retry instead of "not found" when the profile failed to load', () => {
    const retryProfile = vi.fn();
    useProfile.mockReturnValue({
      isLoading: false,
      profileData: null,
      loadError: true,
      retryProfile,
    });

    render(
      <BrowserRouter>
        <Profile />
      </BrowserRouter>
    );

    expect(screen.queryByText('Profile not found.')).not.toBeInTheDocument();
    expect(screen.getByText("We couldn't load this profile.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retryProfile).toHaveBeenCalledTimes(1);
  });

  it('renders about me section with bio', () => {
    useProfile.mockReturnValue({
      isLoading: false,
      profileData: defaultProfileData,
      isOwner: false,
    });

    render(
      <BrowserRouter>
        <Profile />
      </BrowserRouter>
    );

    expect(screen.getByText('About Me')).toBeInTheDocument();
    expect(screen.getByText('Hello, I am a test student!')).toBeInTheDocument();
  });

  it('renders edit button when user is owner', () => {
    useProfile.mockReturnValue({
      isLoading: false,
      profileData: defaultProfileData,
      isOwner: true,
    });

    render(
      <BrowserRouter>
        <Profile />
      </BrowserRouter>
    );

    const editBtn = screen.getByTitle('Edit Profile');
    expect(editBtn).toBeInTheDocument();

    fireEvent.click(editBtn);
    expect(mockNavigate).toHaveBeenCalledWith('/settings');
  });

  it('renders sub-components correctly', () => {
    useProfile.mockReturnValue({
      isLoading: false,
      profileData: defaultProfileData,
      isOwner: false,
    });

    render(
      <BrowserRouter>
        <Profile />
      </BrowserRouter>
    );

    expect(screen.getByTestId('profile-header')).toBeInTheDocument();
    expect(screen.getByTestId('course-progress')).toBeInTheDocument();
    expect(screen.getByTestId('certifications-list')).toBeInTheDocument();
    expect(screen.getByTestId('achievements-list')).toBeInTheDocument();
    expect(screen.getByTestId('technical-skills')).toBeInTheDocument();
    expect(screen.getByTestId('project-portfolio')).toBeInTheDocument();
    expect(screen.getByTestId('contribution-graph')).toBeInTheDocument();
    expect(screen.getByTestId('digital-notebook')).toBeInTheDocument();
    expect(screen.getByTestId('project-modal')).toBeInTheDocument();
    expect(screen.getByTestId('note-slideshow')).toBeInTheDocument();
    expect(screen.getByTestId('pfp-crop-modal')).toBeInTheDocument();
  });

  it('refreshes in place after joining a classroom, and leaves no timer behind', () => {
    vi.useFakeTimers();
    const refreshProfile = vi.fn();
    useProfile.mockReturnValue({ isLoading: false, profileData: defaultProfileData, isOwner: false, refreshProfile });
    const view = render(
      <BrowserRouter>
        <Profile />
      </BrowserRouter>
    );
    const dialog = () => screen.queryByRole('dialog', { name: 'Join a classroom' });

    fireEvent.click(screen.getByRole('button', { name: 'Open join dialog' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finish joining' }));
    expect(refreshProfile).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1500));
    expect(dialog()).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open join dialog' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finish joining' }));
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});
