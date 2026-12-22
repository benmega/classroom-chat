import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import AdminLibrary from './AdminLibrary';

vi.mock('./AdminStandardProjects', () => ({ default: () => <div data-testid="AdminStandardProjects">Projects</div> }));
vi.mock('./AdminAchievements', () => ({ default: () => <div data-testid="AdminAchievements">Achievements</div> }));
vi.mock('./AdminChallenges', () => ({ default: () => <div data-testid="AdminChallenges">Challenges</div> }));
vi.mock('./AdminGameCatalog', () => ({ default: () => <div data-testid="AdminGameCatalog">Game Catalog</div> }));
vi.mock('../../components/admin/AdminPageHeader', () => ({ default: () => <div data-testid="AdminPageHeader">Header</div> }));

describe('AdminLibrary Component', () => {
  it('renders correctly with default tab', () => {
    render(<AdminLibrary />);
    expect(screen.getByTestId('AdminPageHeader')).toBeInTheDocument();
    expect(screen.getByTestId('AdminStandardProjects')).toBeInTheDocument();
  });

  it('switches tabs correctly', () => {
    render(<AdminLibrary />);
    
    fireEvent.click(screen.getByText('Achievements'));
    expect(screen.getByTestId('AdminAchievements')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Courses'));
    expect(screen.getByTestId('AdminChallenges')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Game Catalog'));
    expect(screen.getByTestId('AdminGameCatalog')).toBeInTheDocument();
  });

  it('marks the open tab as selected and titles every tab', () => {
    render(<AdminLibrary />);

    expect(screen.getByRole('tab', { name: 'Standard Projects' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Game Catalog' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tab', { name: 'Game Catalog' })).toHaveAttribute('title', 'Game Catalog');

    fireEvent.click(screen.getByRole('tab', { name: 'Game Catalog' }));

    expect(screen.getByRole('tab', { name: 'Game Catalog' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'library-tab-games');
  });
});
