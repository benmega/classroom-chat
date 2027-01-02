import { describe, it, expect } from 'vitest';
import { pageTitleFor } from './pageTitle';

describe('pageTitleFor', () => {
    it.each([
        ['/chat', 'Chat'],
        ['/profile/alex', 'Profile'],
        ['/course-progress/alex/breakdown', 'Learning Path'],
        ['/parent/course-progress/alex', 'Learning Path'],
        ['/tests/results/1', 'Tests'],
        ['/parent/tests/results/1', 'Tests'],
        ['/shop', 'Reward Shop'],
        ['/parent/dashboard', 'Dashboard'],
        ['/parent/report/2', 'Progress Report'],
        ['/project/edit/1', 'Project'],
        ['/project-info/33', 'Project'],
    ])('names %s "%s"', (path, title) => {
        expect(pageTitleFor(path)).toBe(title);
    });

    it('returns null for a route without a name, which keeps the logo', () => {
        expect(pageTitleFor('/parent/connect')).toBeNull();
        expect(pageTitleFor('/profiles')).toBeNull();
    });
});
