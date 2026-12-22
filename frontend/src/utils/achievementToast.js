import toast from 'react-hot-toast';

// One toast per award, whatever delivers it: the socket event and the HTTP response both carry the
// same awards, and every mounted chat-socket hook sees the socket event. A repeated id updates the
// toast that is already showing instead of adding another.
export const toastAchievements = (awards) => {
  (awards || []).forEach((award) => {
    toast.success(`Achievement Unlocked: ${award.name}!`, {
      id: `achievement-${award.id ?? award.name}`,
      icon: '🏆',
      duration: 6000,
    });
  });
};
