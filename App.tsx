
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { processArticle, generateTTS, decodeBase64, decodeAudioData } from './services/geminiService';
import { Article, AppState, ViewMode, Sentence, UserProfile } from './types';
import { 
  Play, Pause, SkipBack, SkipForward, Repeat, 
  BookOpen, Plus, History, Volume2, 
  Trash2, ChevronRight, Languages, Check, Star, ShieldCheck, Zap,
  LogOut, User, Mail, Lock, BarChart2, Clock, RotateCcw, AlertCircle, ShieldAlert
} from 'lucide-react';

const MOCK_DB_KEY = 'repeat_master_users_db';
const SESSION_KEY = 'repeat_master_active_session';

const App: React.FC = () => {
  const [view, setView] = useState<ViewMode>('landing');
  const [inputText, setInputText] = useState('');
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [authForm, setAuthForm] = useState({ email: '', password: '', name: '' });
  const [authError, setAuthError] = useState('');
  
  const [state, setState] = useState<AppState>(() => {
    const activeUserId = localStorage.getItem(SESSION_KEY);
    const db = JSON.parse(localStorage.getItem(MOCK_DB_KEY) || '[]');
    const activeUser = db.find((u: UserProfile) => u.id === activeUserId) || null;

    return {
      currentUser: activeUser,
      currentArticle: null,
      currentIndex: 0,
      isPlaying: false,
      repeatCount: 1,
      currentRepeat: 0,
      playbackSpeed: 1,
      isAutoNext: true,
      isProcessing: false,
      voiceName: 'Kore'
    };
  });

  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const playRequestIdRef = useRef<number>(0);
  const playbackTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    if (state.currentUser) {
      const db = JSON.parse(localStorage.getItem(MOCK_DB_KEY) || '[]');
      const updatedDb = db.map((u: UserProfile) => 
        u.id === state.currentUser?.id ? state.currentUser : u
      );
      if (!db.find((u: UserProfile) => u.id === state.currentUser?.id)) {
        updatedDb.push(state.currentUser);
      }
      localStorage.setItem(MOCK_DB_KEY, JSON.stringify(updatedDb));
      localStorage.setItem(SESSION_KEY, state.currentUser.id);
    } else {
      localStorage.removeItem(SESSION_KEY);
    }
  }, [state.currentUser]);

  const handleAuth = (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    const db = JSON.parse(localStorage.getItem(MOCK_DB_KEY) || '[]');

    if (authMode === 'signup') {
      if (db.find((u: UserProfile) => u.email === authForm.email)) {
        setAuthError('This email is already registered.');
        return;
      }
      const newUser: UserProfile = {
        id: `user-${Date.now()}`,
        name: authForm.name,
        email: authForm.email,
        password: authForm.password,
        isPremium: false,
        joinedAt: Date.now(),
        history: []
      };
      localStorage.setItem(MOCK_DB_KEY, JSON.stringify([...db, newUser]));
      setState(prev => ({ ...prev, currentUser: newUser }));
      setView('input');
    } else {
      const user = db.find((u: UserProfile) => u.email === authForm.email && u.password === authForm.password);
      if (user) {
        setState(prev => ({ ...prev, currentUser: user }));
        setView('input');
      } else {
        setAuthError('Invalid email or password.');
      }
    }
    setAuthForm({ email: '', password: '', name: '' });
  };

  const handleAdminBypass = () => {
    const adminUser: UserProfile = {
      id: 'admin-master',
      name: 'System Admin',
      email: 'admin@repeatmaster.pro',
      isPremium: true,
      isAdmin: true,
      joinedAt: Date.now(),
      history: state.currentUser?.history || []
    };
    setState(prev => ({ ...prev, currentUser: adminUser }));
    setView('input');
  };

  const handleLogout = () => {
    stopCurrentAudio();
    setState(prev => ({ ...prev, currentUser: null, currentArticle: null, isPlaying: false }));
    setView('landing');
  };

  const protectedSetView = (newView: ViewMode) => {
    if ((newView === 'input' || newView === 'study') && !state.currentUser) {
      setView('auth');
    } else {
      setView(newView);
    }
  };

  const handleProcessText = async () => {
    if (!inputText.trim() || !state.currentUser) return;
    if (!state.currentUser.isAdmin && !state.currentUser.isPremium && inputText.length > 500) {
      alert("Free users are limited to 500 characters.");
      return;
    }

    setState(prev => ({ ...prev, isProcessing: true }));
    try {
      const { title, sentences } = await processArticle(inputText);
      const newArticle: Article = {
        id: `art-${Date.now()}`,
        title,
        content: inputText,
        sentences,
        createdAt: Date.now(),
        lastStudiedAt: Date.now(),
        studyCount: 0
      };
      
      setState(prev => ({
        ...prev,
        isProcessing: false,
        currentArticle: newArticle,
        currentUser: prev.currentUser ? {
          ...prev.currentUser,
          history: [newArticle, ...prev.currentUser.history].slice(0, (prev.currentUser.isPremium || prev.currentUser.isAdmin) ? 100 : 3)
        } : null,
        currentIndex: 0,
        isPlaying: false
      }));
      setView('study');
      setInputText('');
    } catch (error) {
      alert('Error processing text.');
      setState(prev => ({ ...prev, isProcessing: false }));
    }
  };

  const updateArticleStats = useCallback((articleId: string, isCompletedCycle: boolean) => {
    setState(prev => {
      if (!prev.currentUser) return prev;
      
      const updatedHistory = prev.currentUser.history.map(art => {
        if (art.id === articleId) {
          return {
            ...art,
            lastStudiedAt: Date.now(),
            studyCount: isCompletedCycle ? art.studyCount + 1 : art.studyCount
          };
        }
        return art;
      });

      const updatedCurrent = prev.currentArticle?.id === articleId ? {
        ...prev.currentArticle,
        lastStudiedAt: Date.now(),
        studyCount: isCompletedCycle ? prev.currentArticle.studyCount + 1 : prev.currentArticle.studyCount
      } : prev.currentArticle;

      return {
        ...prev,
        currentArticle: updatedCurrent,
        currentUser: { ...prev.currentUser, history: updatedHistory }
      };
    });
  }, []);

  const stopCurrentAudio = () => {
    // Invalidate pending async audio requests
    playRequestIdRef.current += 1; 
    
    // Clear playback delay timer
    if (playbackTimeoutRef.current !== null) {
      window.clearTimeout(playbackTimeoutRef.current);
      playbackTimeoutRef.current = null;
    }

    if (sourceRef.current) {
      try {
        sourceRef.current.onended = null;
        sourceRef.current.stop();
      } catch (e) {}
      sourceRef.current = null;
    }
  };

  const playSentenceAudio = async (sentence: Sentence) => {
    // 1. Invalidate previous request and stop playing source
    stopCurrentAudio();
    const currentRequestId = playRequestIdRef.current;

    // 2. Initialize or resume context
    if (!audioCtxRef.current) {
      audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume();
    }

    try {
      let audioBase64 = sentence.audioData;
      if (!audioBase64) {
        audioBase64 = await generateTTS(sentence.original, state.voiceName);
        
        // CHECK: If request ID changed during async call, abort
        if (currentRequestId !== playRequestIdRef.current) return;

        setState(prev => {
          if (!prev.currentArticle) return prev;
          const updatedSentences = prev.currentArticle.sentences.map(s => 
            s.id === sentence.id ? { ...s, audioData: audioBase64 } : s
          );
          return { ...prev, currentArticle: { ...prev.currentArticle, sentences: updatedSentences } };
        });
      }

      const bytes = decodeBase64(audioBase64);
      const buffer = await decodeAudioData(bytes, audioCtxRef.current);
      
      // CHECK: If request ID changed during decoding, abort
      if (currentRequestId !== playRequestIdRef.current) return;

      const source = audioCtxRef.current.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = state.playbackSpeed;
      source.connect(audioCtxRef.current.destination);
      source.onended = () => {
        if (currentRequestId === playRequestIdRef.current) {
          handleAudioEnded();
        }
      };
      
      sourceRef.current = source;
      source.start();
    } catch (error) {
      console.error("Audio playback error:", error);
      if (currentRequestId === playRequestIdRef.current) {
        setState(prev => ({ ...prev, isPlaying: false }));
      }
    }
  };

  const handleAudioEnded = useCallback(() => {
    setState(prev => {
      const newCurrentRepeat = prev.currentRepeat + 1;
      const isArticleEnd = prev.currentIndex === (prev.currentArticle?.sentences.length || 1) - 1;
      
      if (prev.repeatCount === 0 || newCurrentRepeat < prev.repeatCount) {
        return { ...prev, currentRepeat: newCurrentRepeat };
      }

      if (prev.isAutoNext && prev.currentArticle && !isArticleEnd) {
        return { ...prev, currentIndex: prev.currentIndex + 1, currentRepeat: 0 };
      }

      if (isArticleEnd) {
        setTimeout(() => updateArticleStats(prev.currentArticle!.id, true), 10);
      }

      return { ...prev, isPlaying: false, currentRepeat: 0 };
    });
  }, [updateArticleStats]);

  useEffect(() => {
    // Clear any existing playback timer
    if (playbackTimeoutRef.current !== null) {
      window.clearTimeout(playbackTimeoutRef.current);
      playbackTimeoutRef.current = null;
    }

    if (state.isPlaying && state.currentArticle) {
      const sentence = state.currentArticle.sentences[state.currentIndex];
      if (sentence) {
        // Stop current audio immediately to ensure silence during the 1s delay
        stopCurrentAudio();
        // Start a 1-second delay before playing
        playbackTimeoutRef.current = window.setTimeout(() => {
          playSentenceAudio(sentence);
        }, 1000);
      }
    } else {
      stopCurrentAudio();
    }
    
    return () => stopCurrentAudio();
  }, [state.isPlaying, state.currentIndex, state.currentRepeat, state.playbackSpeed, state.voiceName]);

  const deleteArticle = (id: string) => {
    setState(prev => ({
      ...prev,
      currentUser: prev.currentUser ? { ...prev.currentUser, history: prev.currentUser.history.filter(art => art.id !== id) } : null,
      currentArticle: prev.currentArticle?.id === id ? null : prev.currentArticle
    }));
  };

  const selectArticleForStudy = (art: Article) => {
    setState(prev => ({ ...prev, currentArticle: art, currentIndex: 0, isPlaying: false }));
    updateArticleStats(art.id, false);
    setView('study');
  };

  const Navbar = () => (
    <nav className="glass sticky top-0 z-50 border-b border-gray-100 px-6 py-4">
      <div className="max-w-7xl mx-auto flex justify-between items-center">
        <div className="flex items-center gap-2 cursor-pointer" onClick={() => setView('landing')}>
          <div className="bg-indigo-600 p-2 rounded-xl text-white"><BookOpen size={24} /></div>
          <span className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-indigo-600 to-violet-600">Repeat Master Pro</span>
        </div>
        <div className="flex items-center gap-6">
          {state.currentUser ? (
            <div className="flex items-center gap-4">
              <div className="hidden sm:flex items-center gap-2 bg-gray-50 px-4 py-2 rounded-full border border-gray-100">
                {state.currentUser.isAdmin ? <ShieldAlert size={14} className="text-violet-600" /> : <User size={14} className="text-indigo-600" />}
                <span className="text-gray-700 font-bold text-sm">
                  {state.currentUser.name} 
                  {state.currentUser.isAdmin && <span className="ml-2 text-[10px] bg-violet-600 text-white px-2 py-0.5 rounded-full">ADMIN</span>}
                </span>
                {state.currentUser.isPremium && !state.currentUser.isAdmin && <Star size={14} className="text-amber-500 fill-amber-500" />}
              </div>
              <button onClick={handleLogout} className="text-gray-400 hover:text-red-500"><LogOut size={20} /></button>
              <button onClick={() => setView('input')} className="bg-indigo-600 text-white px-5 py-2 rounded-full font-bold text-sm shadow-lg shadow-indigo-100">Dashboard</button>
            </div>
          ) : (
            <button onClick={() => setView('auth')} className="bg-indigo-600 text-white px-6 py-2 rounded-full font-bold shadow-lg">Sign In</button>
          )}
        </div>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#FDFDFF]">
      <Navbar />
      <main className="flex-1">
        {view === 'landing' && (
          <div className="animate-in fade-in duration-700 flex flex-col items-center justify-center py-24 text-center px-6">
             <div className="bg-indigo-100 text-indigo-700 px-4 py-1 rounded-full text-xs font-black uppercase mb-6 flex items-center gap-2"><Zap size={14} /> Multi-user Database Ready</div>
             <h1 className="text-5xl md:text-7xl font-black text-gray-900 leading-tight">Personalized <br/><span className="text-indigo-600">Learning Records</span></h1>
             <p className="mt-6 text-xl text-gray-500 max-w-2xl">Each account maintains its own study history, completion counts, and preferences. Start your personalized journey today.</p>
             <button onClick={() => protectedSetView('input')} className="mt-10 bg-gray-900 text-white px-12 py-5 rounded-3xl text-xl font-black hover:bg-black shadow-2xl transition-all">Get Started</button>
             {!state.currentUser && (
               <button onClick={handleAdminBypass} className="mt-6 text-indigo-400 hover:text-indigo-600 font-bold text-sm underline underline-offset-4">Quick Admin Access (No Login Required)</button>
             )}
          </div>
        )}

        {view === 'auth' && (
          <div className="max-w-md mx-auto px-6 py-20 animate-in slide-in-from-bottom-8 duration-700">
            <div className="bg-white p-10 rounded-[3rem] border border-gray-100 shadow-2xl space-y-8">
              <div className="text-center space-y-2">
                <h2 className="text-3xl font-black text-gray-900">{authMode === 'login' ? 'Welcome Back' : 'Create Database Account'}</h2>
                <p className="text-gray-400 font-medium">Store your progress securely on this device.</p>
              </div>
              <form onSubmit={handleAuth} className="space-y-4">
                {authMode === 'signup' && (
                  <div className="relative">
                    <User className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                    <input type="text" required placeholder="Full Name" value={authForm.name} onChange={e => setAuthForm({...authForm, name: e.target.value})} className="w-full pl-12 pr-4 py-4 rounded-2xl bg-gray-50 border border-gray-100 outline-none focus:ring-2 focus:ring-indigo-500" />
                  </div>
                )}
                <div className="relative">
                  <Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                  <input type="email" required placeholder="Email Address" value={authForm.email} onChange={e => setAuthForm({...authForm, email: e.target.value})} className="w-full pl-12 pr-4 py-4 rounded-2xl bg-gray-50 border border-gray-100 outline-none focus:ring-2 focus:ring-indigo-500" />
                </div>
                <div className="relative">
                  <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                  <input type="password" required placeholder="Password" value={authForm.password} onChange={e => setAuthForm({...authForm, password: e.target.value})} className="w-full pl-12 pr-4 py-4 rounded-2xl bg-gray-50 border border-gray-100 outline-none focus:ring-2 focus:ring-indigo-500" />
                </div>
                {authError && <div className="text-red-500 text-sm font-bold flex items-center gap-2 px-2 animate-bounce"><AlertCircle size={14} /> {authError}</div>}
                <button type="submit" className="w-full py-5 bg-indigo-600 text-white rounded-2xl font-black text-lg shadow-xl shadow-indigo-100 hover:bg-indigo-700 transition-all">
                  {authMode === 'login' ? 'Sign In' : 'Create Account'}
                </button>
              </form>
              <div className="space-y-4 text-center">
                <button onClick={() => setAuthMode(authMode === 'login' ? 'signup' : 'login')} className="block w-full text-indigo-600 font-black hover:underline">
                  {authMode === 'login' ? "New user? Sign up here" : "Have an account? Log in"}
                </button>
                <div className="h-px bg-gray-100 w-full" />
                <button onClick={handleAdminBypass} className="text-violet-600 font-black hover:underline flex items-center justify-center gap-2 mx-auto">
                   <ShieldAlert size={16} /> Admin Master Bypass
                </button>
              </div>
            </div>
          </div>
        )}

        {view === 'input' && state.currentUser && (
          <div className="max-w-5xl mx-auto px-6 py-12 space-y-12 animate-in slide-in-from-bottom-4 duration-500">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="space-y-1">
                <h2 className="text-4xl font-black text-gray-900">Study Center</h2>
                <p className="text-gray-500 font-medium">Hello, {state.currentUser.name}. {state.currentUser.isAdmin ? 'You have unlimited access.' : 'Ready to break records?'}</p>
              </div>
              <div className="flex gap-4">
                <div className="bg-white px-6 py-4 rounded-3xl border border-indigo-50 shadow-sm flex items-center gap-3">
                  <RotateCcw className="text-indigo-600" size={24} />
                  <div>
                    <div className="text-xs font-black text-gray-400 uppercase">Your Cycles</div>
                    <div className="text-xl font-black text-gray-900">{state.currentUser.history.reduce((acc, art) => acc + (art.studyCount || 0), 0)}</div>
                  </div>
                </div>
                <div className="bg-white px-6 py-4 rounded-3xl border border-indigo-50 shadow-sm flex items-center gap-3">
                  <BarChart2 className="text-indigo-600" size={24} />
                  <div>
                    <div className="text-xs font-black text-gray-400 uppercase">Stored</div>
                    <div className="text-xl font-black text-gray-900">
                      {state.currentUser.history.length} / {state.currentUser.isAdmin || state.currentUser.isPremium ? '100' : '3'}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <section className="bg-white p-10 rounded-[3rem] border border-gray-100 shadow-2xl shadow-indigo-100/20">
              <textarea value={inputText} onChange={e => setInputText(e.target.value)} placeholder="Paste your article here..." className="w-full h-64 p-8 rounded-3xl bg-gray-50 border border-gray-100 focus:ring-4 focus:ring-indigo-50 focus:bg-white outline-none resize-none text-xl transition-all" />
              <button onClick={handleProcessText} disabled={state.isProcessing || !inputText.trim()} className="mt-8 w-full bg-gray-900 hover:bg-black text-white font-black py-6 rounded-3xl text-2xl transition-all flex items-center justify-center gap-4">
                {state.isProcessing ? <div className="w-8 h-8 border-4 border-white border-t-transparent rounded-full animate-spin"></div> : <>Build Lesson Database <Plus size={28} /></>}
              </button>
            </section>

            {state.currentUser.history.length > 0 && (
              <section className="space-y-6">
                <h3 className="text-2xl font-black text-gray-900 px-2 flex items-center gap-3"><History size={24} className="text-indigo-600" /> Your Private Library</h3>
                <div className="grid gap-4">
                  {[...state.currentUser.history].sort((a, b) => b.lastStudiedAt - a.lastStudiedAt).map(art => (
                    <div key={art.id} onClick={() => selectArticleForStudy(art)} className="group flex flex-col md:flex-row items-center justify-between p-8 bg-white border border-gray-100 rounded-[2.5rem] hover:shadow-2xl transition-all cursor-pointer">
                      <div className="flex items-center gap-6">
                        <div className="w-14 h-14 rounded-2xl bg-indigo-50 flex items-center justify-center text-indigo-600 group-hover:bg-indigo-600 group-hover:text-white transition-all"><Play size={24} fill="currentColor" /></div>
                        <div>
                          <h4 className="text-xl font-black text-gray-900">{art.title}</h4>
                          <div className="flex gap-4 text-xs font-bold text-gray-400 uppercase tracking-widest mt-1">
                            <span><Clock size={12} className="inline mr-1" /> {new Date(art.lastStudiedAt).toLocaleDateString()}</span>
                            <span className="text-indigo-600"><RotateCcw size={12} className="inline mr-1" /> {art.studyCount} cycles</span>
                          </div>
                        </div>
                      </div>
                      <button onClick={e => { e.stopPropagation(); deleteArticle(art.id); }} className="p-4 text-gray-300 hover:text-red-500"><Trash2 size={24} /></button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {view === 'study' && state.currentArticle && (
          <div className="max-w-4xl mx-auto px-6 py-12 pb-64 animate-in fade-in slide-in-from-right-8 duration-500">
             <button onClick={() => setView('input')} className="text-indigo-600 font-black flex items-center gap-2 mb-6 hover:-translate-x-1 transition-transform tracking-wider uppercase text-xs"><SkipBack size={14} /> Back to Library</button>
             <h2 className="text-4xl font-black text-gray-900 mb-8">{state.currentArticle.title}</h2>
             <div className="bg-white rounded-[3rem] p-16 shadow-2xl border-2 border-indigo-50 text-center space-y-10">
                <p className="text-4xl md:text-5xl font-black text-gray-900 leading-tight">{state.currentArticle.sentences[state.currentIndex]?.original}</p>
                <div className="h-1 w-20 bg-indigo-100 mx-auto rounded-full" />
                <p className="text-2xl text-gray-400 font-bold italic">{state.currentArticle.sentences[state.currentIndex]?.translated}</p>
             </div>
             
             <div className="mt-12 space-y-4">
                <h4 className="text-xs font-black text-gray-400 uppercase tracking-widest ml-4">Progress Roadmap</h4>
                <div className="grid gap-3">
                  {state.currentArticle.sentences.map((s, idx) => (
                    <button key={idx} onClick={() => setState(prev => ({ ...prev, currentIndex: idx, currentRepeat: 0, isPlaying: true }))} className={`flex items-start gap-6 p-6 rounded-[2rem] transition-all text-left ${state.currentIndex === idx ? 'bg-indigo-600 text-white shadow-xl scale-[1.02]' : 'bg-white border border-gray-100'}`}>
                      <span className={`text-sm font-black mt-1 ${state.currentIndex === idx ? 'text-indigo-200' : 'text-indigo-600'}`}>0{idx + 1}</span>
                      <p className="text-lg font-bold">{s.original}</p>
                    </button>
                  ))}
                </div>
             </div>
          </div>
        )}
      </main>

      {view === 'study' && (
        <footer className="fixed bottom-10 left-6 right-6 max-w-2xl mx-auto z-50">
          <div className="glass bg-white/95 border border-indigo-100 rounded-[2rem] p-5 shadow-[0_24px_48px_-8px_rgba(0,0,0,0.15)]">
            <div className="flex items-center justify-center gap-6 mb-4">
              <button onClick={() => setState(prev => ({ ...prev, currentIndex: Math.max(0, prev.currentIndex - 1), currentRepeat: 0 }))} className="p-2 text-gray-400 hover:text-indigo-600 transition-colors"><SkipBack size={28} /></button>
              <button onClick={() => setState(prev => ({ ...prev, isPlaying: !prev.isPlaying, currentRepeat: 0 }))} className="bg-gray-900 text-white p-5 rounded-2xl shadow-xl hover:scale-105 transition-all">
                {state.isPlaying ? <Pause size={32} fill="currentColor" /> : <Play size={32} fill="currentColor" className="ml-1" />}
              </button>
              <button onClick={() => setState(prev => ({ ...prev, currentIndex: Math.min((prev.currentArticle?.sentences.length || 1) - 1, prev.currentIndex + 1), currentRepeat: 0 }))} className="p-2 text-gray-400 hover:text-indigo-600 transition-colors"><SkipForward size={28} /></button>
            </div>
            <div className="flex items-center justify-between gap-4 px-4">
              <select value={state.repeatCount} onChange={e => setState(prev => ({ ...prev, repeatCount: parseInt(e.target.value) }))} className="bg-gray-50 text-[10px] font-black p-2 rounded-xl outline-none uppercase tracking-widest cursor-pointer border border-transparent hover:border-indigo-100">
                <option value={1}>1 Repeat</option><option value={3}>3 Repeats</option><option value={5}>5 Repeats</option><option value={0}>Infinite ∞</option>
              </select>
              <select value={state.playbackSpeed} onChange={e => setState(prev => ({ ...prev, playbackSpeed: parseFloat(e.target.value) }))} className="bg-gray-50 text-[10px] font-black p-2 rounded-xl outline-none uppercase tracking-widest cursor-pointer border border-transparent hover:border-indigo-100">
                <option value={0.8}>0.8x Slow</option><option value={1}>1.0x Normal</option><option value={1.2}>1.2x Fast</option>
              </select>
            </div>
          </div>
        </footer>
      )}
    </div>
  );
};

export default App;
