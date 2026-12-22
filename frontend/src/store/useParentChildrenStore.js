import { create } from 'zustand';

// The parent's linked children, shared by the nav rail, the mobile sidebar and the dashboard so a link or
// removal made on the dashboard shows everywhere without a reload.
const useParentChildrenStore = create(() => ({
    children: [],
}));

export const setParentChildren = (children) => useParentChildrenStore.setState({ children });

export default useParentChildrenStore;
