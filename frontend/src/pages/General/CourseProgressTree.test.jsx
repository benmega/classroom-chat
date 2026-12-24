import { useState } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { screen, waitFor, within, fireEvent } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { renderWithProviders } from '../../test/test-utils';
import { server } from '../../test/mocks/server';
import CourseProgressTree from './CourseProgressTree';
import useAuthStore from '../../store/useAuthStore';

const mockLocation = {
  pathname: '/',
  state: null
};
const mockNavigate = vi.fn();
const mockParams = {};
const badgeRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock('./CertificateBadge', async () => {
  const actual = await vi.importActual('./CertificateBadge');
  const Actual = actual.default;
  return { default: (props) => { badgeRenders.count += 1; return <Actual {...props} />; } };
});

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useLocation: () => mockLocation,
    useNavigate: () => mockNavigate,
    useParams: () => mockParams,
  };
});

// The tree always loads project templates; default to "none" so unrelated tests stay quiet.
beforeEach(() => {
  server.use(http.get('*/api/project-templates', () => HttpResponse.json({ data: { templates: {} } })));
});

const titleOf = (cell) => cell.querySelector('h3')?.textContent;
const recommendedTitles = () =>
  screen.getAllByTestId('skill-node-cell').filter(c => c.classList.contains('recommended')).map(titleOf).sort();

describe('CourseProgressTree - Chapter Recommendation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLocation.pathname = '/';
    mockLocation.state = null;
    useAuthStore.setState({ user: null, isAuthenticated: false });
  });

  it('highlights the first chapter of every track when no progress is made', async () => {
    mockLocation.state = {
      course_progress: {
        codecombat: { breakdown: [] },
        ozaria: { breakdown: [] }
      }
    };

    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      expect(recommendedTitles()).toEqual([
        'Code Combat Junior',
        'Game Development 1',
        'Sky Mountain',
        'TinkerCAD 1',
        'Web Development 1',
      ]);
    });
  });

  it('highlights the first incomplete chapter in each track independently', async () => {
    mockLocation.state = {
      course_progress: {
        codecombat: {
          breakdown: [
            { course_name: 'Code Combat Junior', levels_completed: 5, levels_total: 5 },
            { course_name: 'Introduction to Computer Science', levels_completed: 5, levels_total: 5 },
            { course_name: 'Computer Science 2', levels_completed: 5, levels_total: 5 },
            { course_name: 'Computer Science 3', levels_completed: 5, levels_total: 5 },
            { course_name: 'Computer Science 4', levels_completed: 10, levels_total: 10 },
            { course_name: 'Web Development 1', levels_completed: 8, levels_total: 8 },
          ]
        },
        ozaria: {
          breakdown: [
            { course_name: 'Sky Mountain', levels_completed: 5, levels_total: 5 },
            { course_name: 'Ozaria Chapter 2', levels_completed: 2, levels_total: 5 },
          ]
        }
      }
    };

    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      expect(recommendedTitles()).toEqual([
        'Computer Science 5',   // cs track
        'Game Development 1',   // gd track: nothing done yet
        'Ozaria Chapter 2',     // ozaria track: partially done counts as incomplete
        'TinkerCAD 1',          // 3d track
        'Web Development 2',    // wd track: WD1 finished
      ]);
    });
  });

  it('does not highlight anything in a track that is fully completed', async () => {
    mockLocation.state = {
      course_progress: {
        codecombat: { breakdown: [] },
        ozaria: {
          breakdown: [
            { course_name: 'Sky Mountain', levels_completed: 5, levels_total: 5 },
            { course_name: 'Ozaria Chapter 2', levels_completed: 5, levels_total: 5 },
            { course_name: 'Ozaria Chapter 3', levels_completed: 5, levels_total: 5 },
            { course_name: 'Ozaria 4', levels_completed: 5, levels_total: 5 },
          ]
        }
      }
    };

    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      const titles = recommendedTitles();
      expect(titles).toContain('Code Combat Junior');
      expect(titles).not.toContain('Sky Mountain');
      expect(titles).not.toContain('Ozaria 4');
    });
  });

  it('keeps every track fully lit (no de-emphasized tracks)', async () => {
    mockLocation.state = {
      course_progress: { codecombat: { breakdown: [] }, ozaria: { breakdown: [] } },
      target: { id: 10, active_track: 'cs' },
    };

    const { container } = renderWithProviders(<CourseProgressTree />);

    await waitFor(() => expect(screen.getAllByTestId('skill-node-cell').length).toBeGreaterThan(0));
    expect(container.querySelector('[class*="de-emphasized"]')).toBeNull();
    expect(container.querySelector('.has-active-track')).toBeNull();
  });
});

