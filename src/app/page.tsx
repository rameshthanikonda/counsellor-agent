"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import RichAnswer from "@/components/RichAnswer";
import {
  ArrowUp,
  BarChart3,
  CalendarRange,
  Settings,
  Briefcase,
  GraduationCap,
  Check,
  Compass,
  Copy,
  FileText,
  Headphones,
  Image as ImageIcon,
  KeyRound,
  LogOut,
  Menu,
  Mic,
  MicOff,
  PanelLeftOpen,
  Paperclip,
  Play,
  FlaskConical,
  Loader2,
  Pause,
  Plug,
  Plus,
  Users,
  Sparkles,
  Square,
  SquarePen,
  User,
  Volume2,
  X,
  Sun,
  Moon,
  RotateCcw,
  AudioLines,
} from "lucide-react";
import { useTheme } from "@/lib/theme";
import { privateStore, setSignedIn } from "@/lib/private-storage";
import AssessmentResultCard from "@/components/AssessmentResultCard";
import OptionsTable from "@/components/OptionsTable";
import PsychometricCard from "@/components/PsychometricCard";
import ReportPreviewCard, { fetchReviewUpdate } from "@/components/ReportPreviewCard";
import NotificationCenter from "@/components/NotificationCenter";
import FollowUpsPanel from "@/components/FollowUpsPanel";
import { AutomationConfirm, DocumentFactsCard, OpenLinkCards, SourcesStrip } from "@/components/AnswerExtras";
import type { Automation } from "@/lib/automation-schedule";
import { deriveNotices, Notice } from "@/lib/notifications";
import RoadmapFlowchart from "@/components/RoadmapFlowchart";
import Sidebar, { SavedSession } from "@/components/Sidebar";
import { getBestHumanFemaleVoices } from "@/lib/voice-reader";
import { useVoiceReader } from "@/lib/use-voice-reader";
import VoiceMode from "@/components/VoiceMode";
import LiveAgent from "@/components/live/LiveAgent";
import { applyScreenSteps, captureScreen } from "@/lib/screen-context";
// Password reset is disabled for now (see src/components/ForgotPassword.tsx):
// import ForgotPassword from "@/components/ForgotPassword";
import { langInfo, phrase, type VoiceCommand, type VoiceLang } from "@/lib/voice-commands";
import { DEFAULT_VOICE, READER_SPEEDS, isReaderVoice } from "@/lib/voices";
import ActivityTrace, { ActivityStep } from "@/components/ActivityTrace";
import SettingsDialog, { SettingsTab } from "@/components/settings/SettingsDialog";
import { stages as journeyStages } from "@/lib/journey";
/** Starter-chip icons stay neutral; gold is reserved for key moments. */
const CHIP_TINTS = ["var(--color-zinc-400)", "var(--color-zinc-400)", "var(--color-zinc-400)", "var(--color-zinc-400)"];
type PluginKey = "webSearch" | "docAnalyzer" | "careerSkills" | "roadmapVisualizer" | "neuralVoice";
import ProgressDashboard from "@/components/dashboard/ProgressDashboard";
import ScenarioLab from "@/components/dashboard/ScenarioLab";
import {
  clearSessionsFromSupabase,
  deleteSessionFromSupabase,
  loadSessionsFromSupabase,
  saveSessionToSupabase,
} from "@/lib/supabase";
import {
  consumeFirebaseRedirectResult,
  isFirebaseConfigured,
  signInWithGooglePopup,
  signOutFirebase,
  subscribeFirebaseAuth,
} from "@/lib/firebase";
import { UiAction, ActionMilestone, AssessmentSubmission, ChatAttachment, ChatMessage, CounsellingReport, LearnerProfile, SessionState } from "@/lib/types";

const INITIAL_STATE: SessionState = {
  stage: "LEARNER",
  profile: {},
};

const getSessionsStorageKey = (userId?: string | null) =>
  `counsellor_sessions_${userId || "guest"}`;
const getActiveSessionStorageKey = (userId?: string | null) =>
  `counsellor_active_session_${userId || "guest"}`;
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

/** Presentation-only mapping from config icon names to icons (content itself comes from /api/config). */
const STARTER_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  graduation: GraduationCap,
  briefcase: Briefcase,
  compass: Compass,
  sparkles: Sparkles,
};

interface SpeechRecognitionResultEvent {
  results: { length: number; [index: number]: { isFinal: boolean; [index: number]: { transcript: string } } };
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function createSessionId() {
  return `session-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function createMessageMeta(prefix: "u" | "a") {
  const now = Date.now();
  return {
    id: `${prefix}-${now}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date(now).toISOString(),
  };
}

function deriveSessionTitle(msgs: ChatMessage[]): string {
  const firstUser = msgs.find((m) => m.role === "user");
  if (!firstUser) return "New Chat";
  const base =
    firstUser.content.trim() ||
    firstUser.attachments?.[0]?.name ||
    "Document Analysis";
  const cleaned = base.replace(/\s+/g, " ").trim();
  return cleaned.length > 34 ? `${cleaned.slice(0, 34)}…` : cleaned;
}

function sanitizeForStorage(msgs: ChatMessage[]): ChatMessage[] {
  return msgs.map((m) => {
    if (!m.attachments || m.attachments.length === 0) return m;
    return {
      ...m,
      attachments: m.attachments.map((a) => ({
        ...a,
        // Avoid blowing localStorage quota with multi-MB base64 payloads
        data: a.data.length > 100_000 ? "" : a.data,
      })),
    };
  });
}

function readFileAsAttachment(file: File): Promise<ChatAttachment> {
  return new Promise((resolve, reject) => {
    const lower = file.name.toLowerCase();
    const isPdf = file.type === "application/pdf" || lower.endsWith(".pdf");
    const isHeic = /\.(heic|heif)$/.test(lower) || /heic|heif/.test(file.type);
    const isImage = file.type.startsWith("image/") || isHeic;
    const isDocx = lower.endsWith(".docx") || file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const kind: ChatAttachment["kind"] = isPdf ? "pdf" : isImage ? "image" : isDocx ? "doc" : "text";
    const mimeType = isDocx
      ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      : isHeic
      ? (file.type || (lower.endsWith(".heif") ? "image/heif" : "image/heic"))
      : file.type || (isPdf ? "application/pdf" : isImage ? "image/png" : "text/plain");

    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));

    if (kind === "text") {
      reader.onload = () => {
        resolve({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          mimeType,
          size: file.size,
          data: String(reader.result || "").slice(0, 80_000),
          kind,
        });
      };
      reader.readAsText(file);
    } else {
      reader.onload = () => {
        const result = String(reader.result || "");
        const base64 = result.includes(",") ? result.split(",")[1] : result;
        resolve({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          mimeType,
          size: file.size,
          data: base64,
          kind,
        });
      };
      reader.readAsDataURL(file);
    }
  });
}

