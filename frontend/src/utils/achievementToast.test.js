import { vi } from 'vitest';
import toast from 'react-hot-toast';
import { toastAchievements } from './achievementToast';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn() } }));

describe('toastAchievements', () => {
  beforeEach(() => vi.clearAllMocks());

  it('toasts each award with an id of its own', () => {
    toastAchievements([{ id: 1, name: 'One' }, { id: 2, name: 'Two' }]);

    expect(toast.success).toHaveBeenCalledTimes(2);
    expect(toast.success).toHaveBeenCalledWith('Achievement Unlocked: One!', expect.objectContaining({ id: 'achievement-1' }));
    expect(toast.success).toHaveBeenCalledWith('Achievement Unlocked: Two!', expect.objectContaining({ id: 'achievement-2' }));
  });

  it('falls back to the name when an award has no id', () => {
    toastAchievements([{ name: 'One' }]);

    expect(toast.success).toHaveBeenCalledWith('Achievement Unlocked: One!', expect.objectContaining({ id: 'achievement-One' }));
  });

  it('does nothing without awards', () => {
    toastAchievements(undefined);
    toastAchievements([]);

    expect(toast.success).not.toHaveBeenCalled();
  });
});
