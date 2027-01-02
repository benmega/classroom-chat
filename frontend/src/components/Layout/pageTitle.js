// The name the phone header shows for a route, matching the drawer's labels. Unmapped routes keep the logo.
const TITLES = [
    [/^\/chat\/?$/, 'Chat'],
    [/^\/profile(\/|$)/, 'Profile'],
    [/^(\/parent)?\/course-progress\//, 'Learning Path'],
    [/^(\/parent)?\/tests(\/|$)/, 'Tests'],
    [/^\/achievements\/?$/, 'Achievements'],
    [/^\/activity\/?$/, 'Activity'],
    [/^\/bit-shift\/?$/, 'Bit Shift'],
    [/^\/shop\/?$/, 'Reward Shop'],
    [/^\/settings\/?$/, 'Settings'],
    [/^\/(parent|observer)\/dashboard\/?$/, 'Dashboard'],
    [/^\/parent\/report\//, 'Progress Report'],
    [/^\/project(-info)?\//, 'Project'],
];

export const pageTitleFor = (pathname) => TITLES.find(([pattern]) => pattern.test(pathname))?.[1] ?? null;
