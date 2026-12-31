import { create } from 'zustand';
import type { AiToolStatus } from '@cabin/shared';
import { errorMessage } from './lib/errors';

interface AiToolsStore {
  tools: AiToolStatus[];
  detecting: boolean;
  detectError: string | null;
  detectTools: () => Promise<void>;
}

export const useAiToolsStore = create<AiToolsStore>((set, get) => ({
  tools: [],
  detecting: false,
  detectError: null,

  detectTools: async () => {
    if (get().detecting) return;
    set({ detecting: true, detectError: null });
    try {
      set({ tools: await window.electronAPI.detectAiTools(), detecting: false });
    } catch (err) {
      set({ detecting: false, detectError: errorMessage(err) });
    }
  },
}));