describe('CourseProgressTree - Initial camera position', () => {
  let scrolled;

  beforeEach(() => {
    vi.clearAllMocks();
    scrolled = [];
    Element.prototype.scrollIntoView = function scrollIntoView() {
      scrolled.push(titleOf(this));
    };
    mockLocation.pathname = '/';
    useAuthStore.setState({ user: null, isAuthenticated: false });
  });

  it('starts at the course with the most recent completion, whatever the active track', async () => {
    mockLocation.state = {
      course_progress: {
        codecombat: {
          breakdown: [
            { course_name: 'Computer Science 2', levels_completed: 3, levels_total: 5, last_completed_at: '2026-01-01T10:00:00' },
            { course_name: 'Web Development 1', levels_completed: 1, levels_total: 8, last_completed_at: '2026-03-01T10:00:00' },
          ]
        },
        ozaria: {
          breakdown: [
            { course_name: 'Sky Mountain', levels_completed: 1, levels_total: 5, last_completed_at: '2026-02-01T10:00:00' },
          ]
        }
      },
      target: { id: 10, active_track: 'ozaria' },
    };

    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => expect(scrolled).toEqual(['Web Development 1']), { timeout: 2000 });
  });

  it('falls back to the first node of the active track without completion history', async () => {
    mockLocation.state = {
      course_progress: { codecombat: { breakdown: [] }, ozaria: { breakdown: [] } },
      target: { id: 10, active_track: 'wd' },
    };

    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => expect(scrolled).toEqual(['Web Development 1']), { timeout: 2000 });
  });
});

describe('CourseProgressTree - Claim Ducks and History FABs Visibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLocation.pathname = '/';
    mockLocation.state = {
      course_progress: {
        codecombat: { breakdown: [] },
        ozaria: { breakdown: [] }
      }
    };
    useAuthStore.setState({ user: null, isAuthenticated: false });
  });

  it('renders Claim Ducks button and History FAB when viewed by a student on /course-progress/:slug', async () => {
    mockLocation.pathname = '/course-progress/student-1';
    useAuthStore.setState({ user: { id: 10, role: 'student', username: 'student1' }, isAuthenticated: true });

    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /claim ducks/i })).toBeInTheDocument();
      expect(screen.getByTitle('View History')).toBeInTheDocument();
    });
  });

  it('does NOT render Claim Ducks button and History FAB when on a parent route such as /parent/course-progress/9', async () => {
    mockLocation.pathname = '/parent/course-progress/9';

    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /claim ducks/i })).not.toBeInTheDocument();
      expect(screen.queryByTitle('View History')).not.toBeInTheDocument();
    });
  });

  it('does NOT render Claim Ducks button and History FAB when logged in as parent', async () => {
    mockLocation.pathname = '/course-progress/student-1';
    useAuthStore.setState({ user: { id: 20, role: 'parent', username: 'parent1' }, isAuthenticated: true });

    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /claim ducks/i })).not.toBeInTheDocument();
      expect(screen.queryByTitle('View History')).not.toBeInTheDocument();
    });
  });
});

const makeNodeFinder = () => (title) =>
  screen.getAllByTestId('skill-node-cell').find(cell => cell.querySelector('h3')?.textContent === title);