export default function CareerCounsellorPage() {
  const theme = useTheme();
  const [sessions, setSessions] = useState<SavedSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessionState, setSessionState] = useState<SessionState>(INITIAL_STATE);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [queuedPrompts, setQueuedPrompts] = useState<
    Array<{ id: string; content: string; attachments: ChatAttachment[] }>
  >([]);

  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [composerMenuOpen, setComposerMenuOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [isListening, setIsListening] = useState(false);
  /** Hands-free voice conversation (signed-in learners only). */
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [classicVoice, setClassicVoice] = useState(false);

  const [apiKey, setApiKey] = useState("");
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [tempKey, setTempKey] = useState("");
  const [activeModal, setActiveModal] = useState<
    "profile" | "plugins" | "progress" | "humanSupport" | "login" | "lab" | "settings" | "followups" | null
  >(null);
  const language = "English";
  const [voiceName, setVoiceName] = useState(DEFAULT_VOICE);
  const [voiceRate, setVoiceRate] = useState(1);
  const [greeting, setGreeting] = useState("Welcome");
  const [live, setLive] = useState<{ text: string; steps: ActivityStep[] } | null>(null);
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");
  const [appConfig, setAppConfig] = useState<{
    languages: string[];
    starters: { id: string; title: string; desc: string; icon: string; prompt: string }[];
    slashCommands: { cmd: string; desc: string }[];
  }>({ languages: ["English"], starters: [], slashCommands: [] });
  const [authUser, setAuthUser] = useState<{
    id: string;
    name: string;
    email?: string;
    role: "USER" | "COUNSELLOR" | "ADMIN";
    provider: string;
  } | null>(null);
  const authUserIdRef = useRef<string | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  // const [resetMode, setResetMode] = useState(false); // password reset disabled
  const [cookieConsentAccepted, setCookieConsentAccepted] = useState(true);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const [enabledPlugins, setEnabledPlugins] = useState<Record<string, boolean>>({
    webSearch: true,
    docAnalyzer: true,
    careerSkills: true,
    roadmapVisualizer: true,
    neuralVoice: true,
  });
  const [satisfactionScore, setSatisfactionScore] = useState<number | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  /** Free questions left for a guest (server-counted); null when signed in or not yet known. */
  const [guestRemaining, setGuestRemaining] = useState<number | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const composerMenuRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const sessionStateRef = useRef<SessionState>(INITIAL_STATE);
  const activeSessionIdRef = useRef<string>("");

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Links from other pages (e.g. the 404 page): ?open=journey or ?prompt=/assess
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const open = q.get("open");
    const prompt = q.get("prompt");
    if (!open && !prompt) return;
    window.history.replaceState(null, "", window.location.pathname);
    const t = setTimeout(() => {
      if (open === "journey") setActiveModal("progress");
      else if (open === "followups") setActiveModal("followups");
      if (prompt === "/assess") void sendMessageRef.current("/assess");
    }, 700);
    return () => clearTimeout(t);
  }, []);
  const sendMessageRef = useRef<(t?: string) => Promise<void>>(async () => {});
  const isLoadingRef = useRef(false);
  // The panel on screen, for "explain this" / "fill this in" (typed or spoken).
  const screenNameRef = useRef<string | null>(null);
  const runUiActionsRef = useRef<(actions: UiAction[]) => void>(() => {});
  useEffect(() => {
    isLoadingRef.current = isLoading;
  }, [isLoading]);

  useEffect(() => {
    sessionStateRef.current = sessionState;
  }, [sessionState]);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  // Pre-warm natural voices for SpeechSynthesis
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const warm = () => {
      getBestHumanFemaleVoices();
    };
    warm();
    window.speechSynthesis.onvoiceschanged = warm;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
    };
  }, []);

  // Time-of-day greeting (computed on the client to avoid hydration mismatch)
  useEffect(() => {
    const h = new Date().getHours();
    const part = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
    const first = (authUser?.name || sessionState.profile.name || "").split(" ")[0];
    queueMicrotask(() => setGreeting(first && first !== "Guest" ? `${part}, ${first}` : part));
  }, [authUser, sessionState.profile.name]);

  // Close user menu & notifications popover on outside click
  useEffect(() => {
    if (!userMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [userMenuOpen]);

  // Close + quick menu when clicking outside or pressing Escape
  useEffect(() => {
    if (!composerMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (composerMenuRef.current && !composerMenuRef.current.contains(e.target as Node)) {
        setComposerMenuOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setComposerMenuOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [composerMenuOpen]);

  // Hydrate API key, theme, and saved sessions (Supabase + localStorage fallback)
  useEffect(() => {
    let active = true;
    queueMicrotask(async () => {
      if (!active) return;
      document.documentElement.classList.add("dark");

      const savedKey = localStorage.getItem("gemini_api_key") || "";
      if (savedKey) {
        setApiKey(savedKey);
        setTempKey(savedKey);
      }
      try {
        const savedVoice = localStorage.getItem("cc_voice");
        if (isReaderVoice(savedVoice)) setVoiceName(savedVoice);
        const savedRate = Number(localStorage.getItem("cc_voice_rate"));
        if ((READER_SPEEDS as readonly number[]).includes(savedRate)) setVoiceRate(savedRate);
        if (localStorage.getItem("cc_memory") === "off") setMemoryEnabled(false);
      } catch {
        // Ignore
      }
      fetch("/api/config")
        .then((r) => r.json())
        .then((c) => active && setAppConfig({ languages: c.languages || ["English"], starters: c.starters || [], slashCommands: c.slashCommands || [] }))
        .catch(() => undefined);
      try {
        const savedPlugins = JSON.parse(localStorage.getItem("cc_plugins") || "null");
        if (savedPlugins && typeof savedPlugins === "object") {
          setEnabledPlugins((prev) => ({ ...prev, ...savedPlugins }));
        }
      } catch {
        // Ignore malformed plugin settings
      }

      // Check cookie consent & restore authenticated session (Firebase Google Redirect or cc_session cookie)
      const hasConsent = document.cookie.includes("cc_consent=accepted");
      setCookieConsentAccepted(hasConsent);

      let resolvedUserId: string | null = null;
      try {
        const fbResult = await consumeFirebaseRedirectResult();
        const fbUser = fbResult?.user;
        if (fbUser) {
          const syncRes = await fetch("/api/auth", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mode: "google", idToken: await fbUser.getIdToken() }),
          });
          if (syncRes.ok) {
            const syncJson = await syncRes.json();
            if (active && syncJson?.user) {
              resolvedUserId = syncJson.user.id;
              authUserIdRef.current = syncJson.user.id;
              setAuthUser(syncJson.user);
            }
          }
        }
      } catch (err: unknown) {
        if (active && err instanceof Error) {
          setAuthError(err.message);
        }
      }

      try {
        const authRes = await fetch("/api/auth");
        if (authRes.ok) {
          const authJson = await authRes.json();
          if (active && authJson?.user) {
            resolvedUserId = authJson.user.id;
            authUserIdRef.current = authJson.user.id;
            setAuthUser(authJson.user);
          }
        }
      } catch {
        // Ignore auth check errors
      }

      setSignedIn(Boolean(resolvedUserId));
      const sessionsKey = getSessionsStorageKey(resolvedUserId);
      const activeKey = getActiveSessionStorageKey(resolvedUserId);
      const savedActiveId = privateStore.get(activeKey) || "";
      let loadedSessions: SavedSession[] = [];

      try {
        const raw = privateStore.get(sessionsKey);
        if (raw) {
          const parsed = JSON.parse(raw) as SavedSession[];
          if (Array.isArray(parsed)) {
            loadedSessions = parsed;
            setSessions(parsed);
          }
        }
      } catch {
        // Ignore malformed local storage
      }

      if (resolvedUserId) {
        const cloudSessions = await loadSessionsFromSupabase();
        if (active && cloudSessions) {
          loadedSessions = cloudSessions;
          setSessions(cloudSessions);
          try {
            privateStore.set(sessionsKey, JSON.stringify(cloudSessions));
          } catch {
            // Ignore storage quota errors
          }
        }
      }

      if (!active) return;

      // Every visit opens on a new chat; earlier chats stay in the sidebar (Recent) to reopen.
      void savedActiveId;
      void loadedSessions;
      const freshId = createSessionId();
      activeSessionIdRef.current = freshId;
      setActiveSessionId(freshId);
    });
    return () => {
      active = false;
      recognitionRef.current?.stop();
    };
  }, []);

  // Stick to the newest message only while the learner is already at the bottom: scrolling up to read is never
  // fought by the auto-scroll (instant, not "smooth", which stutters on phones).
  const chatScrollRef = useRef<HTMLElement>(null);
  const atBottomRef = useRef(true);
  const onChatScroll = () => {
    const el = chatScrollRef.current;
    if (el) atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
  };
  const scrollToBottom = (force = false) => {
    const el = chatScrollRef.current;
    if (!el || (!force && !atBottomRef.current)) return;
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
      atBottomRef.current = true;
    });
  };
  useEffect(() => {
    scrollToBottom();
  }, [messages, isLoading, live?.text]);
  // Content that grows after rendering (lazy rows, images, charts, streamed text) keeps the newest message in view.
  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (atBottomRef.current) el.scrollTop = el.scrollHeight;
    });
    Array.from(el.children).forEach((c) => ro.observe(c));
    return () => ro.disconnect();
  }, []);

  const persistSessions = (next: SavedSession[]) => {
    setSessions(next);
    try {
      privateStore.set(getSessionsStorageKey(authUserIdRef.current), JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  };

  const syncCurrentSession = (nextMessages: ChatMessage[], nextState: SessionState) => {
    if (nextMessages.length === 0) return;
    const currentId = activeSessionIdRef.current || activeSessionId || createSessionId();
    if (!activeSessionIdRef.current) {
      activeSessionIdRef.current = currentId;
      setActiveSessionId(currentId);
    }
    try {
      privateStore.set(getActiveSessionStorageKey(authUserIdRef.current), currentId);
    } catch {
      // Ignore
    }

    const storableMessages = sanitizeForStorage(nextMessages);

    setSessions((prev) => {
      const existing = prev.find((s) => s.id === currentId);
      const updatedSession: SavedSession = {
        id: currentId,
        title: deriveSessionTitle(nextMessages),
        updatedAt: new Date().toISOString(),
        pinned: existing?.pinned ?? false,
        messages: storableMessages,
        sessionState: nextState,
      };
      const next = existing
        ? prev.map((s) => (s.id === currentId ? updatedSession : s))
        : [updatedSession, ...prev];
      try {
        privateStore.set(getSessionsStorageKey(authUserIdRef.current), JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      if (authUserIdRef.current) {
        void saveSessionToSupabase(updatedSession);
      }
      return next;
    });
  };

  const adjustTextarea = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorBanner(null);

    const nextAttachments: ChatAttachment[] = [];
    for (const file of Array.from(fileList)) {
      if (file.size > MAX_FILE_SIZE_BYTES) {
        setErrorBanner(`${file.name} exceeds the 10 MB limit.`);
        continue;
      }
      try {
        const att = await readFileAsAttachment(file);
        nextAttachments.push(att);
      } catch {
        setErrorBanner(`Could not read ${file.name}.`);
      }
    }

    if (nextAttachments.length > 0) {
      setAttachments((prev) => [...prev, ...nextAttachments].slice(0, 5));
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const voice = useVoiceReader({
    neural: enabledPlugins.neuralVoice !== false,
    voiceName,
    rate: voiceRate,
    onError: (msg) => setErrorBanner(msg),
  });
  const stopSpeaking = voice.stop;

  const toggleVoiceInput = () => {
    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore stop errors
      }
      setIsListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setErrorBanner("Voice input is not supported in this browser. Try Chrome or Edge.");
      return;
    }

    setErrorBanner(null);
    const recognition = new SpeechRec();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-IN";

    const baseInput = input.trim();
    recognition.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript;
      }
      const combined = baseInput ? `${baseInput} ${transcript}` : transcript;
      setInput(combined);
      requestAnimationFrame(adjustTextarea);
    };

    recognition.onerror = (event) => {
      if (event.error === "network") {
        setErrorBanner(
          "Voice dictation could not reach the browser speech service. You can type your message directly."
        );
      } else if (event.error === "not-allowed") {
        setErrorBanner(
          "Microphone access was denied. Please allow microphone permission in your browser."
        );
      } else if (event.error !== "aborted") {
        setErrorBanner(`Voice input error: ${event.error}`);
      }
      setIsListening(false);
    };

    recognition.onend = () => {
      setIsListening(false);
    };

    try {
      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
    } catch {
      setErrorBanner("Could not start microphone. Please allow microphone permission.");
      setIsListening(false);
    }
  };

  const handleNewChat = () => {
    stopSpeaking();
    const freshId = createSessionId();
    activeSessionIdRef.current = freshId;
    setActiveSessionId(freshId);
    messagesRef.current = [];
    setMessages([]);
    sessionStateRef.current = INITIAL_STATE;
    setSessionState(INITIAL_STATE);
    setSatisfactionScore(null);
    setAttachments([]);
    setQueuedPrompts([]);
    setErrorBanner(null);
    setInput("");
    try {
      privateStore.remove(getActiveSessionStorageKey(authUserIdRef.current));
    } catch {
      // Ignore
    }
    if (textareaRef.current) {
      textareaRef.current.value = "";
      textareaRef.current.style.height = "auto";
    }
    textareaRef.current?.focus();
  };

  const handleSelectSession = (id: string) => {
    stopSpeaking();
    atBottomRef.current = true; // open a chat at its newest message
    const target = sessions.find((s) => s.id === id);
    if (!target) return;
    activeSessionIdRef.current = target.id;
    setActiveSessionId(target.id);
    messagesRef.current = target.messages;
    setMessages(target.messages);
    sessionStateRef.current = target.sessionState;
    setSessionState(target.sessionState);
    setSatisfactionScore(target.sessionState.satisfactionScore ?? null);
    setAttachments([]);
    setErrorBanner(null);
    try {
      privateStore.set(getActiveSessionStorageKey(authUserIdRef.current), target.id);
    } catch {
      // Ignore
    }
  };

  const handlePinSession = (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const next = sessions.map((s) => {
      if (s.id !== id) return s;
      const updated = { ...s, pinned: !s.pinned };
      void saveSessionToSupabase(updated);
      return updated;
    });
    persistSessions(next);
  };

  const handleRenameSession = (id: string, newTitle: string) => {
    const cleaned = newTitle.trim().slice(0, 60);
    if (!cleaned) return;
    const next = sessions.map((s) => {
      if (s.id !== id) return s;
      const updated = { ...s, title: cleaned };
      void saveSessionToSupabase(updated);
      return updated;
    });
    persistSessions(next);
  };

  const handleDeleteSession = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = sessions.filter((s) => s.id !== id);
    persistSessions(next);
    void deleteSessionFromSupabase(id);
    if (id === activeSessionId) {
      handleNewChat();
    }
  };

  const handleClearAllSessions = () => {
    persistSessions([]);
    void clearSessionsFromSupabase();
    handleNewChat();
  };

  const handleCopyMessage = async (id: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const executeSend = async (
    content: string,
    pendingAttachments: ChatAttachment[],
    extra?: { assessmentSubmission?: AssessmentSubmission; voice?: boolean; language?: string; onDelta?: (text: string) => void }
  ) => {
    const userMeta = createMessageMeta("u");
    const userMsg: ChatMessage = {
      id: userMeta.id,
      role: "user",
      content: content,
      timestamp: userMeta.timestamp,
      attachments: pendingAttachments.length > 0 ? pendingAttachments : undefined,
    };

    const currentMessages = messagesRef.current;
    const currentState = sessionStateRef.current;
    const updatedMessages = [...currentMessages, userMsg];
    messagesRef.current = updatedMessages;
    setMessages(updatedMessages);
    scrollToBottom(true); // the learner just asked: always show their message and the answer
    syncCurrentSession(updatedMessages, currentState);

    setIsLoading(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    let timedOut = false;
    let liveFrame = 0;

    setLive({ text: "", steps: [] });
    // Send a compact history: the server only reads the last 40 messages, and old file bytes are never needed again.
    const lastUserIdx = updatedMessages.length - 1;
    const historyFor = (attempt: number) =>
      updatedMessages.slice(attempt >= 2 ? -12 : -60).map((m) => {
        const isLatest = m === updatedMessages[lastUserIdx];
        return {
          role: m.role,
          content: (m.content || "").slice(0, attempt >= 2 ? 4000 : 20000),
          attachments: isLatest || attempt < 2 ? m.attachments : undefined,
        };
      });
    /** Transient failures (network, rate limit, server hiccup, cut stream) are retried quietly. */
    class Retryable extends Error {
      constructor(message: string, public waitMs = 0) {
        super(message);
      }
    }
    const MAX_ATTEMPTS = 3;
    let steps: ActivityStep[] = [];
    let text = "";
    try {
      let data: Record<string, unknown> | null = null;
      for (let attempt = 1; attempt <= MAX_ATTEMPTS && !data; attempt++) {
        if (attempt > 1) {
          steps = [...steps.filter((x) => x.id !== "reconnect"), { id: "reconnect", label: "Reconnecting to the counsellor…", status: "start" }];
          text = "";
          setLive({ text, steps });
        }
        // Each attempt gets its own time limit; the Stop button still cancels everything.
        const attemptCtl = new AbortController();
        const onStop = () => attemptCtl.abort();
        controller.signal.addEventListener("abort", onStop);
        const timeoutId = setTimeout(() => {
          timedOut = true;
          attemptCtl.abort();
        }, 75000);
        try {
          const res = await fetch("/api/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
            signal: attemptCtl.signal,
            body: JSON.stringify({
              sessionId: (activeSessionIdRef.current || activeSessionId || "default").slice(0, 80),
              messages: historyFor(attempt),
              sessionState: currentState,
              apiKey: apiKey || undefined,
              enabledPlugins,
              language: extra?.language || language,
              voice: extra?.voice || undefined,
              screen: captureScreen(screenNameRef.current) || undefined,
              memoryEnabled,
              assessmentSubmission: extra?.assessmentSubmission,
              stream: true,
              tzOffset: Math.round(new Date().getTimezoneOffset()),
            }),
          });

          if (!res.ok || !res.body) {
            const body = await res.json().catch(() => ({}));
            const wait = Number(String(body.message || "").match(/wait (\d+)s/)?.[1] || 0) * 1000;
            throw new Retryable(body.message || `HTTP ${res.status}`, res.status === 429 ? Math.min(wait || 5000, 20000) : 1500 * attempt);
          }

          // Read the Server-Sent Events stream: step (activity), delta (tokens), replace (verified answer), final, error.
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          let failure: string | null = null;
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let idx: number;
            while ((idx = buffer.indexOf("\n\n")) >= 0) {
              const block = buffer.slice(0, idx);
              buffer = buffer.slice(idx + 2);
              const event = block.match(/^event: (.+)$/m)?.[1];
              const raw = block.match(/^data: (.+)$/m)?.[1];
              if (!event || !raw) continue;
              let payload: Record<string, unknown>;
              try {
                payload = JSON.parse(raw);
              } catch {
                continue; // a garbled chunk never breaks the answer
              }
              if (event === "step") {
                const i = steps.findIndex((x) => x.id === payload.id);
                const st: ActivityStep = { id: String(payload.id), label: String(payload.label), status: payload.status as ActivityStep["status"], ms: payload.ms as number };
                steps = i >= 0 ? steps.map((x, j) => (j === i ? st : x)) : [...steps, st];
              } else if (event === "delta") text += String(payload.text ?? "");
              else if (event === "replace") text = String(payload.text ?? "");
              else if (event === "final") data = payload;
              else if (event === "error") failure = String(payload.message || "error");
              // One screen update per frame, however fast words arrive (smooth on phones).
              if (!liveFrame) {
                liveFrame = requestAnimationFrame(() => {
                  liveFrame = 0;
                  setLive({ text, steps });
                });
              }
              if (event === "delta" || event === "replace") extra?.onDelta?.(text);
            }
          }
          if (!data) throw new Retryable(failure || "stream interrupted", 1500 * attempt);
        } catch (err) {
          if (controller.signal.aborted) throw err; // the learner pressed Stop
          if (attempt >= MAX_ATTEMPTS) throw err;
          const wait = err instanceof Retryable ? err.waitMs : 1500 * attempt;
          console.warn(`[chat] attempt ${attempt} failed (${err instanceof Error ? err.message : err}); retrying`);
          timedOut = false;
          await new Promise((r) => setTimeout(r, wait));
        } finally {
          clearTimeout(timeoutId);
          controller.signal.removeEventListener("abort", onStop);
        }
      }
      if (!data) throw new Error("no answer");

      setGuestRemaining(typeof data.guestRemaining === "number" ? data.guestRemaining : null);
      if (data.loginRequired) setActiveModal("login");
      const nextState: SessionState = (data.sessionState as SessionState) || currentState;
      sessionStateRef.current = nextState;
      setSessionState(nextState);

      const assistantMeta = createMessageMeta("a");
      const assistantMsg: ChatMessage = {
        id: assistantMeta.id,
        role: "assistant",
        content: String(data.reply || text),
        timestamp: assistantMeta.timestamp,
        toolUsed: data.toolsUsed as string[],
        showPsychometricWidget: Boolean(data.showPsychometricWidget),
        shortlistedPreview: data.shortlistedPreview as ChatMessage["shortlistedPreview"],
        comparisonData: data.comparisonData as ChatMessage["comparisonData"],
        assessmentResult: data.assessmentResult as ChatMessage["assessmentResult"],
        offline: Boolean(data.offline),
        actionPlanData: data.actionPlanData as ChatMessage["actionPlanData"],
        planMeta: data.planMeta as ChatMessage["planMeta"],
        reportData: data.reportData as ChatMessage["reportData"],
        activity: data.activity as ChatMessage["activity"],
        durationMs: data.durationMs as number,
        memoriesSaved: data.memoriesSaved as string[] | undefined,
        sources: data.sources as ChatMessage["sources"],
        openLinks: data.openLinks as ChatMessage["openLinks"],
        automationCard: data.automationCard as ChatMessage["automationCard"],
        documentFacts: data.documentFacts as ChatMessage["documentFacts"],
      };

      const finalMessages = [...updatedMessages, assistantMsg];
      messagesRef.current = finalMessages;
      setMessages(finalMessages);
      syncCurrentSession(finalMessages, nextState);
      // The counsellor asked to change something on screen (control_app tool).
      if (Array.isArray(data.uiActions) && data.uiActions.length) runUiActionsRef.current(data.uiActions as UiAction[]);
    } catch {
      if (controller.signal.aborted && !timedOut) {
        if (!extra?.voice) setErrorBanner("Stopped. You can ask again any time.");
      } else {
        // Every retry failed (offline, or the server is down): answer in the chat instead of a red error.
        const meta = createMessageMeta("a");
        const fallback: ChatMessage = {
          id: meta.id,
          role: "assistant",
          content:
            (text.trim() ? text.trim() + "\n\n---\n\n" : "") +
            "I couldn't reach the counsellor service just now — this is usually a brief connection drop. Your message and progress are saved. Press **Retry** below or send it again in a moment.",
          timestamp: meta.timestamp,
          offline: true,
        };
        const finalMessages = [...updatedMessages, fallback];
        messagesRef.current = finalMessages;
        setMessages(finalMessages);
        syncCurrentSession(finalMessages, currentState);
      }
    } finally {
      if (liveFrame) cancelAnimationFrame(liveFrame);
      abortControllerRef.current = null;
      setLive(null);
      setIsLoading(false);
    }
  };

  /** Re-ask the last question (after a Limited-mode or connection-fallback answer). */
  const retryLast = () => {
    if (isLoading) return;
    const all = messagesRef.current;
    let u = all.length - 1;
    while (u >= 0 && all[u].role !== "user") u--;
    if (u < 0) return;
    const q = all[u];
    messagesRef.current = all.slice(0, u);
    setMessages(messagesRef.current);
    setErrorBanner(null);
    void executeSend(q.content, q.attachments || []);
  };

  const stopGenerating = () => {
    abortControllerRef.current?.abort();
  };

  const submitAssessment = (submission: AssessmentSubmission) => {
    if (isLoading) return;
    setErrorBanner(null);
    void executeSend("I've completed the career assessment.", [], { assessmentSubmission: submission });
  };

  /** Apply a counsellor review update (status, notes, approved summary) to the session and its messages. */
  const handleReportUpdated = (updated: CounsellingReport) => {
    const nextState: SessionState =
      sessionStateRef.current.report?.reportId === updated.reportId
        ? { ...sessionStateRef.current, report: updated }
        : sessionStateRef.current;
    const nextMessages = messagesRef.current.map((m) =>
      m.reportData?.reportId === updated.reportId ? { ...m, reportData: updated } : m
    );
    sessionStateRef.current = nextState;
    setSessionState(nextState);
    messagesRef.current = nextMessages;
    setMessages(nextMessages);
    syncCurrentSession(nextMessages, nextState);
  };

  // Follow-ups: the learner's scheduled check-ins. Due runs execute whenever the app is open (and hourly via cron).
  const [automations, setAutomations] = useState<Automation[]>([]);
  const automationsRef = useRef<Automation[]>([]);
  useEffect(() => {
    automationsRef.current = automations;
  }, [automations]);
  useEffect(() => {
    let alive = true;
    fetch("/api/automations")
      .then((r) => r.json())
      .then((d) => alive && Array.isArray(d.automations) && setAutomations(d.automations))
      .catch(() => undefined);
    const tick = async () => {
      const now = new Date().toISOString();
      if (!automationsRef.current.some((a) => a.enabled && a.nextRunAt && a.nextRunAt <= now)) return;
      try {
        const res = await fetch("/api/automations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "due", sessionState: sessionStateRef.current }),
        });
        const d = await res.json();
        if (alive && Array.isArray(d.automations)) setAutomations(d.automations);
      } catch {
        // offline; next tick
      }
    };
    const t = setInterval(() => void tick(), 60_000);
    const first = setTimeout(() => void tick(), 4000);
    return () => {
      alive = false;
      clearInterval(t);
      clearTimeout(first);
    };
  }, [authUser?.id]);

  /** Bring a follow-up result into the current conversation so the learner can follow up. */
  const continueAutomation = (a: Automation, text: string) => {
    const msg: ChatMessage = {
      id: `auto-${a.id}-${Date.now()}`,
      role: "assistant",
      content: `**Follow-up · ${a.title}**\n\n${text}`,
      timestamp: new Date().toISOString(),
    } as ChatMessage;
    const next = [...messagesRef.current, msg];
    messagesRef.current = next;
    setMessages(next);
    syncCurrentSession(next, sessionStateRef.current);
    requestAnimationFrame(() => document.querySelector("main")?.scrollTo({ top: 1e9, behavior: "smooth" }));
  };

  // Notifications derived from the learner's live state (exam countdowns, quarter deadlines, counsellor decisions).
  // Clock lives on the client only (dates must not be read during prerender); refreshed hourly so countdowns stay current.
  const [noticeClock, setNoticeClock] = useState<number | null>(null);
  useEffect(() => {
    setNoticeClock(Date.now());
    const t = setInterval(() => setNoticeClock(Date.now()), 3_600_000);
    return () => clearInterval(t);
  }, []);
  const notices = useMemo(() => (noticeClock ? deriveNotices(sessionState, new Date(noticeClock), automations) : []), [sessionState, noticeClock, automations]);
  const handleNoticeAction = (n: Notice) => {
    if (!n.action) return;
    if (n.action.fill) {
      setInput(n.action.prompt);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    } else void sendMessage(n.action.prompt);
  };
  const handleNoticeOpen = (target: NonNullable<Notice["open"]>) => {
    if (target === "journey") return setActiveModal("progress");
    if (target === "followups") return setActiveModal("followups");
    const cards = document.querySelectorAll("[data-report-card]");
    cards[cards.length - 1]?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  // While a report is with the counsellor, check for their decision in the background.
  const pendingReport = sessionState.report?.reviewStatus === "PENDING_REVIEW" ? sessionState.report : null;
  useEffect(() => {
    if (!pendingReport) return;
    let alive = true;
    const tick = async () => {
      try {
        const updated = await fetchReviewUpdate(pendingReport);
        if (alive && updated && updated.reviewStatus !== "PENDING_REVIEW") handleReportUpdated(updated);
      } catch {
        // offline; try again next tick
      }
    };
    const t = setInterval(() => void tick(), 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingReport?.reportId]);

  const handleRateSatisfaction = (score: number, comment?: string) => {
    setSatisfactionScore(score);
    const nextState = { ...sessionStateRef.current, satisfactionScore: score };
    sessionStateRef.current = nextState;
    setSessionState(nextState);
    if (messagesRef.current.length > 0) syncCurrentSession(messagesRef.current, nextState);
    void fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: activeSessionIdRef.current || "default", score, comment }),
    }).catch(() => {});
  };

  // Automatically process queued prompts as soon as current response finishes
  useEffect(() => {
    if (isLoading || queuedPrompts.length === 0) return;
    const [nextItem, ...rest] = queuedPrompts;
    queueMicrotask(() => {
      setQueuedPrompts(rest);
      void executeSend(nextItem.content, nextItem.attachments);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, queuedPrompts]);

  const sendMessage = async (textToSend?: string) => {
    const raw = textToSend ?? input ?? textareaRef.current?.value ?? "";
    const content = raw.trim();
    const pendingAttachments = textToSend ? [] : attachments;

    if (!content && pendingAttachments.length === 0) return;

    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore
      }
      setIsListening(false);
    }

    setErrorBanner(null);
    setComposerMenuOpen(false);

    if (!textToSend) {
      setInput("");
      setAttachments([]);
      if (textareaRef.current) {
        textareaRef.current.value = "";
        textareaRef.current.style.height = "auto";
      }
    }

    // Queue the prompt if a response is currently in progress
    if (isLoading) {
      const meta = createMessageMeta("u");
      setQueuedPrompts((prev) => [
        ...prev,
        {
          id: meta.id,
          content: content || "Please analyze the attached file(s) and guide me.",
          attachments: pendingAttachments,
        },
      ]);
      return;
    }

    await executeSend(content, pendingAttachments);
  };

  useEffect(() => {
    sendMessageRef.current = sendMessage;
  });

  const saveApiKey = () => {
    const cleaned = tempKey.trim();
    setApiKey(cleaned);
    if (cleaned) {
      localStorage.setItem("gemini_api_key", cleaned);
    } else {
      localStorage.removeItem("gemini_api_key");
    }
    setShowKeyModal(false);
    setErrorBanner(null);
  };

  const togglePlugin = (key: PluginKey, next: boolean) => {
    setEnabledPlugins((prev) => {
      const updated = { ...prev, [key]: next };
      try {
        localStorage.setItem("cc_plugins", JSON.stringify(updated));
      } catch {
        // Ignore storage errors
      }
      return updated;
    });
    if (key === "neuralVoice") voice.stop();
  };

  const saveVoicePref = (key: "cc_voice" | "cc_voice_rate", value: string) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Ignore storage errors
    }
  };

  /** Tick or untick a task in the active 12-month plan (persisted with the session). */
  const handleToggleTask = (quarter: ActionMilestone["quarter"], taskIndex: number) => {
    const plan = sessionStateRef.current.actionPlan;
    if (!plan) return;
    const nextPlan = plan.map((m) => {
      if (m.quarter !== quarter) return m;
      const done = new Set(m.tasksDone || []);
      if (done.has(taskIndex)) done.delete(taskIndex);
      else done.add(taskIndex);
      const tasksDone = Array.from(done).sort((a, b) => a - b);
      const status: ActionMilestone["status"] =
        tasksDone.length === m.tasks.length ? "done" : tasksDone.length > 0 ? "in_progress" : m.status === "blocked" ? "blocked" : "not_started";
      return { ...m, tasksDone, status };
    });
    const nextState = { ...sessionStateRef.current, actionPlan: nextPlan };
    sessionStateRef.current = nextState;
    setSessionState(nextState);
    syncCurrentSession(messagesRef.current, nextState);
  };

  const handleApplyScenario = (profile: LearnerProfile, summary: string) => {
    const nextState = { ...sessionStateRef.current, profile };
    sessionStateRef.current = nextState;
    setSessionState(nextState);
    setActiveModal(null);
    void sendMessage(`I explored a scenario in the Scenario Lab (${summary}). Re-rank my options for this profile and tell me what changed and why.`);
  };

  /** Send a full prompt, or prefill the composer when the prompt ends with a space (needs the learner's input). */
  const promptOrPrefill = (prompt: string) => {
    setActiveModal(null);
    if (!prompt || prompt.endsWith(" ")) {
      setInput(prompt);
      requestAnimationFrame(() => {
        textareaRef.current?.focus();
        adjustTextarea();
      });
    } else {
      void sendMessage(prompt);
    }
  };

  const acceptCookies = () => {
    document.cookie = "cc_consent=accepted; path=/; max-age=31536000; SameSite=Lax";
    setCookieConsentAccepted(true);
  };

  const handleGoogleOAuth = async () => {
    setAuthError(null);
    setAuthLoading(true);

    if (!isFirebaseConfigured()) {
      setAuthLoading(false);
      setAuthError(
        "Firebase Google Sign-In is not configured yet. Add NEXT_PUBLIC_FIREBASE_API_KEY and NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN to .env.local and restart the server."
      );
      return;
    }

    try {
      const fbResult = await signInWithGooglePopup();
      if (fbResult?.user) {
        await handleAuthSubmit("google", { idToken: await fbResult.user.getIdToken() });
      }
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : "Firebase Google sign-in failed.");
    } finally {
      setAuthLoading(false);
    }
  };

  const switchUserWorkspace = async (userId: string | null) => {
    authUserIdRef.current = userId;
    setSignedIn(Boolean(userId));
    if (userId) setGuestRemaining(null);
    const sessionsKey = getSessionsStorageKey(userId);
    let nextSessions: SavedSession[] = [];

    try {
      const raw = privateStore.get(sessionsKey);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedSession[];
        if (Array.isArray(parsed)) nextSessions = parsed;
      }
    } catch {
      // Ignore malformed localStorage
    }

    if (userId) {
      const cloudSessions = await loadSessionsFromSupabase();
      if (cloudSessions) {
        nextSessions = cloudSessions;
        try {
          privateStore.set(sessionsKey, JSON.stringify(cloudSessions));
        } catch {
          // Ignore quota errors
        }
      }
    }

    setSessions(nextSessions);
    // signing in also starts on a new chat; earlier chats are listed in the sidebar
    {
      const freshId = createSessionId();
      activeSessionIdRef.current = freshId;
      setActiveSessionId(freshId);
      messagesRef.current = [];
      setMessages([]);
      const emptyState: SessionState = { stage: "LEARNER", profile: {} };
      sessionStateRef.current = emptyState;
      setSessionState(emptyState);
    }
  };

  // Keep React authUser synced with Firebase Auth across popups, redirects, and reloads
  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeFirebaseAuth(async (fbUser) => {
      if (!active || !fbUser) return;
      if (authUserIdRef.current) return;
      try {
        const syncRes = await fetch("/api/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: "google", idToken: await fbUser.getIdToken() }),
        });
        if (syncRes.ok) {
          const syncJson = await syncRes.json();
          if (active && syncJson?.user) {
            setAuthUser(syncJson.user);
            await switchUserWorkspace(syncJson.user.id);
          }
        }
      } catch {
        // Ignore background sync errors
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const handleAuthSubmit = async (mode: "credentials" | "google", override?: { idToken?: string }) => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "credentials"
            ? { mode: "credentials", email: loginEmail, password: loginPassword }
            : { mode: "google", idToken: override?.idToken }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.message || "Sign in failed.");
        return;
      }
      setAuthUser(data.user);
      setLoginPassword("");
      setActiveModal(null);
      await switchUserWorkspace(data.user?.id || null);
    } catch {
      setAuthError("Network error while signing in.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await signOutFirebase().catch(() => {});
    await fetch("/api/auth", { method: "DELETE" });
    setAuthUser(null);
    setUserMenuOpen(false);
    await switchUserWorkspace(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      sendMessage();
    }
  };

  const canSend = Boolean(input.trim()) || attachments.length > 0;
  const isSignedInUser = Boolean(authUser && authUser.provider !== "guest");

  const openVoiceMode = () => {
    if (!isSignedInUser) {
      setErrorBanner("Voice mode is available after you log in.");
      setActiveModal("login");
      return;
    }
    stopSpeaking();
    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
    }
    setComposerMenuOpen(false);
    setErrorBanner(null);
    setVoiceOpen(true);
  };

  // Logging out ends a voice conversation; logging in clears the "log in to use voice" notice.
  useEffect(() => {
    if (!isSignedInUser) {
      setVoiceOpen(false);
      setClassicVoice(false);
    }
    else setErrorBanner((prev) => (prev?.startsWith("Voice mode") ? null : prev));
  }, [isSignedInUser]);

  /** A spoken question: one chat turn (short spoken-style answer, in the voice language). */
  const askByVoice = async (
    text: string,
    lang: VoiceLang,
    onPartial?: (text: string) => void
  ): Promise<{ text: string | null; links?: ChatMessage["openLinks"] }> => {
    // If the learner talked over the previous answer, it is being cancelled: give it a moment to stop.
    for (let i = 0; i < 15 && isLoadingRef.current; i++) await new Promise((r) => setTimeout(r, 200));
    if (isLoadingRef.current) return { text: phrase("busy", lang) };
    const before = messagesRef.current.length;
    await executeSend(text, [], { voice: true, language: langInfo(lang).chatLanguage, onDelta: onPartial });
    const added = messagesRef.current.slice(before);
    const answer = [...added].reverse().find((m) => m.role === "assistant");
    return { text: answer?.content?.trim() || null, links: answer?.openLinks };
  };

  /** Carries out what the counsellor did with control_app (websites are opened from the link card / voice). */
  const runUiActions = (actions: UiAction[]) => {
    for (const a of actions.slice(0, 4)) {
      if (a.action === "open_panel" && a.panel === "settings" && a.tab) {
        setMobileSidebarOpen(false);
        setSettingsTab(a.tab);
        setActiveModal("settings");
      } else if (a.action === "open_panel" && a.panel) runVoiceCommand({ type: "open", panel: a.panel }, "en");
      else if (a.action === "close_panel") setActiveModal(null);
      else if (a.action === "theme" && a.theme) theme.setTheme(a.theme);
      else if (a.action === "sidebar") runVoiceCommand({ type: "sidebar", open: a.open !== false }, "en");
      else if (a.action === "scroll") runVoiceCommand({ type: "scroll", to: a.to === "top" ? "top" : "bottom" }, "en");
      else if (a.action === "new_chat") setTimeout(() => handleNewChat(), 1200);
      else if (a.action === "start_assessment") setTimeout(() => void sendMessage("/assess"), 300);
      else if (a.action === "fill" && a.steps?.length) void applyScreenSteps(a.steps);
    }
  };
  useEffect(() => {
    runUiActionsRef.current = runUiActions;
  });
  // Warm the browser cache with the voice presenter (model + textures) once someone is signed in, so the call
  // screen shows a live face immediately instead of loading it when Voice is pressed.
  useEffect(() => {
    if (!isSignedInUser) return;
    const id = setTimeout(() => {
      for (const g of ["female", "male"])
        for (const f of ["poster.jpg", "poster-face.jpg", "model.fbx", "head.jpg", "head_n.jpg", "body.jpg", "body_n.jpg", "opacity.png"])
          void fetch(`/live/avatars/${g}/${f}`, { priority: "low" } as RequestInit).catch(() => undefined);
      void import("@/components/live/RealAvatar");
    }, 2500);
    return () => clearTimeout(id);
  }, [isSignedInUser]);
  // Live voice reads the learner's state / screen and drives the app through these stable callbacks.
  const getLiveSessionState = useCallback(() => sessionStateRef.current, []);
  const getLiveScreenName = useCallback(() => screenNameRef.current, []);
  const getLiveScreen = useCallback(() => captureScreen(screenNameRef.current), []);
  const runLiveUiActions = useCallback((actions: UiAction[]) => runUiActionsRef.current(actions), []);
  // When a voice conversation ends, its transcript becomes part of this chat (like ChatGPT voice).
  const addVoiceTranscriptRef = useRef<(turns: { id: string; role: "user" | "assistant"; text: string; at: number }[]) => void>(() => undefined);
  useEffect(() => {
    addVoiceTranscriptRef.current = (turns) => {
      const have = new Set(messagesRef.current.map((m) => m.id));
      const added: ChatMessage[] = turns
        .filter((t) => t.text.trim() && !have.has(`voice-${t.id}`))
        .map((t) => ({ id: `voice-${t.id}`, role: t.role, content: t.text.trim(), timestamp: new Date(t.at).toISOString(), voice: true }));
      if (!added.length) return;
      const next = [...messagesRef.current, ...added];
      messagesRef.current = next;
      setMessages(next);
      syncCurrentSession(next, sessionStateRef.current);
    };
  });
  const addLiveTranscript = useCallback((turns: { id: string; role: "user" | "assistant"; text: string; at: number }[]) => addVoiceTranscriptRef.current(turns), []);
  // A detailed written answer from the voice conversation (plan, comparison, maths, code) shows up in the chat now.
  const addLiveWritten = useCallback((question: string, markdown: string) => {
    const msg: ChatMessage = {
      id: `voice-written-${Date.now()}`,
      role: "assistant",
      content: `${question ? `**${question.replace(/\*/g, "")}**\n\n` : ""}${markdown}`,
      timestamp: new Date().toISOString(),
      voice: true,
    };
    const next = [...messagesRef.current, msg];
    messagesRef.current = next;
    setMessages(next);
    syncCurrentSession(next, sessionStateRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const names: Record<string, string> = {
      progress: "Journey",
      lab: "Scenario Lab",
      followups: "Follow-ups",
      humanSupport: "Human counsellor review",
      plugins: "Plugins",
      profile: "Profile",
      settings: `Settings (${settingsTab} tab)`,
    };
    screenNameRef.current = activeModal && activeModal !== "login" ? names[activeModal] || activeModal : null;
  }, [activeModal, settingsTab]);

  /** Waits for the counsellor's reply after message number `before` (e.g. once the assessment is submitted). */
  const waitForVoiceReply = async (before: number): Promise<string | null> => {
    const until = Date.now() + 150_000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 400));
      const added = messagesRef.current.slice(before);
      const answer = [...added].reverse().find((m) => m.role === "assistant");
      if (answer && !isLoadingRef.current) return answer.content?.trim() || null;
    }
    return null;
  };

  /** A spoken website command; returns the short confirmation the voice says (in the voice language). */
  const runVoiceCommand = (cmd: VoiceCommand, lang: VoiceLang): string => {
    const P = (k: Parameters<typeof phrase>[0], vars?: Record<string, string>) => phrase(k, lang, vars, Math.random());
    const openPanel = (fn: () => void, said: string) => {
      setMobileSidebarOpen(false);
      fn();
      return said;
    };
    switch (cmd.type) {
      case "newChat":
        setActiveModal(null);
        handleNewChat();
        return P("newChat");
      case "open":
        switch (cmd.panel) {
          case "journey":
            return openPanel(() => setActiveModal("progress"), P("journey"));
          case "followups":
            return openPanel(() => setActiveModal("followups"), P("followups"));
          case "lab":
            return openPanel(() => setActiveModal("lab"), P("lab"));
          case "humanSupport":
            return openPanel(() => setActiveModal("humanSupport"), P("human"));
          case "settings":
            return openPanel(() => {
              setSettingsTab("general");
              setActiveModal("settings");
            }, P("settings"));
          case "profile":
            return openPanel(() => {
              setSettingsTab("personalization");
              setActiveModal("settings");
            }, P("profile"));
          case "plugins":
            return openPanel(() => {
              setSettingsTab("connectors");
              setActiveModal("settings");
            }, P("plugins"));
        }
        return P("ok");
      case "roadmap":
        setActiveModal(null);
        if (isLoadingRef.current) return P("busy");
        void executeSend("/roadmap", [], { language: langInfo(lang).chatLanguage });
        return P("roadmap");
      case "report":
        setActiveModal(null);
        if (isLoadingRef.current) return P("busy");
        void executeSend("/report", [], { language: langInfo(lang).chatLanguage });
        return P("report");
      case "theme":
        theme.setTheme(cmd.mode);
        return P(cmd.mode === "light" ? "light" : "dark");
      case "sidebar": {
        const mobile = typeof window !== "undefined" && window.innerWidth < 768;
        if (mobile) setMobileSidebarOpen(cmd.open);
        else setDesktopSidebarOpen(cmd.open);
        return P(cmd.open ? "sidebarOpen" : "sidebarClose");
      }
      case "scroll": {
        const el = document.querySelector<HTMLElement>("[data-chat-scroll]");
        if (!el) return P("nothingToScroll");
        if (cmd.to === "top") el.scrollTo({ top: 0, behavior: "smooth" });
        else if (cmd.to === "bottom") el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
        else el.scrollBy({ top: (cmd.to === "up" ? -1 : 1) * el.clientHeight * 0.7, behavior: "smooth" });
        return P(cmd.to === "top" || cmd.to === "up" ? "scrollUp" : "scrollDown");
      }
      case "previousChat": {
        const prev = [...sessions]
          .filter((x) => x.id !== activeSessionIdRef.current && x.messages.length > 0)
          .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))[0];
        if (!prev) return P("noPrevious");
        setActiveModal(null);
        handleSelectSession(prev.id);
        return P("previousChat", { title: prev.title });
      }
      case "close":
        if (!activeModal && !mobileSidebarOpen && !composerMenuOpen) return P("nothingOpen");
        setActiveModal(null);
        setMobileSidebarOpen(false);
        setComposerMenuOpen(false);
        return P("closed");
      default:
        return P("ok");
    }
  };
  const latestPlanMessageId = [...messages].reverse().find((m) => m.actionPlanData)?.id;
  const currentStage = (() => {
    if (messages.length === 0) return null;
    const st = journeyStages(sessionState);
    const index = st.findIndex((x) => !x.done);
    return index < 0 ? { index: 5, label: "Complete" } : { index, label: st[index].label };
  })();
  const isSlashInput = input.startsWith("/");
  const slashMatch = isSlashInput ? input.match(/^(\/\S*)([\s\S]*)$/) : null;
  const matchingSlashCommands =
    isSlashInput && !input.includes(" ")
      ? appConfig.slashCommands.filter((s) => s.cmd.startsWith(input.toLowerCase()))
      : [];

  // The message list only re-renders when messages (or what they show) change — not on every streamed word,
  // keystroke or menu toggle. Handlers are read through a ref so they never break the memo.
  const H = useRef({ handleCopyMessage, handleReportUpdated, handleToggleTask, retryLast, sendMessage, submitAssessment, voice });
  useEffect(() => {
    H.current = { handleCopyMessage, handleReportUpdated, handleToggleTask, retryLast, sendMessage, submitAssessment, voice };
  });
  const voiceSpeakingId = voice.speakingId;
  const voiceStatus = voice.status;
  const messageList = useMemo(
    () =>
      messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`msg-row group flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                  >

                    <div
                      className={
                        msg.role === "user"
                          ? msg.attachments && msg.attachments.length > 0 && !msg.content
                            ? "max-w-[82%] space-y-2"
                            : "max-w-[70%] rounded-3xl bg-zinc-900 px-5 py-2.5 text-[15px] leading-relaxed text-zinc-100"
                          : "flex-1 min-w-0 text-zinc-100"
                      }
                    >
                      {msg.role === "user" ? (
                        <div className="space-y-2">
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="flex flex-wrap justify-end gap-2">
                              {msg.attachments.map((att) =>
                                att.kind === "image" && att.data && !/hei[cf]/.test(att.mimeType) ? (
                                  <div
                                    key={att.id}
                                    className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 max-w-[240px]"
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      src={`data:${att.mimeType};base64,${att.data}`}
                                      alt={att.name}
                                      className="max-h-48 w-full object-cover"
                                    />
                                    <div className="px-3 py-1.5 text-[11px] text-zinc-300 truncate border-t border-zinc-800">
                                      {att.name}
                                    </div>
                                  </div>
                                ) : (
                                  <div
                                    key={att.id}
                                    className="flex items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-zinc-900 border border-zinc-800 min-w-[210px] max-w-[280px]"
                                  >
                                    <div
                                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                                        att.kind === "pdf"
                                          ? "bg-red-500/15 text-red-400"
                                          : "bg-zinc-800 text-zinc-300"
                                      }`}
                                    >
                                      <FileText className="w-4 h-4" />
                                    </div>
                                    <div className="min-w-0">
                                      <div className="text-xs font-medium text-zinc-100 truncate">
                                        {att.name}
                                      </div>
                                      <div className="text-[11px] text-zinc-400 uppercase mt-0.5">
                                        {att.kind === "pdf" ? "PDF" : "Document"}
                                      </div>
                                    </div>
                                  </div>
                                )
                              )}
                            </div>
                          )}
                          {msg.content && (
                            <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                          )}
                          {msg.content && (
                            <div className="flex justify-end pt-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                              <button
                                type="button"
                                onClick={() => H.current.handleCopyMessage(msg.id, msg.content)}
                                className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white cursor-pointer"
                                title="Copy prompt"
                              >
                                {copiedId === msg.id ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-400" />
                                    <span className="text-emerald-400">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>Copy</span>
                                  </>
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          {msg.activity && msg.activity.length > 0 && <ActivityTrace steps={msg.activity} durationMs={msg.durationMs} />}
                          {msg.offline && (
                            <div className="mb-2 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-amber-900/60 bg-amber-950/30 text-[10px] font-medium text-amber-400">
                              Quick answer · full AI answer available on Retry
                            </div>
                          )}
                          {msg.documentFacts && msg.documentFacts.length > 0 && <DocumentFactsCard facts={msg.documentFacts} />}
                          <div className="prose-chat">
                            <RichAnswer text={msg.content} />
                          </div>

                          {msg.showPsychometricWidget && (
                            <PsychometricCard
                              draftKey={msg.id}
                              disabled={isLoading}
                              completed={messages
                                .slice(messages.findIndex((m) => m.id === msg.id) + 1)
                                .some((m) => m.assessmentResult || m.showPsychometricWidget)}
                              onSubmit={(sub) => H.current.submitAssessment(sub)}
                            />
                          )}

                          {msg.assessmentResult && <AssessmentResultCard scores={msg.assessmentResult} />}

                          {msg.shortlistedPreview && msg.shortlistedPreview.length > 0 && (
                            <OptionsTable options={msg.shortlistedPreview} mode="shortlist" onAction={(prompt) => void H.current.sendMessage(prompt)} />
                          )}

                          {msg.comparisonData && (
                            <OptionsTable options={msg.comparisonData.options} mode="compare" />
                          )}

                          {msg.actionPlanData &&
                            (msg.id === latestPlanMessageId && sessionState.actionPlan ? (
                              <RoadmapFlowchart milestones={sessionState.actionPlan} meta={sessionState.planMeta || msg.planMeta} onToggleTask={(...a) => H.current.handleToggleTask(...a)} />
                            ) : (
                              <RoadmapFlowchart milestones={msg.actionPlanData} meta={msg.planMeta} />
                            ))}

                          {msg.reportData && (
                            <ReportPreviewCard
                              report={msg.reportData}
                              sessionId={activeSessionId}
                              sessionState={sessionState}
                              onReportUpdated={(r) => H.current.handleReportUpdated(r)}
                            />
                          )}

                          {msg.openLinks && msg.openLinks.length > 0 && <OpenLinkCards links={msg.openLinks} />}
                          {msg.automationCard && <AutomationConfirm card={msg.automationCard} onManage={() => setActiveModal("followups")} />}
                          {msg.sources && msg.sources.length > 0 && <SourcesStrip sources={msg.sources} />}

                          {/* Message actions (icon-only, Claude-style) */}
                          <div
                            className={`mt-2 flex items-center gap-0.5 transition-opacity ${
                              msg.id === messages[messages.length - 1]?.id ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                            }`}
                          >
                            {[
                              ...(msg.offline && msg.id === messages[messages.length - 1]?.id
                                ? [{ key: "retry", label: "Retry", icon: <RotateCcw className="w-4 h-4" />, onClick: () => H.current.retryLast() }]
                                : []),
                              {
                                key: "copy",
                                label: copiedId === msg.id ? "Copied" : "Copy",
                                icon: copiedId === msg.id ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />,
                                onClick: () => void H.current.handleCopyMessage(msg.id, msg.content),
                              },
                              {
                                key: "read",
                                label: voiceSpeakingId === msg.id ? "Stop reading" : "Read aloud",
                                icon:
                                  voiceSpeakingId === msg.id ? (
                                    voiceStatus === "loading" ? (
                                      <Loader2 className="w-4 h-4 animate-spin" />
                                    ) : (
                                      <span className="flex items-end gap-[2px] h-3.5" aria-hidden>
                                        {[0, 1, 2, 3].map((b) => (
                                          <span key={b} className={`w-[3px] h-full rounded-full bg-emerald-400 ${voiceStatus === "playing" ? "voice-bar" : ""}`} style={{ animationDelay: `${b * 0.12}s` }} />
                                        ))}
                                      </span>
                                    )
                                  ) : (
                                    <Volume2 className="w-4 h-4" />
                                  ),
                                onClick: () => void H.current.voice.speak(msg.id, msg.content),
                              },
                              ...(voiceSpeakingId === msg.id && voiceStatus !== "loading"
                                ? [{ key: "pause", label: voiceStatus === "paused" ? "Resume" : "Pause", icon: voiceStatus === "paused" ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />, onClick: () => H.current.voice.togglePause() }]
                                : []),
                              {
                                key: "parents",
                                label: "Explain for my parents",
                                icon: <Users className="w-4 h-4" />,
                                onClick: () =>
                                  void H.current.sendMessage(
                                    `Explain your previous answer for my parents in simple English: what it means for our family, the costs, the risks and what we should do next.`
                                  ),
                              },
                              {
                                key: "simple",
                                label: "Explain more simply",
                                icon: <Sparkles className="w-4 h-4" />,
                                onClick: () => void H.current.sendMessage("Explain your previous response in very simple, everyday words with a short example."),
                              },
                            ].map((a) => (
                              <button
                                key={a.key}
                                type="button"
                                onClick={a.onClick}
                                title={a.label}
                                aria-label={a.label}
                                className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-100 hover:bg-zinc-900 transition cursor-pointer"
                              >
                                {a.icon}
                              </button>
                            ))}
                            {msg.memoriesSaved?.length ? (
                              <span className="ml-2 text-xs text-zinc-500" title={msg.memoriesSaved.join("\n")}>
                                Memory updated
                              </span>
                            ) : null}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )),
    [messages, copiedId, isLoading, latestPlanMessageId, sessionState, activeSessionId, voiceSpeakingId, voiceStatus]
  );

  return (
    <div className="app-shell flex w-full overflow-hidden text-zinc-100">
      {/* Sidebar */}
      <Sidebar
        desktopOpen={desktopSidebarOpen}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onToggleDesktop={() => setDesktopSidebarOpen((prev) => !prev)}
        sessions={sessions}
        activeSessionId={activeSessionId}
        onSelectSession={handleSelectSession}
        onPinSession={handlePinSession}
        onRenameSession={handleRenameSession}
        onDeleteSession={handleDeleteSession}
        onNewChat={handleNewChat}
        onQuickPrompt={(prompt) => sendMessage(prompt)}
        onOpenProfile={() => {
          setSettingsTab("personalization");
          setActiveModal("settings");
        }}
        onOpenLab={() => setActiveModal("lab")}
        onOpenPlugins={() => {
          setSettingsTab("connectors");
          setActiveModal("settings");
        }}
        onOpenProgress={() => setActiveModal("progress")}
        onOpenFollowUps={() => setActiveModal("followups")}
        followUpCount={automations.filter((x) => x.enabled).length}
        onOpenHumanSupport={() => setActiveModal("humanSupport")}
      />

      {/* Main Chat Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Top bar */}
        <header className="shrink-0 h-14 px-3 sm:px-4 flex items-center justify-between z-10">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="md:hidden p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 transition cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            {!desktopSidebarOpen && (
              <div className="hidden md:flex items-center gap-0.5">
                <button type="button" onClick={() => setDesktopSidebarOpen(true)} className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 transition cursor-pointer" aria-label="Open sidebar" title="Open sidebar">
                  <PanelLeftOpen className="w-4 h-4" />
                </button>
                <button type="button" onClick={handleNewChat} className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 transition cursor-pointer" aria-label="New chat" title="New chat">
                  <SquarePen className="w-4 h-4" />
                </button>
              </div>
            )}
            <div className="flex items-center gap-2 min-w-0 pl-1">
              <span className="text-[16px] sm:text-[17px] font-semibold text-zinc-100 whitespace-nowrap truncate">Career Counsellor</span>
              {messages.length > 0 && currentStage && (
                <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-zinc-800 text-xs text-zinc-300 whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  Stage {currentStage.index + 1} of 6 · {currentStage.label}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveModal("progress")}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-zinc-700 text-sm text-zinc-200 hover:bg-zinc-800 transition cursor-pointer"
            >
              <BarChart3 className="w-4 h-4" /> Journey
            </button>
            <button
              type="button"
              onClick={() => theme.setTheme(theme.resolved === "dark" ? "light" : "dark")}
              aria-label={theme.resolved === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              title={theme.resolved === "dark" ? "Light mode" : "Dark mode"}
              className="w-9 h-9 inline-flex items-center justify-center rounded-full text-zinc-300 hover:bg-zinc-800 transition cursor-pointer"
            >
              {theme.resolved === "dark" ? <Sun className="w-[18px] h-[18px]" /> : <Moon className="w-[18px] h-[18px]" />}
            </button>
            <NotificationCenter
              notices={notices}
              storageKey={`cc_notices_${authUser?.id || "guest"}`}
              onAction={handleNoticeAction}
              onOpen={handleNoticeOpen}
            />
            {authUser ? (
              <div ref={userMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((prev) => !prev)}
                  className="w-8 h-8 rounded-full bg-zinc-800 text-zinc-100 text-sm font-medium flex items-center justify-center hover:bg-zinc-700 transition cursor-pointer"
                  aria-label="Account menu"
                >
                  {authUser.name.charAt(0).toUpperCase()}
                </button>
                {userMenuOpen && (
                  <div className="absolute right-0 mt-2 w-60 rounded-xl border border-zinc-800 bg-zinc-900 shadow-2xl p-1.5 z-30">
                    <div className="px-3 py-2 border-b border-zinc-800 mb-1">
                      <div className="text-sm text-zinc-100 truncate">{authUser.name}</div>
                      <div className="text-xs text-zinc-500 truncate">{authUser.email || authUser.provider}</div>
                    </div>
                    <button type="button" onClick={() => { setUserMenuOpen(false); setSettingsTab("general"); setActiveModal("settings"); }} className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer">
                      <Settings className="w-4 h-4" /> Settings
                    </button>
                    <button type="button" onClick={() => void handleLogout()} className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800 transition cursor-pointer">
                      <LogOut className="w-4 h-4" /> Sign out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setActiveModal("login");
                }}
                className="shrink-0 whitespace-nowrap px-3 sm:px-4 py-1.5 rounded-full bg-white text-black hover:bg-zinc-200 text-sm font-medium transition cursor-pointer"
              >
                Log in
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Chat Stream */}
        <main data-chat-scroll ref={chatScrollRef} onScroll={onChatScroll} className="chat-scroll flex-1 overflow-y-auto px-4 sm:px-8">
          <div className="max-w-3xl mx-auto py-8">
            {messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center min-h-[62vh] text-center px-2">
                <h1 className="font-display text-[32px] sm:text-[38px] font-normal tracking-tight text-zinc-100 animate-fade-up">
                  {greeting}
                </h1>
                <p className="mt-3 text-[15px] text-zinc-400 max-w-md leading-relaxed animate-fade-up" style={{ animationDelay: "60ms" }}>
                  Tell me where you are today. I&apos;ll help you choose the right course or career and turn it into a plan you can follow.
                </p>
                <div className="mt-8 flex flex-wrap justify-center gap-2 max-w-2xl">
                  {appConfig.starters.map((item, idx) => {
                    const Icon = STARTER_ICONS[item.icon] || Sparkles;
                    const tint = CHIP_TINTS[idx % CHIP_TINTS.length];
                    return (
                      <button
                        key={item.id}
                        type="button"
                        title={item.desc}
                        onClick={() => sendMessage(item.prompt)}
                        style={{ animationDelay: `${100 + idx * 50}ms` }}
                        className="animate-fade-up inline-flex items-center gap-2 px-4 py-2.5 rounded-full border border-zinc-700/80 bg-transparent hover:bg-zinc-800 text-sm text-zinc-300 hover:text-zinc-100 transition cursor-pointer"
                      >
                        <span className="inline-flex" style={{ color: tint }}>
                          <Icon className="w-4 h-4" />
                        </span>
                        {item.title}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setActiveModal("lab")}
                    style={{ animationDelay: "320ms" }}
                    className="animate-fade-up inline-flex items-center gap-2 px-4 py-2.5 rounded-full border border-zinc-700/80 hover:bg-zinc-800 text-sm text-zinc-300 hover:text-zinc-100 transition cursor-pointer"
                  >
                    <FlaskConical className="w-4 h-4" style={{ color: CHIP_TINTS[2] }} /> Scenario Lab
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-8 pb-8">
                {messageList}

                {isLoading && live && (
                  <div className="flex justify-start animate-fade-up">
                    <div className="flex-1 min-w-0 text-zinc-100">
                      <ActivityTrace steps={live.steps} live={!live.text} />
                      {live.text ? (
                        <div className="prose-chat">
                          <RichAnswer text={live.text} />
                          <span className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse ml-1 align-middle" aria-hidden />
                        </div>
                      ) : null}
                      <button
                        type="button"
                        onClick={stopGenerating}
                        className="mt-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900 transition cursor-pointer"
                      >
                        <Square className="w-2.5 h-2.5 fill-current" /> Stop
                      </button>
                    </div>
                  </div>
                )}

                <div ref={bottomRef} />
              </div>
            )}
          </div>
        </main>

        {/* Error Banner */}
        {errorBanner && (
          <div className="max-w-3xl mx-auto w-full px-4 mb-2">
            <div className="flex items-center justify-between gap-2 rounded-2xl bg-red-950/50 border border-red-900/70 px-3.5 py-2 text-xs text-red-300">
              <span>{errorBanner}</span>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="p-0.5 hover:opacity-75 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Composer */}
        <footer className="safe-bottom shrink-0 px-3 sm:px-4 pt-1">
          {/* Phones: the cookie notice sits above the chat box (never on top of it). */}
          {!cookieConsentAccepted && (
            <div className="sm:hidden max-w-3xl mx-auto mb-2 rounded-2xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 flex items-center justify-between gap-3" data-testid="cookie-notice-mobile">
              <p className="text-[11px] text-zinc-400 leading-snug">We use essential cookies to keep you signed in and save your progress.</p>
              <button type="button" onClick={acceptCookies} className="px-3 py-1.5 rounded-xl bg-white text-black text-xs font-semibold shrink-0 cursor-pointer">
                Accept
              </button>
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              void handleFilesSelected(e.dataTransfer.files);
            }}
            className="max-w-3xl mx-auto relative"
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.heif,.docx,.txt,.csv,.md"
              onChange={(e) => void handleFilesSelected(e.target.files)}
              className="hidden"
            />

            {matchingSlashCommands.length > 0 && (
              <div className="absolute bottom-full left-0 right-0 mb-2 rounded-xl border border-zinc-800 bg-zinc-900 p-1 shadow-2xl z-20">
                {matchingSlashCommands.map((item) => (
                  <button
                    key={item.cmd}
                    type="button"
                    onClick={() => {
                      setInput(`${item.cmd} `);
                      textareaRef.current?.focus();
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-zinc-800 transition text-left cursor-pointer"
                  >
                    <span className="font-mono text-sm text-zinc-100 w-28 shrink-0">{item.cmd}</span>
                    <span className="text-sm text-zinc-400 truncate">{item.desc}</span>
                  </button>
                ))}
              </div>
            )}

            <div
              className={`rounded-[28px] border bg-zinc-900 shadow-[0_8px_24px_rgba(0,0,0,0.25)] transition ${
                isDragging ? "border-emerald-500/60" : "border-white/[0.06] focus-within:border-white/[0.12]"
              }`}
            >
              {(queuedPrompts.length > 0 || attachments.length > 0) && (
                <div className="flex flex-wrap items-center gap-2 px-3 pt-3">
                  {queuedPrompts.map((q) => (
                    <span key={q.id} className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-lg bg-zinc-800 text-xs text-zinc-300">
                      <span className="text-zinc-500">Queued</span>
                      <span className="max-w-[180px] truncate">{q.content}</span>
                      <button type="button" onClick={() => setQueuedPrompts((prev) => prev.filter((item) => item.id !== q.id))} className="p-0.5 rounded text-zinc-500 hover:text-zinc-100 cursor-pointer" aria-label="Remove queued prompt">
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  {attachments.map((att) => (
                    <span key={att.id} className="inline-flex items-center gap-2 pl-2 pr-1 py-1.5 rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-200">
                      {att.kind === "image" ? <ImageIcon className="w-3.5 h-3.5 text-zinc-400" /> : <FileText className="w-3.5 h-3.5 text-zinc-400" />}
                      <span className="max-w-[160px] truncate">{att.name}</span>
                      <button type="button" onClick={() => removeAttachment(att.id)} className="p-0.5 rounded text-zinc-500 hover:text-zinc-100 cursor-pointer" aria-label={`Remove ${att.name}`}>
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="relative px-5 pt-3.5">
                {slashMatch && (
                  <div aria-hidden="true" className="pointer-events-none absolute inset-x-5 top-3.5 text-[15px] leading-6 whitespace-pre-wrap break-words overflow-hidden">
                    <span className="text-emerald-400">{slashMatch[1]}</span>
                    <span className="text-zinc-100">{slashMatch[2]}</span>
                  </div>
                )}
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    adjustTextarea();
                  }}
                  onKeyDown={handleKeyDown}
                  placeholder={isListening ? "Listening… speak now" : "Ask anything"}
                  aria-label="Message"
                  className={`w-full resize-none bg-transparent text-[15px] leading-6 placeholder:text-zinc-500 focus:outline-none max-h-52 ${
                    slashMatch ? "text-transparent caret-zinc-100" : "text-zinc-100"
                  }`}
                />
              </div>

              <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1">
                <div className="flex items-center gap-1">
                  <div ref={composerMenuRef} className="relative">
                    {composerMenuOpen && (
                      <div className="absolute bottom-full left-0 mb-2 w-72 rounded-2xl border border-zinc-800 bg-zinc-900 shadow-[0_12px_40px_rgba(0,0,0,0.45)] p-1.5 z-20">
                        {[
                          { label: "Add files or photos", hint: "PDF, photo, Word", icon: <Paperclip className="w-4 h-4" />, run: () => fileInputRef.current?.click() },
                          { label: "Take the assessment", hint: "8–10 minutes", icon: <Sparkles className="w-4 h-4" />, run: () => void sendMessage("/assess") },
                          { label: "Build my 12-month plan", hint: "/roadmap", icon: <CalendarRange className="w-4 h-4" />, run: () => void sendMessage("/roadmap") },
                          { label: "Create my report", hint: "for counsellor review", icon: <FileText className="w-4 h-4" />, run: () => void sendMessage("/report") },
                          { label: "Open Scenario Lab", hint: "what if…?", icon: <FlaskConical className="w-4 h-4" />, run: () => setActiveModal("lab") },
                        ].map((item) => (
                          <button
                            key={item.label}
                            type="button"
                            onClick={() => {
                              setComposerMenuOpen(false);
                              item.run();
                            }}
                            className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-zinc-200 hover:bg-zinc-800 transition cursor-pointer text-left"
                          >
                            <span className="text-zinc-400">{item.icon}</span>
                            <span className="flex-1">{item.label}</span>
                            <span className="text-xs text-zinc-500">{item.hint}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setComposerMenuOpen((prev) => !prev)}
                      className="w-9 h-9 rounded-full text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800 flex items-center justify-center transition cursor-pointer"
                      title="Add files and tools"
                      aria-label="Add files and tools"
                    >
                      <Plus className={`w-5 h-5 transition-transform ${composerMenuOpen ? "rotate-45" : ""}`} />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={toggleVoiceInput}
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition cursor-pointer ${
                      isListening ? "bg-red-500/15 text-red-400" : "text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800"
                    }`}
                    title={isListening ? "Stop dictation" : "Dictate"}
                    aria-label={isListening ? "Stop dictation" : "Dictate"}
                  >
                    {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={openVoiceMode}
                    className="h-9 pl-2.5 pr-3 rounded-full bg-zinc-800 text-zinc-100 hover:bg-zinc-700 flex items-center gap-1.5 text-sm transition cursor-pointer"
                    title={isSignedInUser ? "Talk to the counsellor (voice mode)" : "Log in to use voice mode"}
                    aria-label="Start voice mode"
                    data-testid="voice-mode-button"
                  >
                    <AudioLines className="w-4 h-4" />
                    <span className="hidden sm:inline">Voice</span>
                  </button>
                  {isLoading && !input.trim() ? (
                    <button type="button" onClick={stopGenerating} className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center hover:bg-zinc-200 transition cursor-pointer" aria-label="Stop">
                      <Square className="w-3 h-3 fill-current" />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={!canSend}
                      className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center hover:bg-zinc-200 transition disabled:bg-zinc-700 disabled:text-zinc-900 cursor-pointer disabled:cursor-not-allowed"
                      aria-label="Send message"
                    >
                      <ArrowUp className="w-[18px] h-[18px]" strokeWidth={2.5} />
                    </button>
                  )}
                </div>
              </div>
            </div>
            {!authUser || authUser.provider === "guest" ? (
              <p className="mt-2 text-center text-xs text-zinc-500">
                Guest mode · your chat is kept only in this tab (cleared when you close it)
                {guestRemaining !== null && ` · ${guestRemaining} of 5 free question${guestRemaining === 1 ? "" : "s"} left`} ·{" "}
                <button type="button" onClick={() => setActiveModal("login")} className="underline underline-offset-2 text-zinc-300 hover:text-zinc-100 cursor-pointer">
                  Log in to save your work
                </button>
              </p>
            ) : (
              <p className="mt-2 text-center text-xs text-zinc-500">
                Career Counsellor can make mistakes. Check fees, dates and eligibility on official sites.
              </p>
            )}
          </form>
        </footer>
      </div>

      {/* Profile, How It Works, Guardrails, Privacy, Progress & Human Support Modals */}
      {activeModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 sm:bg-black/75 sm:backdrop-blur-md p-3 sm:p-4"
          onClick={() => setActiveModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className={`w-full max-h-[90dvh] overflow-y-auto surface-glass border border-zinc-800 p-4 sm:p-6 shadow-2xl animate-fade-up ${
              activeModal === "login"
                ? "max-w-sm rounded-3xl"
                : ["progress", "plugins", "lab"].includes(activeModal)
                ? "max-w-5xl rounded-3xl"
                : activeModal === "followups"
                ? "max-w-3xl rounded-3xl"
                : "max-w-lg rounded-2xl"
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-zinc-900">
              <div className="flex items-center gap-2.5">
                {activeModal === "profile" && <User className="w-4 h-4 text-zinc-300" />}
                {activeModal === "plugins" && <Plug className="w-4 h-4 text-emerald-400" />}
                {activeModal === "progress" && <Sparkles className="w-4 h-4 text-emerald-400" />}
                {activeModal === "lab" && <FlaskConical className="w-4 h-4 text-coral-400" />}
                {activeModal === "humanSupport" && <Headphones className="w-4 h-4 text-zinc-300" />}
                <h2 className="text-sm font-semibold text-white">
                  {activeModal === "profile" && "Profile & Settings"}
                  {activeModal === "plugins" && "Plugins & capabilities"}
                  {activeModal === "progress" && "Journey"}
                  {activeModal === "lab" && "Scenario Lab: what if…?"}
                  {activeModal === "followups" && "Follow-ups"}
                  {activeModal === "humanSupport" && "Human Counsellor Review"}
                  {activeModal === "login" && "Log in or sign up"}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900 cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeModal === "progress" && (
              <ProgressDashboard
                sessionState={sessionState}
                messages={messages}
                satisfactionScore={satisfactionScore}
                onRateSatisfaction={handleRateSatisfaction}
                onPrompt={promptOrPrefill}
                onOpenReview={() => setActiveModal("humanSupport")}
              />
            )}

            {activeModal === "lab" && <ScenarioLab sessionState={sessionState} onApply={handleApplyScenario} />}

            {activeModal === "followups" && (
              <FollowUpsPanel
                sessionState={sessionState}
                automations={automations}
                onAutomations={setAutomations}
                onContinue={(a, text) => {
                  setActiveModal(null);
                  continueAutomation(a, text);
                }}
              />
            )}

            {activeModal === "humanSupport" && (
              <div className="space-y-3 text-xs text-zinc-300 leading-relaxed">
                <p className="text-zinc-400">
                  A qualified counsellor reviews every AI-generated report before it is final. They check your
                  profile, assessment results, shortlist and 12-month plan, add their notes, and approve it or
                  ask for changes.
                </p>
                {sessionState.report ? (
                  <ReportPreviewCard
                    report={sessionState.report}
                    sessionId={activeSessionId}
                    sessionState={sessionState}
                    onReportUpdated={handleReportUpdated}
                  />
                ) : (
                  <>
                    <div className="p-3 rounded-xl bg-black border border-zinc-900 text-zinc-400">
                      You don&apos;t have a counselling report in this chat yet. Generate one first, then send it
                      for review.
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveModal(null);
                        void sendMessage("/report");
                      }}
                      className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-zinc-950 font-semibold transition cursor-pointer"
                    >
                      Generate my report
                    </button>
                  </>
                )}
              </div>
            )}

            {/* Password reset is disabled for now. To switch it back on, uncomment:
            {activeModal === "login" && resetMode && (
              <ForgotPassword
                initialEmail={loginEmail}
                onBack={() => setResetMode(false)}
                onDone={(u) => {
                  setResetMode(false);
                  setAuthUser(u);
                  setLoginPassword("");
                  setActiveModal(null);
                  void switchUserWorkspace(u.id);
                }}
              />
            )}
            and change the next line back to: activeModal === "login" && !resetMode */}
            {activeModal === "login" && (
              <div className="space-y-4 text-xs">
                <p className="text-zinc-400 text-center text-xs leading-relaxed">
                  You’ll get smarter responses and can save your counselling progress.
                </p>

                {authError && (
                  <div className="p-2.5 rounded-xl bg-red-950/50 border border-red-900/70 text-red-300 text-center">
                    {authError}
                  </div>
                )}

                <button
                  type="button"
                  disabled={authLoading}
                  onClick={() => void handleGoogleOAuth()}
                  className="w-full flex items-center justify-center gap-2.5 py-2.5 rounded-full border border-zinc-700 bg-transparent hover:bg-zinc-900 text-sm font-medium text-white transition cursor-pointer disabled:opacity-50"
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  Continue with Google
                </button>

                <div className="relative flex items-center justify-center">
                  <div className="border-t border-zinc-800 w-full" />
                  <span className="px-3 bg-zinc-950 text-[11px] uppercase tracking-wider text-zinc-500">
                    OR
                  </span>
                  <div className="border-t border-zinc-800 w-full" />
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleAuthSubmit("credentials");
                  }}
                  className="space-y-2.5"
                >
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="Email address"
                    className="w-full rounded-full border border-zinc-700 bg-black px-4 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-zinc-500"
                  />
                  <input
                    type="password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Password (8+ characters for a new account)"
                    className="w-full rounded-full border border-zinc-700 bg-black px-4 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-zinc-500"
                  />
                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full py-2.5 rounded-full bg-white text-black text-sm font-semibold hover:bg-zinc-200 transition cursor-pointer disabled:opacity-50"
                  >
                    {authLoading ? "Signing in..." : "Continue"}
                  </button>
                  {/* "Forgot password?" link — disabled together with password reset:
                  <div className="text-center">
                    <button type="button" onClick={() => { setAuthError(null); setResetMode(true); }} className="text-[11px] text-zinc-400 hover:text-zinc-100 underline-offset-2 hover:underline cursor-pointer">
                      Forgot password?
                    </button>
                  </div>
                  */}
                </form>
                <p className="text-center text-[11px] text-zinc-500">
                  New here? Enter your email and a password to create an account.
                  <br />
                  Counsellor?{" "}
                  <a href="/counsellor" className="text-emerald-400 hover:text-emerald-300 underline-offset-2 hover:underline">
                    Open the counsellor review portal
                  </a>
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {activeModal === "settings" && (
        <SettingsDialog
          tab={settingsTab}
          onTab={setSettingsTab}
          onClose={() => setActiveModal(null)}
          voiceName={voiceName}
          voiceRate={voiceRate}
          onVoice={(v) => {
            voice.stop();
            setVoiceName(v);
            saveVoicePref("cc_voice", v);
          }}
          onVoiceRate={(r) => {
            voice.stop();
            setVoiceRate(r);
            saveVoicePref("cc_voice_rate", String(r));
          }}
          onPreviewVoice={() =>
            void voice.speak("voice-preview", `Hi${sessionState.profile.name ? ` ${sessionState.profile.name}` : ""}, I'm your career counsellor. I'll read every answer to you, so you can listen while you plan your next step.`)
          }
          previewing={voice.speakingId === "voice-preview"}
          plugins={enabledPlugins}
          onTogglePlugin={(k, v) => togglePlugin(k as PluginKey, v)}
          memoryEnabled={memoryEnabled}
          onToggleMemory={(v) => {
            setMemoryEnabled(v);
            try {
              localStorage.setItem("cc_memory", v ? "on" : "off");
            } catch {
              // ignore
            }
          }}
          profile={sessionState.profile}
          account={authUser}
          onSignIn={() => setActiveModal("login")}
          onAccountDeleted={(message) => {
            const id = authUserIdRef.current;
            try {
              for (let i = localStorage.length - 1; i >= 0; i--) {
                const k = localStorage.key(i);
                if (k && id && k.includes(id)) localStorage.removeItem(k);
              }
            } catch {
              // storage unavailable
            }
            setActiveModal(null);
            void (async () => {
              await signOutFirebase().catch(() => {});
              setAuthUser(null);
              setUserMenuOpen(false);
              await switchUserWorkspace(null);
              setErrorBanner(message);
            })();
          }}
          onSignOut={() => {
            setActiveModal(null);
            void handleLogout();
          }}
          onExportChats={() => {
            const blob = new Blob([JSON.stringify(sessions, null, 2)], { type: "application/json" });
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = "career-counsellor-chats.json";
            a.click();
          }}
          onDeleteAllChats={handleClearAllSessions}
          chatCount={sessions.length}
        />
      )}

      {/* Cookie Consent Banner */}
      {!cookieConsentAccepted && (
        <div className="hidden sm:flex fixed bottom-28 right-4 z-40 max-w-sm rounded-2xl border border-zinc-800 bg-zinc-950 p-3.5 shadow-2xl items-center justify-between gap-3">
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            We use essential session cookies to keep you signed in and save your progress.
          </p>
          <button
            type="button"
            onClick={acceptCookies}
            className="px-3 py-1.5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 shrink-0 cursor-pointer"
          >
            Accept
          </button>
        </div>
      )}

      {/* On-demand Gemini API Key Modal (only shown if server has no GEMINI_API_KEY) */}
      {showKeyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-md rounded-2xl bg-zinc-950 border border-zinc-800 p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-zinc-300" />
                <h2 className="text-sm font-semibold text-white">Enter Gemini API Key</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowKeyModal(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-400 mb-3 leading-relaxed">
              No server <code className="px-1 py-0.5 rounded bg-zinc-900">GEMINI_API_KEY</code> was
              found. Enter your Gemini API key once to enable chat (stored locally in your browser).
            </p>
            <input
              type="password"
              value={tempKey}
              onChange={(e) => setTempKey(e.target.value)}
              placeholder="AIzaSy..."
              className="w-full rounded-xl border border-zinc-800 bg-black px-3 py-2 text-sm text-white focus:outline-none focus:border-zinc-600 mb-4"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowKeyModal(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-medium text-zinc-400 hover:text-white hover:bg-zinc-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveApiKey}
                className="px-4 py-2 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 cursor-pointer"
              >
                Save Key
              </button>
            </div>
          </div>
        </div>
      )}

      {voiceOpen && isSignedInUser && !classicVoice && (
        <LiveAgent
          userKey={authUser?.id || "me"}
          firstName={(authUser?.name || "").split(" ")[0] || undefined}
          onClose={() => setVoiceOpen(false)}
          getSessionState={getLiveSessionState}
          getScreenName={getLiveScreenName}
          getScreen={getLiveScreen}
          onUiActions={runLiveUiActions}
          memoryEnabled={memoryEnabled}
          onClassicVoice={() => setClassicVoice(true)}
          onTranscript={addLiveTranscript}
          onWritten={addLiveWritten}
        />
      )}

      {voiceOpen && isSignedInUser && classicVoice && (
        <VoiceMode
          onClose={() => {
            setVoiceOpen(false);
            setClassicVoice(false);
          }}
          onAsk={askByVoice}
          onCancel={() => abortControllerRef.current?.abort()}
          onCommand={runVoiceCommand}
          onStartAssessment={() => {
            setActiveModal(null);
            void sendMessage("/assess");
          }}
          messageCount={() => messagesRef.current.length}
          waitForReply={waitForVoiceReply}
          firstName={(authUser?.name || "").split(" ")[0] || undefined}
        />
      )}
    </div>
  );
}
