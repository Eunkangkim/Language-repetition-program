
export interface Sentence {
  id: string;
  original: string;
  translated?: string;
  audioData?: string; // Base64 PCM data
}

export interface Article {
  id: string;
  title: string;
  content: string;
  sentences: Sentence[];
  createdAt: number;
  lastStudiedAt: number;
  studyCount: number;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  password?: string;
  isPremium: boolean;
  isAdmin?: boolean; // New flag for administrator bypass
  joinedAt: number;
  history: Article[];
}

export interface AppState {
  currentUser: UserProfile | null;
  currentArticle: Article | null;
  currentIndex: number;
  isPlaying: boolean;
  repeatCount: number;
  currentRepeat: number;
  playbackSpeed: number;
  isAutoNext: boolean;
  isProcessing: boolean;
  voiceName: string;
}

export type ViewMode = 'landing' | 'input' | 'study' | 'pricing' | 'auth';