const threeDProgress = {
  codecombat: { breakdown: [] },
  ozaria: { breakdown: [] },
  '3d-modeling': {
    levels_completed: 1,
    percent: 20,
    breakdown: [
      {
        course_id: 'tc1',
        course_name: 'TinkerCAD 1',
        levels_completed: 1,
        levels_total: 3,
        levels: [
          { name: 'Name Plate', slug: 'name-plate', sequence: 1, is_completed: true },
          { name: 'Robot Buddy', slug: 'robot-buddy', sequence: 2, is_completed: false },
          { name: 'Castle', slug: 'castle', sequence: 3, is_completed: false },
        ],
      },
    ],
  },
};

describe('CourseProgressTree - 3D Modeling track', () => {
  const findNode = makeNodeFinder();

  beforeEach(() => {
    vi.clearAllMocks();
    mockLocation.pathname = '/course-progress/student-1';
    mockLocation.state = {
      course_progress: threeDProgress,
      target: { id: 10, active_track: '3d', course_progress: threeDProgress },
    };
    useAuthStore.setState({ user: { id: 10, role: 'student', username: 'student1' }, isAuthenticated: true });
    server.use(http.get('*/api/project-templates', () => HttpResponse.json({ data: { templates: {} } })));
  });

  it('renders the active TinkerCAD node with its level count and 3D styling class', async () => {
    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      const cell = findNode('TinkerCAD 1');
      expect(cell).toBeDefined();
      expect(cell).toHaveClass('active');
      expect(cell).not.toHaveClass('locked');
      expect(within(cell).getByText('1/3 levels')).toBeInTheDocument();
      const card = cell.querySelector('.skill-card');
      expect(card).toHaveClass('modeling3d');
      expect(card.className).not.toMatch(/3d-modeling/);
      expect(cell.querySelector('.skill-card-bg-fill')).toHaveClass('modeling3d');
    });
  });

  it('renders decorative node logos with empty alt text and no inline size override', async () => {
    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      const logo = findNode('TinkerCAD 1').querySelector('img.domain-logo');
      expect(logo).toHaveAttribute('alt', '');
      expect(logo.getAttribute('src')).toMatch(/tinkercad/i);
      expect(logo).not.toHaveAttribute('style');
      expect(findNode('Blender 1').querySelector('img.domain-logo').getAttribute('src')).toMatch(/blender/i);
    });
  });

  it('shows the 3D header with one clearly named external link per tool', async () => {
    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /3D Modeling/ })).toBeInTheDocument();
    });
    const tinker = screen.getByRole('link', { name: 'Open Tinkercad (opens in new tab)' });
    const blender = screen.getByRole('link', { name: 'Open Blender (opens in new tab)' });
    expect(tinker).toHaveAttribute('href', 'https://www.tinkercad.com');
    expect(tinker).toHaveAttribute('target', '_blank');
    expect(tinker).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(blender).toHaveAttribute('href', 'https://www.blender.org');
    // The 3D header itself must not be a link (no nested anchors)
    expect(screen.getByRole('heading', { name: /3D Modeling/ }).closest('a')).toBeNull();
  });

  it('marks the other external track headers as opening in a new tab and fixes the Ozaria url', async () => {
    renderWithProviders(<CourseProgressTree />);

    const ozaria = await screen.findByRole('link', { name: /Ozaria.*opens in new tab/ });
    expect(ozaria).toHaveAttribute('href', 'https://www.ozaria.com');
    const cc = screen.getAllByRole('link', { name: /Computer Science.*opens in new tab/ })[0];
    expect(cc).toHaveAttribute('href', 'https://codecombat.com');
  });

  it('adds a track label to each node card for the mobile layout', async () => {
    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      expect(within(findNode('TinkerCAD 1')).getByText('3D Modeling')).toHaveClass('node-track-label');
      expect(within(findNode('Blender 1')).getByText('3D Modeling')).toHaveClass('node-track-label');
      expect(within(findNode('Computer Science 2')).getByText('Computer Science')).toBeInTheDocument();
    });
  });

  it('shows "Projects coming soon" only on the 3D node without any levels', async () => {
    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      expect(within(findNode('Blender 1')).getByText('Projects coming soon')).toBeInTheDocument();
      expect(within(findNode('TinkerCAD 1')).queryByText('Projects coming soon')).not.toBeInTheDocument();
      expect(within(findNode('Computer Science 2')).queryByText('Projects coming soon')).not.toBeInTheDocument();
    });
  });

  it('shows Claim Ducks (along with History) for a student whose active track is 3d', async () => {
    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      expect(screen.getByTitle('View History')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /claim ducks/i })).toBeInTheDocument();
  });

  it('renders Box project buttons labelled by project name, with a completed state', async () => {
    server.use(http.get('*/api/project-templates', () => HttpResponse.json({
      data: {
        templates: {
          a: { id: 1, name: 'Name Plate', chapter: 'TinkerCAD 1' },
          b: { id: 2, name: 'Robot Buddy', chapter: 'TinkerCAD 1' },
          c: { id: 3, name: 'Some CodeCombat Project', chapter: 'Computer Science 2' },
        },
      },
    })));
    renderWithProviders(<CourseProgressTree />);

    const done = await screen.findByRole('button', { name: 'Name Plate (completed)' });
    expect(done).toHaveClass('completed');
    const pending = screen.getByRole('button', { name: 'Robot Buddy' });
    expect(pending).not.toHaveClass('completed');
    expect(pending.querySelector('svg.lucide-box')).not.toBeNull();
    // Non-3D chapters keep the code icon
    const codeProject = screen.getByRole('button', { name: 'Some CodeCombat Project' });
    expect(codeProject.querySelector('svg.lucide-code')).not.toBeNull();
    // 3D nodes with projects no longer show the coming-soon hint
    expect(within(findNode('TinkerCAD 1')).queryByText('Projects coming soon')).not.toBeInTheDocument();

    fireEvent.click(pending);
    expect(mockNavigate).toHaveBeenCalledWith('/project-info/2', {
      state: { project: expect.objectContaining({ id: 2, name: 'Robot Buddy' }) },
    });
  });

  it('lists 3D project buttons in course level order, not API order', async () => {
    server.use(http.get('*/api/project-templates', () => HttpResponse.json({
      data: {
        templates: {
          a: { id: 3, name: 'Castle', chapter: 'TinkerCAD 1' },
          b: { id: 2, name: 'Robot Buddy', chapter: 'TinkerCAD 1' },
          c: { id: 1, name: 'Name Plate', chapter: 'TinkerCAD 1' },
        },
      },
    })));
    renderWithProviders(<CourseProgressTree />);

    await screen.findByRole('button', { name: 'Castle' });
    const labels = [...findNode('TinkerCAD 1').querySelectorAll('.project-node-btn')]
      .map(btn => btn.getAttribute('aria-label'));
    expect(labels).toEqual(['Name Plate (completed)', 'Robot Buddy', 'Castle']);
  });

  it('says the projects could not be loaded, not "coming soon", when the template request fails', async () => {
    server.use(http.get('*/api/project-templates', () => HttpResponse.json({ error: 'down' }, { status: 500 })));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      expect(within(findNode('Blender 1')).getByText('Could not load projects')).toBeInTheDocument();
    });
    expect(screen.queryByText('Projects coming soon')).not.toBeInTheDocument();
  });

  it('links a locked chapter to its prerequisite text for assistive tech', async () => {
    mockLocation.state = {
      course_progress: { codecombat: { breakdown: [] }, ozaria: { breakdown: [] } },
    };
    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      const cell = findNode('Blender 1');
      const described = document.getElementById(cell.getAttribute('aria-describedby'));
      expect(described).toHaveTextContent('Required: TinkerCAD 1');
    });
  });

  it('does not crash without any 3d-modeling progress data and shows the locked prerequisite', async () => {
    mockLocation.state = {
      course_progress: { codecombat: { breakdown: [] }, ozaria: { breakdown: [] } },
    };
    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => {
      const tinker = findNode('TinkerCAD 1');
      expect(tinker).toHaveClass('locked');
      expect(within(tinker).getByText('Required: Computer Science 2')).toBeInTheDocument();
      expect(findNode('Blender 1')).toHaveClass('locked');
      expect(within(findNode('Blender 1')).getByText('Required: TinkerCAD 1')).toBeInTheDocument();
    });
    expect(screen.getByRole('heading', { name: /3D Modeling/ })).toBeInTheDocument();
  });

  it('opens the breakdown with the 3D node (including its tool logo) when clicked', async () => {
    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => expect(findNode('TinkerCAD 1')).toBeDefined());
    fireEvent.click(findNode('TinkerCAD 1'));

    expect(mockNavigate).toHaveBeenCalledWith(
      '/course-progress/student-1/breakdown',
      { state: expect.objectContaining({ selectedNode: expect.objectContaining({ id: '3d-1', domain: '3d-modeling', toolName: 'Tinkercad' }) }) }
    );
  });
  it('opens the breakdown on Enter or Space on the cell, but not on a nested project button', async () => {
    server.use(http.get('*/api/project-templates', () => HttpResponse.json({
      data: { templates: { b: { id: 2, name: 'Robot Buddy', chapter: 'TinkerCAD 1' } } },
    })));
    renderWithProviders(<CourseProgressTree />);

    const project = await screen.findByRole('button', { name: 'Robot Buddy' });
    fireEvent.keyDown(project, { key: 'Enter' });
    fireEvent.keyDown(project, { key: ' ' });
    expect(mockNavigate).not.toHaveBeenCalled();

    fireEvent.keyDown(findNode('TinkerCAD 1'), { key: 'Enter' });
    expect(mockNavigate).toHaveBeenCalledWith(
      '/course-progress/student-1/breakdown',
      { state: expect.objectContaining({ selectedNode: expect.objectContaining({ id: '3d-1' }) }) }
    );
  });

  it('renders custom icon, falls back to thumbnail, or falls back to generic symbol', async () => {
    server.use(http.get('*/api/project-templates', () => HttpResponse.json({
      data: {
        templates: {
          withIcon: { id: 10, name: 'Project Custom Icon', chapter: 'Computer Science 1', icon_url: '/icons/proj1.svg' },
          withThumb: { id: 11, name: 'Project Thumbnail Fallback', chapter: 'Computer Science 1', image_url: '/images/thumb2.jpg' },
          generic: { id: 12, name: 'Project Generic', chapter: 'Computer Science 1' },
        },
      },
    })));
    renderWithProviders(<CourseProgressTree />);

    const btnWithIcon = await screen.findByRole('button', { name: 'Project Custom Icon' });
    const imgIcon = btnWithIcon.querySelector('img.project-icon-img');
    expect(imgIcon).toBeInTheDocument();
    expect(imgIcon.getAttribute('src')).toContain('/icons/proj1.svg');

    const btnWithThumb = screen.getByRole('button', { name: 'Project Thumbnail Fallback' });
    const imgThumb = btnWithThumb.querySelector('img.project-icon-img');
    expect(imgThumb).toBeInTheDocument();
    expect(imgThumb.getAttribute('src')).toContain('/images/thumb2.jpg');

    const btnGeneric = screen.getByRole('button', { name: 'Project Generic' });
    expect(btnGeneric.querySelector('img.project-icon-img')).not.toBeInTheDocument();
    expect(btnGeneric.querySelector('.project-icon')).toBeInTheDocument();

    fireEvent.error(imgThumb);
    expect(btnWithThumb.querySelector('img.project-icon-img')).not.toBeInTheDocument();
    expect(btnWithThumb.querySelector('.project-icon')).toBeInTheDocument();
  });
});

