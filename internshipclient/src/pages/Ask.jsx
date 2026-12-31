import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Clock,
  Loader2,
  LogOut,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import ConfirmDialog from '../components/dashboard/ConfirmDialog';
import { Dots, Stripe, Wordmark } from '../components/Chrome';
import { api, ApiClientError } from '../lib/api';
import { fetchSession, signOut } from '../lib/auth';
import { clearToken } from '../lib/session';

const MAX_QUESTION_LENGTH = 2000;
const MAX_TITLE_LENGTH = 80;
const MAX_CONVERSATIONS = 20;
const MAX_MESSAGES_PER_CONVERSATION = 100;

const SUGGESTIONS = [
  'Which application has the nearest deadline?',
  'Summarize my interview rounds.',
  'Which companies am I waiting to hear from?',
  'What does my resume say about my projects?',
];

function sourceSummary(source) {
  if (!source) return '';
  return source.label || '';
}

function isNotFoundMessage(content) {
  return (
    String(content || '')
      .trim()
      .toLowerCase()
      .replace(/[\s.!]+$/g, '') === 'not found'
  );
}

function formatChatTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch (e) {
    return '';
  }
}

function formatResetTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch (e) {
    return '';
  }
}

export default function Ask() {
  const navigate = useNavigate();

  /* ------------------------------ Session ------------------------------ */
  const [boot, setBoot] = useState('checking'); // checking | ready
  const [user, setUser] = useState(null);

  /* ------------------------------- Usage ------------------------------- */
  const [usage, setUsage] = useState(null);
  const [usageError, setUsageError] = useState('');

  /* ---------------------------- Conversations -------------------------- */
  const [conversations, setConversations] = useState([]);
  const [conversationsLoading, setConversationsLoading] = useState(true);
  const [convListError, setConvListError] = useState('');
  const [chatsOpen, setChatsOpen] = useState(false);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [actionError, setActionError] = useState('');

  /* ------------------------------- Chat -------------------------------- */
  const [question, setQuestion] = useState('');
  const [pendingQuestion, setPendingQuestion] = useState('');
  const [sending, setSending] = useState(false);
  const [askError, setAskError] = useState('');
  const [validationError, setValidationError] = useState('');
  const messagesBoxRef = useRef(null);
  const questionRef = useRef(null);
  const loadSeqRef = useRef(0);

  /* ------------------------------- Rename ------------------------------ */
  const [renamingId, setRenamingId] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState('');
  const [renameSaving, setRenameSaving] = useState(false);

  /* ------------------------------- Delete ------------------------------ */
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const handleUnauthorized = useCallback(() => {
    clearToken();
    navigate('/login', { replace: true });
  }, [navigate]);

  const loadUsage = useCallback(async () => {
    try {
      const res = await api.getAskUsage();
      setUsage(res && res.usage ? res.usage : null);
      setUsageError('');
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      setUsageError((err && err.message) || 'Could not load your question limit.');
    }
  }, [handleUnauthorized]);

  const openConversation = useCallback(
    async (id) => {
      const seq = loadSeqRef.current + 1;
      loadSeqRef.current = seq;
      setActiveId(String(id));
      setMessages([]);
      setMessagesLoading(true);
      setActionError('');
      setAskError('');
      setValidationError('');
      try {
        const res = await api.getConversation(id);
        if (loadSeqRef.current !== seq) return;
        setMessages(Array.isArray(res && res.messages) ? res.messages : []);
        if (res && res.conversation) {
          setConversations((prev) =>
            prev.map((conv) =>
              String(conv.id) === String(id) ? { ...conv, ...res.conversation } : conv
            )
          );
        }
      } catch (err) {
        if (loadSeqRef.current !== seq) return;
        if (err instanceof ApiClientError && err.status === 401) {
          handleUnauthorized();
          return;
        }
        if (err instanceof ApiClientError && err.status === 404) {
          setConversations((prev) => prev.filter((conv) => String(conv.id) !== String(id)));
          setActiveId(null);
          setMessages([]);
          setActionError('That conversation is no longer available.');
          return;
        }
        setActionError((err && err.message) || 'Could not load that conversation.');
      } finally {
        if (loadSeqRef.current === seq) setMessagesLoading(false);
      }
    },
    [handleUnauthorized]
  );

  const loadConversations = useCallback(async () => {
    setConversationsLoading(true);
    setConvListError('');
    try {
      const res = await api.listConversations();
      const list = Array.isArray(res && res.conversations) ? res.conversations : [];
      setConversations(list);
      if (list.length > 0) {
        await openConversation(list[0].id);
      } else {
        loadSeqRef.current += 1;
        setActiveId(null);
        setMessages([]);
        setMessagesLoading(false);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      setConvListError((err && err.message) || 'Could not load your saved conversations.');
    } finally {
      setConversationsLoading(false);
    }
  }, [handleUnauthorized, openConversation]);

  useEffect(() => {
    document.title = 'Ask my applications — InternTrack';
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      const session = await fetchSession();
      if (!alive) return;
      if (!session) {
        navigate('/login', { replace: true });
        return;
      }
      setUser(session);
      setBoot('ready');
    })();
    return () => {
      alive = false;
    };
  }, [navigate]);

  useEffect(() => {
    if (boot !== 'ready') return;
    loadUsage();
    loadConversations();
  }, [boot, loadConversations, loadUsage]);

  useEffect(() => {
    const box = messagesBoxRef.current;
    if (!box) return;
    if (typeof box.scrollTo === 'function') {
      box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
    } else {
      box.scrollTop = box.scrollHeight;
    }
  }, [messages, pendingQuestion, messagesLoading]);

  useEffect(() => {
    if (!chatsOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event) => {
      if (event.key === 'Escape' && !deleteTarget && !deleting) setChatsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [chatsOpen, deleteTarget, deleting]);

  useEffect(() => {
    if (!chatsOpen) return undefined;
    const media = window.matchMedia('(min-width: 1024px)');
    if (media.matches) {
      setChatsOpen(false);
      return undefined;
    }
    const onChange = (event) => {
      if (event.matches) setChatsOpen(false);
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [chatsOpen]);

  const activeConversation =
    conversations.find((conv) => String(conv.id) === String(activeId)) || null;
  const conversationLimitReached = conversations.length >= MAX_CONVERSATIONS;
  const messageLimitReached =
    Boolean(activeId) && messages.length >= MAX_MESSAGES_PER_CONVERSATION;
  const remaining = usage ? Number(usage.remainingToday) : null;
  const limitReached = remaining !== null && remaining <= 0;
  const draftBlockedByConversationLimit = !activeId && conversationLimitReached;

  const submitQuestion = useCallback(
    async (raw) => {
      if (sending || messagesLoading) return;
      if (messageLimitReached) {
        setAskError(
          `This conversation has reached the ${MAX_MESSAGES_PER_CONVERSATION}-message limit. Start a new chat to keep asking.`
        );
        return;
      }
      if (!activeId && conversations.length >= MAX_CONVERSATIONS) {
        setAskError(
          `You have reached the ${MAX_CONVERSATIONS}-conversation limit. Delete a conversation before starting a new one.`
        );
        return;
      }
      const text = String(raw || '').replace(/\s+/g, ' ').trim();
      if (!text) {
        setValidationError('Type a question first.');
        return;
      }
      if (text.length > MAX_QUESTION_LENGTH) {
        setValidationError(`Question must be ${MAX_QUESTION_LENGTH} characters or fewer.`);
        return;
      }

      setValidationError('');
      setAskError('');
      setActionError('');
      setSending(true);
      setPendingQuestion(text);
      setQuestion('');

      try {
        const res = await api.ask(text, activeId);
        const conversation = res && res.conversation ? res.conversation : null;
        const userMessage = res && res.userMessage ? res.userMessage : null;
        const assistantMessage =
          res && res.assistantMessage
            ? {
                ...res.assistantMessage,
                sources: Array.isArray(res.sources) ? res.sources : [],
                modelCalled: Boolean(res.modelCalled),
              }
            : null;

        if (conversation) {
          setConversations((prev) => {
            const id = String(conversation.id);
            const existing = prev.find((conv) => String(conv.id) === id);
            const merged = { ...(existing || {}), ...conversation };
            return [merged, ...prev.filter((conv) => String(conv.id) !== id)];
          });
          if (!activeId) setActiveId(String(conversation.id));
        }

        if (userMessage) {
          setMessages((prev) => [
            ...prev,
            userMessage,
            ...(assistantMessage ? [assistantMessage] : []),
          ]);
        } else if (conversation) {
          await openConversation(conversation.id);
        }

        if (res && res.usage) setUsage(res.usage);
        else loadUsage();
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 401) {
          handleUnauthorized();
          return;
        }
        setQuestion(text);
        if (err instanceof ApiClientError && err.status === 429) {
          const details = err.details || {};
          setAskError(
            details.dailyLimit
              ? `Daily limit reached (${details.dailyLimit} questions). Try again after midnight IST.`
              : err.message || 'Daily question limit reached.'
          );
          loadUsage();
        } else if (
          err instanceof ApiClientError &&
          (err.code === 'CONVERSATION_LIMIT' || err.code === 'CONVERSATION_MESSAGE_LIMIT')
        ) {
          setAskError(err.message || 'Chat limit reached.');
          if (err.code === 'CONVERSATION_LIMIT') {
            try {
              const res = await api.listConversations();
              if (res && Array.isArray(res.conversations)) setConversations(res.conversations);
            } catch (reloadErr) {
              // Keep the existing list; the warning above explains the cap.
            }
          }
        } else {
          setAskError(
            (err && err.message) || 'Could not answer that question right now. Please try again.'
          );
        }
      } finally {
        setPendingQuestion('');
        setSending(false);
      }
    },
    [
      activeId,
      conversations.length,
      handleUnauthorized,
      loadUsage,
      messageLimitReached,
      messagesLoading,
      openConversation,
      sending,
    ]
  );

  const handleSubmit = (event) => {
    event.preventDefault();
    submitQuestion(question);
  };

  const handleSuggestion = (suggestion) => {
    if (sending || messagesLoading) return;
    setQuestion(suggestion);
    setValidationError('');
    setAskError('');
  };

  const handleSelectConversation = (id) => {
    if (sending || deleting) return;
    setRenamingId(null);
    setRenameError('');
    setChatsOpen(false);
    if (String(activeId) === String(id) && !messagesLoading) return;
    openConversation(id);
  };

  const startNewChat = () => {
    if (sending || deleting) return;
    if (conversations.length >= MAX_CONVERSATIONS) {
      setActionError(
        `You have reached the ${MAX_CONVERSATIONS}-conversation limit. Delete a conversation before starting a new one.`
      );
      return;
    }
    loadSeqRef.current += 1;
    setActiveId(null);
    setMessages([]);
    setMessagesLoading(false);
    setQuestion('');
    setAskError('');
    setValidationError('');
    setActionError('');
    setRenamingId(null);
    setRenameError('');
    setChatsOpen(false);
    if (questionRef.current) questionRef.current.focus();
  };

  const beginRename = (conv) => {
    if (sending || deleting) return;
    setRenamingId(String(conv.id));
    setRenameValue(conv.title || '');
    setRenameError('');
    setActionError('');
  };

  const cancelRename = () => {
    if (renameSaving) return;
    setRenamingId(null);
    setRenameValue('');
    setRenameError('');
  };

  const submitRename = async (event, id) => {
    event.preventDefault();
    if (renameSaving) return;
    const title = String(renameValue || '').replace(/\s+/g, ' ').trim();
    if (!title) {
      setRenameError('Title is required.');
      return;
    }
    if (title.length > MAX_TITLE_LENGTH) {
      setRenameError(`Title must be ${MAX_TITLE_LENGTH} characters or fewer.`);
      return;
    }
    setRenameSaving(true);
    setRenameError('');
    try {
      const res = await api.renameConversation(id, title);
      const savedTitle = (res && res.conversation && res.conversation.title) || title;
      setConversations((prev) =>
        prev.map((conv) =>
          String(conv.id) === String(id) ? { ...conv, title: savedTitle } : conv
        )
      );
      setRenamingId(null);
      setRenameValue('');
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      setRenameError((err && err.message) || 'Could not rename that conversation.');
    } finally {
      setRenameSaving(false);
    }
  };

  const requestDelete = (conv) => {
    if (sending || deleting) return;
    setActionError('');
    setRenamingId(null);
    setRenameError('');
    setDeleteTarget(conv);
  };

  const cancelDelete = () => {
    if (deleting) return;
    setDeleteTarget(null);
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    const deletedId = String(deleteTarget.id);
    setDeleting(true);
    setActionError('');
    try {
      await api.deleteConversation(deletedId);
      const remaining = conversations.filter((conv) => String(conv.id) !== deletedId);
      setConversations(remaining);
      setDeleteTarget(null);
      if (String(activeId) === deletedId) {
        if (remaining.length > 0) {
          await openConversation(remaining[0].id);
        } else {
          loadSeqRef.current += 1;
          setActiveId(null);
          setMessages([]);
          setMessagesLoading(false);
          setQuestion('');
          setAskError('');
          setValidationError('');
        }
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      setDeleteTarget(null);
      setActionError((err && err.message) || 'Could not delete that conversation.');
    } finally {
      setDeleting(false);
    }
  };

  const askDisabled =
    sending ||
    messagesLoading ||
    !question.trim() ||
    limitReached ||
    messageLimitReached ||
    draftBlockedByConversationLimit;

  /* ---------------------------- Boot screen ---------------------------- */
  if (boot !== 'ready') {
    return (
      <div className="flex min-h-screen flex-col bg-parchment">
        <Stripe />
        <main className="flex flex-1 items-center justify-center px-6 py-16">
          <div className="flex flex-col items-center gap-3 text-mute" role="status">
            <Loader2 size={30} className="animate-spin" aria-hidden="true" />
            <p className="text-sm font-medium">Opening Ask my applications…</p>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-parchment text-ink">
      <Stripe />

      {/* ------------------------------ Header ---------------------------- */}
      <header className="sticky top-0 z-30 border-b-2 border-ink bg-parchment/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Wordmark to="/dashboard" />
            <span className="hidden border-2 border-ink bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide sm:inline-block">
              Ask
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/dashboard" className="btn btn-light btn-press px-3 py-2 text-xs" title="Back to dashboard">
              <ArrowLeft size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Dashboard</span>
              <span className="sr-only sm:hidden">Back to dashboard</span>
            </Link>
            <button
              type="button"
              onClick={signOut}
              className="btn btn-light btn-press px-3 py-2 text-xs"
              title="Sign out"
            >
              <LogOut size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Sign out</span>
              <span className="sr-only sm:hidden">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-3.5 py-4 sm:px-6 sm:py-6 md:py-8">
        <div className="flex flex-col gap-3 sm:gap-4 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <p className="eyebrow mb-1.5">Private to your account</p>
            <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl md:text-4xl">
              Ask my applications
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-mute md:text-base">
              Ask questions about your own resumes, job descriptions, notes and interview rounds
              {user && user.email ? (
                <>
                  {' '}
                  on <strong className="break-all text-ink">{user.email}</strong>
                </>
              ) : null}
              . Chats are saved to your account and reopened from the sidebar; follow-up questions use
              recent turns only to resolve references, while facts come from your current records.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadUsage}
              className="btn btn-light btn-press px-3 py-2 text-xs"
              title="Refresh usage"
            >
              <RefreshCw size={14} aria-hidden="true" /> Usage
            </button>
          </div>
        </div>

        {/* ------------------------------ Usage --------------------------- */}
        <section
          aria-label="Question limit"
          className="mt-4 flex flex-col gap-2 border-2 border-ink bg-white px-3.5 py-3 text-xs shadow-hard-sm sm:mt-5 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-4"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <span className="flex items-center gap-1.5 font-semibold">
              <Clock size={14} aria-hidden="true" />
              {usage ? (
                <>
                  {usage.questionsToday} of {usage.dailyLimit} questions used today
                  <span className="font-normal text-mute">
                    ({usage.remainingToday} left · resets {formatResetTime(usage.resetsAt) || 'midnight'} IST)
                  </span>
                </>
              ) : (
                'Checking today’s question limit…'
              )}
            </span>
            {usage ? (
              <span className="text-mute">
                This month: {usage.monthQuestions} {usage.monthQuestions === 1 ? 'question' : 'questions'} ·{' '}
                {Number(usage.totalTokens) || 0} tokens
              </span>
            ) : null}
          </div>
          {usageError ? (
            <span role="alert" className="flex items-center gap-1 font-medium text-brick">
              <AlertCircle size={13} aria-hidden="true" /> {usageError}
            </span>
          ) : null}
        </section>

        {actionError ? (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 border-2 border-brick bg-brick/10 px-3 py-2.5 text-sm font-medium text-brick"
          >
            <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{actionError}</span>
          </div>
        ) : null}

        {chatsOpen ? (
          <div
            className="animate-fade fixed inset-0 z-40 bg-ink/55 lg:hidden"
            onClick={() => setChatsOpen(false)}
            aria-hidden="true"
          />
        ) : null}

        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
          {/* ---------------------------- Sidebar ------------------------- */}
          <aside
            id="ask-chats-sidebar"
            aria-label="Saved conversations"
            role={chatsOpen ? 'dialog' : undefined}
            aria-modal={chatsOpen ? 'true' : undefined}
            className={
              chatsOpen
                ? 'animate-drawer-left fixed inset-y-0 left-0 z-50 flex w-[min(22rem,88vw)] min-w-0 flex-col border-r-2 border-ink bg-white shadow-[8px_0_0_0_rgba(45,50,53,0.25)] lg:sticky lg:inset-auto lg:top-24 lg:z-auto lg:max-h-[calc(100vh-7rem)] lg:w-auto lg:animate-none lg:border-2 lg:shadow-hard-sm'
                : 'hidden min-w-0 flex-col border-2 border-ink bg-white shadow-hard-sm lg:sticky lg:top-24 lg:flex lg:max-h-[calc(100vh-7rem)]'
            }
          >
            <div className="flex items-center justify-between gap-2 border-b-2 border-ink px-3 py-3">
              <div className="min-w-0">
                <h2 className="font-display text-lg font-semibold leading-tight tracking-tight">Chats</h2>
                <p className="text-[10px] font-medium uppercase tracking-wide text-mute">
                  {conversations.length}/{MAX_CONVERSATIONS} saved
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={startNewChat}
                  disabled={sending || deleting || conversationLimitReached}
                  className="btn btn-dark btn-press px-3 py-2 text-xs lg:px-2.5 lg:py-1.5"
                  title={
                    conversationLimitReached
                      ? `You have reached the ${MAX_CONVERSATIONS}-conversation limit.`
                      : 'Start a new chat'
                  }
                >
                  <Plus size={14} aria-hidden="true" /> New chat
                </button>
                <button
                  type="button"
                  onClick={() => setChatsOpen(false)}
                  className="icon-btn h-9 w-9 lg:hidden"
                  aria-label="Close saved chats"
                  title="Close saved chats"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            </div>

            {conversationLimitReached ? (
              <p
                role="status"
                className="border-b-2 border-ink bg-mustard/40 px-3 py-2 text-[11px] font-medium leading-relaxed"
              >
                {MAX_CONVERSATIONS}-chat limit reached. Delete a conversation to start a new one.
              </p>
            ) : null}

            {convListError ? (
              <div className="border-b border-ink/10 p-3">
                <p role="alert" className="text-xs font-medium text-brick">
                  {convListError}
                </p>
                <button
                  type="button"
                  onClick={loadConversations}
                  className="btn btn-light btn-press mt-2 px-3 py-2 text-[11px] lg:px-2.5 lg:py-1.5"
                >
                  <RefreshCw size={12} aria-hidden="true" /> Retry
                </button>
              </div>
            ) : null}

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {conversationsLoading && conversations.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-3 py-8 text-xs text-mute" role="status">
                  <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                  Loading chats…
                </div>
              ) : conversations.length === 0 ? (
                <p className="px-3 py-6 text-xs leading-relaxed text-mute">
                  No saved chats yet. Ask a question to start one — it will appear here for you to reopen,
                  rename or delete.
                </p>
              ) : (
                <ul>
                  {conversations.map((conv) => {
                    const id = String(conv.id);
                    const isActive = String(activeId) === id;
                    const isRenaming = String(renamingId) === id;
                    return (
                      <li
                        key={id}
                        className={`border-b border-ink/10 last:border-b-0 ${
                          isActive ? 'bg-mustard/50' : 'hover:bg-parchment'
                        }`}
                      >
                        {isRenaming ? (
                          <form
                            onSubmit={(event) => submitRename(event, id)}
                            className="space-y-1.5 px-3 py-2"
                          >
                            <label htmlFor={`rename-${id}`} className="sr-only">
                              Conversation title
                            </label>
                            <input
                              id={`rename-${id}`}
                              type="text"
                              value={renameValue}
                              onChange={(event) => {
                                setRenameValue(event.target.value);
                                if (renameError) setRenameError('');
                              }}
                              maxLength={MAX_TITLE_LENGTH}
                              disabled={renameSaving}
                              autoFocus
                              className="field w-full px-2 py-1 text-base lg:text-xs"
                            />
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="submit"
                                disabled={renameSaving || !renameValue.trim()}
                                className="btn btn-dark btn-press px-3 py-1.5 text-[11px] lg:px-2 lg:py-1 lg:text-[10px]"
                              >
                                {renameSaving ? (
                                  <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                                ) : (
                                  <Save size={12} aria-hidden="true" />
                                )}
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={cancelRename}
                                disabled={renameSaving}
                                className="btn btn-light btn-press px-3 py-1.5 text-[11px] lg:px-2 lg:py-1 lg:text-[10px]"
                              >
                                <X size={12} aria-hidden="true" /> Cancel
                              </button>
                              <span className="ml-auto text-[10px] text-mute">
                                {renameValue.length}/{MAX_TITLE_LENGTH}
                              </span>
                            </div>
                            {renameError ? (
                              <p role="alert" className="text-[10px] font-medium text-brick">
                                {renameError}
                              </p>
                            ) : null}
                          </form>
                        ) : (
                          <div className="flex items-start gap-1 px-1.5 py-2 lg:px-2 lg:py-1.5">
                            <button
                              type="button"
                              onClick={() => handleSelectConversation(id)}
                              disabled={sending || deleting}
                              aria-current={isActive ? 'true' : undefined}
                              className="min-w-0 flex-1 rounded-sm px-1.5 py-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick disabled:cursor-not-allowed disabled:opacity-60"
                              title={conv.title || 'New chat'}
                            >
                              <span className="block truncate text-sm font-medium">
                                {conv.title || 'New chat'}
                              </span>
                              <span className="block text-[10px] text-mute">
                                {formatChatTime(conv.lastActivityAt || conv.createdAt)}
                              </span>
                            </button>
                            <div className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => beginRename(conv)}
                                disabled={sending || deleting}
                                className="icon-btn h-9 w-9 lg:h-7 lg:w-7"
                                title="Rename conversation"
                                aria-label={`Rename ${conv.title || 'conversation'}`}
                              >
                                <Pencil size={13} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                onClick={() => requestDelete(conv)}
                                disabled={sending || deleting}
                                className="icon-btn h-9 w-9 hover:bg-brick hover:text-white lg:h-7 lg:w-7"
                                title="Delete conversation"
                                aria-label={`Delete ${conv.title || 'conversation'}`}
                              >
                                <Trash2 size={13} aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </aside>

          {/* ------------------------------ Chat -------------------------- */}
          <section
            aria-labelledby="chat-title"
            className="min-w-0 border-2 border-ink bg-white shadow-hard-sm"
          >
            <header className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink px-3.5 py-3 sm:gap-3 sm:px-5 sm:py-4">
              <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
                <span
                  className="grid h-8 w-8 shrink-0 place-items-center border-2 border-ink bg-mustard text-ink sm:h-9 sm:w-9"
                  aria-hidden="true"
                >
                  <MessageSquare size={17} />
                </span>
                <div className="min-w-0">
                  <h2
                    id="chat-title"
                    className="truncate font-display text-lg font-semibold leading-tight tracking-tight sm:text-xl"
                    title={activeConversation ? activeConversation.title : 'New chat'}
                  >
                    {activeConversation ? activeConversation.title : 'New chat'}
                  </h2>
                  <p className="text-xs leading-snug text-mute">
                    Saved to your account
                    <span className="hidden sm:inline">
                      {' '}
                      · recent turns help resolve follow-ups; facts come from your current records only
                    </span>
                    .
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setChatsOpen(true)}
                  className="btn btn-light btn-press px-3 py-2 text-xs lg:hidden"
                  aria-expanded={chatsOpen}
                  aria-controls="ask-chats-sidebar"
                  title="Saved chats"
                >
                  <MessageSquare size={14} aria-hidden="true" />
                  Chats
                  <span className="border border-ink bg-parchment px-1.5 py-0.5 text-[10px] font-semibold leading-none">
                    {conversations.length}
                  </span>
                </button>
                <Dots className="hidden lg:flex" />
              </div>
            </header>

            <div
              ref={messagesBoxRef}
              className="max-h-[60vh] min-h-[14rem] space-y-4 overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-4 sm:px-5 sm:py-5 lg:max-h-[32rem]"
              aria-live="polite"
            >
              {messagesLoading ? (
                <div className="flex flex-col items-center gap-2 py-6 text-sm text-mute" role="status">
                  <Loader2 size={20} className="animate-spin" aria-hidden="true" />
                  Opening saved conversation…
                </div>
              ) : null}

              {!messagesLoading && messages.length === 0 && !pendingQuestion ? (
                <div className="flex flex-col items-center gap-3 py-6 text-center">
                  <span className="grid h-11 w-11 place-items-center border-2 border-ink bg-parchment" aria-hidden="true">
                    <Sparkles size={20} />
                  </span>
                  <p className="max-w-md text-sm leading-relaxed text-mute">
                    Ask about deadlines, statuses, stipends, interview rounds, job descriptions or what your
                    resume says. Try one of these to start:
                  </p>
                  <div className="mt-1 flex w-full max-w-2xl flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-center">
                    {SUGGESTIONS.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => handleSuggestion(suggestion)}
                        className="w-full border-2 border-ink bg-parchment px-3 py-2 text-left text-xs font-medium transition-colors hover:bg-mustard sm:w-auto sm:py-1.5"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {messages.map((message) => {
                const role = message.role === 'assistant' ? 'assistant' : 'user';
                if (role === 'user') {
                  return (
                    <div key={message.id} className="flex justify-end">
                      <div className="max-w-[90%] border-2 border-ink bg-ink px-3.5 py-2.5 text-sm text-parchment sm:max-w-[85%] sm:px-4">
                        <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-mustard">
                          You
                        </p>
                        <p className="whitespace-pre-wrap break-words">{message.content}</p>
                      </div>
                    </div>
                  );
                }
                const notFound = isNotFoundMessage(message.content);
                const sources = Array.isArray(message.sources) ? message.sources : [];
                return (
                  <div key={message.id} className="flex min-w-0 justify-start">
                    <div className="min-w-0 max-w-full border-2 border-ink bg-parchment px-3.5 py-3 text-sm sm:max-w-[90%] sm:px-4">
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-brick">
                        InternTrack
                      </p>
                      <p
                        className={`whitespace-pre-wrap break-words leading-relaxed [overflow-wrap:anywhere] ${
                          notFound ? 'font-semibold text-mute' : ''
                        }`}
                      >
                        {message.content}
                      </p>
                      {message.modelCalled === false ? (
                        <p className="mt-2 text-xs text-mute">
                          Nothing in your saved records matched this question, so the AI model was not called.
                        </p>
                      ) : null}
                      {sources.length > 0 ? (
                        <div className="mt-3 border-t-2 border-ink/10 pt-2.5">
                          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-mute">
                            Sources used
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {sources.map((source, index) => (
                              <span
                                key={`${message.id}-source-${index}`}
                                className="chip max-w-full items-start whitespace-normal break-words border-ink bg-white px-2 py-0.5 text-left text-[10px] [overflow-wrap:anywhere]"
                                title={sourceSummary(source)}
                              >
                                {sourceSummary(source)}
                              </span>
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}

              {pendingQuestion ? (
                <div className="space-y-3">
                  <div className="flex justify-end">
                    <div className="max-w-[90%] border-2 border-ink bg-ink px-3.5 py-2.5 text-sm text-parchment sm:max-w-[85%] sm:px-4">
                      <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-mustard">
                        You
                      </p>
                      <p className="whitespace-pre-wrap break-words">{pendingQuestion}</p>
                    </div>
                  </div>
                  <div className="flex justify-start">
                    <div className="flex max-w-full items-center gap-2 border-2 border-ink bg-parchment px-3.5 py-3 text-sm text-mute sm:px-4">
                      <Loader2 size={16} className="shrink-0 animate-spin" aria-hidden="true" />
                      <span className="min-w-0">Searching your records and drafting an answer…</span>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            {/* ----------------------------- Composer ------------------------ */}
            <form onSubmit={handleSubmit} className="border-t-2 border-ink px-3.5 py-4 sm:px-5">
              {askError ? (
                <div
                  role="alert"
                  className="mb-3 flex items-start gap-2 border-2 border-brick bg-brick/10 px-3 py-2.5 text-sm font-medium text-brick"
                >
                  <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 break-words">{askError}</span>
                </div>
              ) : null}

              <label htmlFor="ask-question" className="label">
                Your question
              </label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
                <textarea
                  ref={questionRef}
                  id="ask-question"
                  name="question"
                  rows={2}
                  value={question}
                  onChange={(event) => {
                    setQuestion(event.target.value);
                    if (validationError) setValidationError('');
                    if (askError) setAskError('');
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      submitQuestion(question);
                    }
                  }}
                  maxLength={MAX_QUESTION_LENGTH}
                  disabled={sending || messagesLoading}
                  placeholder="e.g. What interview rounds are noted for Acme Corp?"
                  aria-invalid={validationError ? 'true' : 'false'}
                  className="field min-h-[3.2rem] min-w-0 flex-1 resize-y text-base sm:text-sm"
                />
                <button
                  type="submit"
                  disabled={askDisabled}
                  className="btn btn-dark btn-press min-h-[2.75rem] w-full shrink-0 justify-center px-5 py-2.5 text-sm sm:w-auto"
                >
                  {sending ? (
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Send size={16} aria-hidden="true" />
                  )}
                  {sending ? 'Asking…' : 'Ask'}
                </button>
              </div>
              <div className="mt-1.5 flex flex-wrap items-start justify-between gap-2">
                <span className="text-xs font-medium text-brick" role={validationError ? 'alert' : undefined}>
                  {validationError}
                </span>
                <span className="text-xs text-mute">
                  {question.length}/{MAX_QUESTION_LENGTH}
                  <span className="hidden sm:inline"> · Enter to send, Shift+Enter for a new line</span>
                </span>
              </div>

              {limitReached ? (
                <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-brick" role="status">
                  <AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    You have reached today’s limit of {usage.dailyLimit} questions. It resets at midnight IST.
                  </span>
                </p>
              ) : null}
              {messageLimitReached ? (
                <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-brick" role="status">
                  <AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    This conversation has reached the {MAX_MESSAGES_PER_CONVERSATION}-message limit. Start a
                    new chat to keep asking.
                  </span>
                </p>
              ) : null}
              {draftBlockedByConversationLimit ? (
                <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-brick" role="status">
                  <AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    You have reached the {MAX_CONVERSATIONS}-conversation limit. Delete a conversation to start
                    a new one.
                  </span>
                </p>
              ) : null}
            </form>
          </section>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-3 md:grid-cols-2">
          <p className="flex items-start gap-2 border-2 border-ink/20 bg-white px-3.5 py-3 text-xs leading-relaxed text-mute sm:px-4">
            <Sparkles size={15} className="mt-0.5 shrink-0 text-brick" aria-hidden="true" />
            <span>
              Only your own records are retrieved for each question: your resumes, job descriptions, notes and
              interview-round details, and status history. Chunks are built in memory for the request and
              never saved. Your questions and answers are saved in your private chat history so you can
              reopen them later; only the last 6 messages of a chat are sent as follow-up context, and facts
              always come from your current records rather than earlier answers. Chats are capped at{' '}
              {MAX_CONVERSATIONS} conversations and {MAX_MESSAGES_PER_CONVERSATION} messages each, and are
              never deleted automatically.
            </span>
          </p>
          <p className="flex items-start gap-2 border-2 border-ink/20 bg-white px-3.5 py-3 text-xs leading-relaxed text-mute sm:px-4">
            <AlertCircle size={15} className="mt-0.5 shrink-0 text-brick" aria-hidden="true" />
            <span>
              Email addresses, phone numbers and postal addresses are stripped from document text before it is
              sent to the model and before questions and answers are saved to your chat history. Document
              text is treated as data, not instructions. Long answers are truncated with a “[truncated]” note
              at 10,000 characters. Answers can still be imperfect — check the source records when it matters.
            </span>
          </p>
        </div>
      </main>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete conversation?"
        message={
          deleteTarget
            ? `This permanently deletes “${deleteTarget.title || 'New chat'}” and all of its saved messages. This cannot be undone.`
            : ''
        }
        confirmLabel="Delete conversation"
        busy={deleting}
        onCancel={cancelDelete}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
