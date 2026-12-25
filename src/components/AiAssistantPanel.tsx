import { useState, useEffect, useRef, useCallback } from 'react';
import {
  collection,
  addDoc,
  getDocs,
  query,
  where,
  limit,
  deleteDoc,
  doc,
  updateDoc,
  serverTimestamp,
  orderBy,
} from 'firebase/firestore';
import { Plus, Trash2, Send, MessageSquare, Loader2 } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import type { AiConversationRecord, AiMessageRecord } from '../lib/types';

interface AiAssistantPanelProps {
  portalRole: 'student' | 'teacher' | 'head' | 'admin';
}

const SUBJECT_OPTIONS = [
  'Early Learning & Foundational Literacy',
  'Mathematics',
  'English & Communication',
  'Telugu',
  'Environmental Studies (EVS)',
  'Physics',
  'Chemistry',
  'Biology',
  'Computer Science & Programming',
  'Economics & Commerce',
  'General Studies',
];

const QUICK_PROMPTS = {
  student: [
    'Explain quadratic equations step by step with one practice question.',
    'Compare Newton’s three laws of motion with everyday examples.',
    'Help me build a 7-day revision plan for my upcoming Mathematics exam.',
    'Explain recursion in Python for beginners with a simple example.',
  ],
  teacher: [
    'Draft a 45-minute lesson plan for teaching Derivatives to Intermediate students.',
    'Generate a 5-question conceptual quiz on Thermodynamics with an answer key.',
    'Create a homework assignment sheet on Linear Equations for Class 9.',
    'Suggest strategies to support students struggling with word problems.',
  ],
};