describe('CourseProgressTree - chapter certificates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLocation.pathname = '/course-progress/student-1';
    useAuthStore.setState({ user: null, isAuthenticated: false });
  });

  const cellFor = (title) => screen.getAllByTestId('skill-node-cell').find(c => titleOf(c) === title);

  it('shows each chapter certificate by state, and none on 3D chapters', async () => {
    mockLocation.state = {
      course_progress: { codecombat: { breakdown: [] }, ozaria: { breakdown: [] } },
      target: {
        id: 10,
        certificates: [
          { id: 1, status: 'pending', achievement: { slug: '5632661322961295f9428638' } },
          { id: 2, status: 'rejected', achievement: { slug: '5d41d731a8d1836b5aa3cba1' } },
        ],
        achievements: [{ achievement: { slug: '560f1a9f22961295f9427742' } }],
      },
    };
    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => expect(cellFor('Introduction to Computer Science')).toBeTruthy());
    const stateOf = (title) => within(cellFor(title)).queryByTestId('cert-medallion')?.dataset.state;
    expect(stateOf('Introduction to Computer Science')).toBe('approved');
    expect(stateOf('Computer Science 2')).toBe('pending');
    expect(stateOf('Sky Mountain')).toBe('rejected');
    expect(stateOf('Computer Science 6')).toBe('none');
    expect(stateOf('TinkerCAD 1')).toBeUndefined();
    expect(within(cellFor('Introduction to Computer Science')).getByText('Certificate: Earned')).toBeInTheDocument();
  });

  it('shows no medallions when the target carries no certificates (report card)', async () => {
    mockLocation.state = {
      course_progress: { codecombat: { breakdown: [] }, ozaria: { breakdown: [] } },
      target: { id: 10, unlocked_achievements: [] },
    };
    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => expect(cellFor('Introduction to Computer Science')).toBeTruthy());
    expect(screen.queryAllByTestId('cert-medallion')).toHaveLength(0);
  });

  it('fills in certificates from the profile when the target is a report card', async () => {
    mockParams.slug = 'student-1';
    server.use(http.get('*/user/profile/student-1/course-progress', () => HttpResponse.json({
      data: {
        target: {
          id: 10,
          certificates: [],
          achievements: [{ achievement: { slug: '560f1a9f22961295f9427742' } }],
        },
      },
    })));
    mockLocation.state = {
      course_progress: { codecombat: { breakdown: [] }, ozaria: { breakdown: [] } },
      target: { id: 10, unlocked_achievements: [] },
    };
    renderWithProviders(<CourseProgressTree />);

    await waitFor(() => expect(cellFor('Introduction to Computer Science')).toBeTruthy());
    await waitFor(() => {
      expect(within(cellFor('Introduction to Computer Science')).queryByTestId('cert-medallion')?.dataset.state).toBe('approved');
    });
    delete mockParams.slug;
  });

  it('settles after the first layout instead of re-rendering on a timer', async () => {
    mockLocation.state = {
      course_progress: { codecombat: { breakdown: [] }, ozaria: { breakdown: [] } },
      target: { id: 10, certificates: [], achievements: [] },
    };
    renderWithProviders(<CourseProgressTree />);
    await waitFor(() => expect(cellFor('Introduction to Computer Science')).toBeTruthy());

    await new Promise(r => setTimeout(r, 200));
    const settled = badgeRenders.count;
    await new Promise(r => setTimeout(r, 300));
    expect(badgeRenders.count).toBe(settled);
  });

  it('opens the claim popover when the chapter page sent the student here to submit', async () => {
    useAuthStore.setState({ user: { id: 10, role: 'student', username: 'student1' }, isAuthenticated: true });
    mockLocation.state = {
      openSubmit: true,
      course_progress: { codecombat: { breakdown: [] }, ozaria: { breakdown: [] } },
      target: { id: 10, certificates: [], achievements: [] },
    };
    const { container } = renderWithProviders(<CourseProgressTree />);
    await waitFor(() => expect(container.querySelector('.submit-challenge-popover')).not.toBeNull());
    expect(mockNavigate).toHaveBeenCalledWith('/course-progress/student-1', {
      replace: true,
      state: expect.not.objectContaining({ openSubmit: true }),
    });
  });

  it('opens the claim popover when "Submit Work" is followed from the tree itself', async () => {
    useAuthStore.setState({ user: { id: 10, role: 'student', username: 'student1' }, isAuthenticated: true });
    const seen = {
      course_progress: { codecombat: { breakdown: [] }, ozaria: { breakdown: [] } },
      target: { id: 10, certificates: [], achievements: [] },
    };
    mockLocation.state = seen;
    // A new location re-renders the mounted page; it does not remount it.
    const Harness = () => {
      const [, setCount] = useState(0);
      return (
        <>
          <button type="button" onClick={() => { mockLocation.state = { ...seen, openSubmit: true }; setCount(c => c + 1); }}>navigate</button>
          <CourseProgressTree />
        </>
      );
    };
    const { container } = renderWithProviders(<Harness />);
    await screen.findByRole('button', { name: /claim ducks/i });
    expect(container.querySelector('.submit-challenge-popover')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'navigate' }));

    await waitFor(() => expect(container.querySelector('.submit-challenge-popover')).not.toBeNull());
  });
});

