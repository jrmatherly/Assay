import { create } from "zustand";

// The heading a page's PageHeader shows, for the phone top bar; null falls back to pageTitle.
interface TopBarTitleState {
  title: string | null;
  setTitle: (title: string | null) => void;
}

export const useTopBarTitleStore = create<TopBarTitleState>()((set) => ({
  title: null,
  setTitle: (title) => set({ title }),
}));