export function AiAssistantPanel({ portalRole }: AiAssistantPanelProps) {
  const { user, getIdToken } = useAuth();
  const [conversations, setConversations] = useState<AiConversationRecord[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessageRecord[]>([]);
  const [subject, setSubject] = useState('Mathematics');
  const [language, setLanguage] = useState<'en' | 'te'>('en');
  const [draft, setDraft] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  const loadConversations = useCallback(async () => {
    if (!user) return;
    setLoadingList(true);
    try {
      const q = query(
        collection(db, 'aiConversations'),
        where('userId', '==', user.uid),
        limit(30),
      );
      const snap = await getDocs(q);
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<AiConversationRecord, 'id'>) }))
        .sort((a, b) => (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0));
      setConversations(items);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'aiConversations');
    } finally {
      setLoadingList(false);
    }
  }, [user]);

  const loadMessages = useCallback(
    async (convId: string) => {
      if (!user) return;
      try {
        const q = query(
          collection(db, 'aiMessages'),
          where('userId', '==', user.uid),
          where('conversationId', '==', convId),
          orderBy('createdAt', 'asc'),
          limit(60),
        );
        const snap = await getDocs(q);
        setMessages(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AiMessageRecord, 'id'>) })),
        );
      } catch {
        // Fallback query without composite index requirement if index isn't built yet
        const q = query(
          collection(db, 'aiMessages'),
          where('userId', '==', user.uid),
          limit(100),
        );
        const snap = await getDocs(q);
        const filtered = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<AiMessageRecord, 'id'>) }))
          .filter((m) => m.conversationId === convId)
          .sort((a, b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0));
        setMessages(filtered);
      }
    },
    [user],
  );

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (activeId) {
      void loadMessages(activeId);
    } else {
      setMessages([]);
    }
  }, [activeId, loadMessages]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const handleNewChat = () => {
    setActiveId(null);
    setMessages([]);
    setErrorMsg('');
  };

  const handleDeleteConversation = async (convId: string) => {
    try {
      await deleteDoc(doc(db, 'aiConversations', convId));
      setConversations((prev) => prev.filter((c) => c.id !== convId));
      if (activeId === convId) {
        setActiveId(null);
        setMessages([]);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `aiConversations/${convId}`);
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? draft).trim();
    if (!text || !user || sending) return;
    setErrorMsg('');
    setDraft('');
    setSending(true);

    try {
      let convId = activeId;
      if (!convId) {
        const title = text.slice(0, 64);
        const ref = await addDoc(collection(db, 'aiConversations'), {
          userId: user.uid,
          title,
          subject,
          portalRole,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        convId = ref.id;
        setActiveId(convId);
        setConversations((prev) => [
          { id: convId!, userId: user.uid, title, subject, portalRole },
          ...prev,
        ]);
      }

      const historyPayload = messages.slice(-10).map((m) => ({
        sender: m.sender,
        text: m.text,
      }));

      // Save user message to Firestore
      const userMsgRef = await addDoc(collection(db, 'aiMessages'), {
        conversationId: convId,
        userId: user.uid,
        sender: 'user',
        text: text.slice(0, 8000),
        createdAt: serverTimestamp(),
      });
      setMessages((prev) => [
        ...prev,
        { id: userMsgRef.id, conversationId: convId!, userId: user.uid, sender: 'user', text },
      ]);

      // Call secure server-side Gemini endpoint
      const idToken = await getIdToken();
      const resp = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken || ''}`,
        },
        body: JSON.stringify({
          subject,
          language,
          message: text,
          history: historyPayload,
        }),
      });

      const data = (await resp.json()) as { reply?: string; error?: string };
      if (!resp.ok || !data.reply) {
        setErrorMsg(data.error || 'Could not generate a response right now. Please try again.');
        return;
      }

      const replyText = data.reply.slice(0, 8000);
      const aiMsgRef = await addDoc(collection(db, 'aiMessages'), {
        conversationId: convId,
        userId: user.uid,
        sender: 'assistant',
        text: replyText,
        createdAt: serverTimestamp(),
      });
      setMessages((prev) => [
        ...prev,
        { id: aiMsgRef.id, conversationId: convId!, userId: user.uid, sender: 'assistant', text: replyText },
      ]);

      await updateDoc(doc(db, 'aiConversations', convId), {
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send your question right now.');
    } finally {
      setSending(false);
    }
  };

  const prompts = portalRole === 'teacher' ? QUICK_PROMPTS.teacher : QUICK_PROMPTS.student;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-h-[600px]">
      {/* Conversation Sidebar */}
      <div className="lg:col-span-4 xl:col-span-3 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
        <div className="p-4 border-b border-slate-200">
          <button
            type="button"
            onClick={handleNewChat}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Conversation</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          {loadingList ? (
            <p className="text-xs text-slate-500 p-3">Loading saved sessions...</p>
          ) : conversations.length === 0 ? (
            <p className="text-xs text-slate-500 p-3 leading-relaxed">
              Your saved study and lesson conversations will appear here.
            </p>
          ) : (
            conversations.map((conv) => (
              <div
                key={conv.id}
                className={`group flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-sm transition-colors ${
                  activeId === conv.id ? 'bg-[#DBEAFE]/60 text-[#0B1F3A]' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveId(conv.id)}
                  className="flex-1 text-left min-w-0 cursor-pointer"
                >
                  <p className="font-medium truncate">{conv.title}</p>
                  <p className="text-xs text-slate-500 truncate mt-0.5">{conv.subject}</p>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteConversation(conv.id)}
                  aria-label="Delete conversation"
                  className="p-1.5 text-slate-400 hover:text-red-600 rounded-md cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Chat Viewport */}
      <div className="lg:col-span-8 xl:col-span-9 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0B1F3A]">
              {portalRole === 'teacher' ? 'AI Teaching Assistant' : 'AI Learning Assistant'}
            </h2>
            <p className="text-xs text-slate-500">
              Guided conceptual explanations · Step-by-step practice · Private to your account
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              aria-label="Subject context"
              className="text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white text-slate-700"
            >
              {SUBJECT_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
            <div className="flex items-center p-0.5 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setLanguage('en')}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                  language === 'en' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
                }`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => setLanguage('te')}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                  language === 'te' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
                }`}
              >
                తెలుగు
              </button>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 max-h-[460px]">
          {messages.length === 0 ? (
            <div className="py-8 max-w-2xl mx-auto">
              <div className="flex items-center gap-2.5 text-[#0B1F3A] mb-3">
                <MessageSquare className="w-5 h-5 text-[#1D4ED8]" strokeWidth={1.75} />
                <h3 className="font-display text-lg font-semibold">
                  {portalRole === 'teacher'
                    ? 'Ask for lesson plans, quizzes, or explanations'
                    : 'Ask any academic doubt or request a revision plan'}
                </h3>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed mb-6">
                Responses are tailored to {subject} and delivered in {language === 'te' ? 'Telugu with English academic terms' : 'clear English'}.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {prompts.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => void handleSend(p)}
                    className="text-left p-3.5 text-sm text-slate-700 border border-slate-200 rounded-lg hover:border-[#1D4ED8] hover:bg-[#DBEAFE]/25 transition-colors cursor-pointer"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.sender === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[82%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    m.sender === 'user'
                      ? 'bg-[#0B1F3A] text-white'
                      : 'bg-slate-50 border border-slate-200 text-slate-800'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            ))
          )}
          {sending && (
            <div className="flex justify-start">
              <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-600">
                <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
                <span>Preparing explanation...</span>
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {errorMsg && (
          <div className="mx-5 mb-3 px-4 py-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
            {errorMsg}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
          className="p-4 border-t border-slate-200 flex items-center gap-3"
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              language === 'te'
                ? 'మీ సందేహాన్ని ఇక్కడ టైప్ చేయండి...'
                : portalRole === 'teacher'
                  ? 'Describe a lesson plan, quiz topic, or student question...'
                  : 'Type your academic doubt, problem, or topic...'
            }
            className="flex-1 text-sm border border-slate-200 rounded-lg px-4 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-[#1D4ED8] text-white rounded-lg hover:bg-[#1E40AF] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Send className="w-4 h-4" />
            <span>Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}