describe('CourseProgressTree - opened directly', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLocation.pathname = '/course-progress/student-1';
    mockLocation.state = null;
    mockParams.slug = 'student-1';
    useAuthStore.setState({ user: { id: 10, role: 'student', username: 'student1' }, isAuthenticated: true });
  });

  afterEach(() => { delete mockParams.slug; });

  it('shows a loading state, not the error panel or a locked tree, while the profile loads', async () => {
    let release;
    server.use(http.get('*/user/profile/student-1/course-progress', async () => {
      await new Promise(r => { release = r; });
      return HttpResponse.json({ data: { target: { id: 10, certificates: [], course_progress: { codecombat: { breakdown: [] }, ozaria: { breakdown: [] } } } } });
    }));
    renderWithProviders(<CourseProgressTree />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading progress');
    expect(screen.queryByText('No Progress Data')).not.toBeInTheDocument();
    expect(screen.queryAllByTestId('skill-node-cell')).toHaveLength(0);

    await waitFor(() => expect(release).toBeTypeOf('function'));
    release();
    await waitFor(() => expect(screen.getAllByTestId('skill-node-cell').length).toBeGreaterThan(0));
  });

  it('shows the error panel when the profile cannot be loaded', async () => {
    server.use(http.get('*/user/profile/student-1/course-progress', () => HttpResponse.json({ error: 'down' }, { status: 500 })));
    renderWithProviders(<CourseProgressTree />);

    expect(await screen.findByText('No Progress Data')).toBeInTheDocument();
  });
});

describe('CourseProgressTree - map buttons at their limits', () => {
  beforeEach(() => {
    mockLocation.pathname = '/';
    mockLocation.state = { course_progress: { codecombat: { breakdown: [] }, ozaria: { breakdown: [] } } };
    useAuthStore.setState({ user: null, isAuthenticated: false });
  });

  it('stay focusable instead of dropping the keyboard', () => {
    const { container } = renderWithProviders(<CourseProgressTree />);
    const map = () => container.querySelector('.zoomable-map-wrapper').style.transform;

    for (const name of ['Zoom In', 'Zoom Out']) {
      const button = screen.getByTitle(name);
      button.focus();
      for (let i = 0; i < 20; i++) fireEvent.click(button);
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).not.toBeDisabled();
      expect(button).toHaveFocus();
    }
    expect(map()).toContain('scale(0.35)');

    const reset = screen.getByTitle('Reset View');
    reset.focus();
    fireEvent.click(reset);
    expect(reset).toHaveAttribute('aria-disabled', 'true');
    expect(reset).toHaveFocus();
  });
});
