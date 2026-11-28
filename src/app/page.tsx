"use client";

import React, { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  Bell,
  Check,
  Compass,
  Copy,
  Cpu,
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
  Plug,
  Plus,
  Sparkles,
  Square,
  SquarePen,
  User,
  Volume2,
  X,
} from "lucide-react";
import CareerVisualCard from "@/components/CareerVisualCard";
import JourneyPanel from "@/components/JourneyPanel";
import PsychometricCard from "@/components/PsychometricCard";
import ReportPreviewCard from "@/components/ReportPreviewCard";
import RoadmapFlowchart from "@/components/RoadmapFlowchart";
import Sidebar, { SavedSession } from "@/components/Sidebar";
import { downloadCounsellingReportPDF } from "@/lib/pdf-report";
import {
  buildSpokenSegments,
  getBestHumanFemaleVoices,
  SpokenSegment,
} from "@/lib/voice-reader";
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
import { ChatAttachment, ChatMessage, SessionState } from "@/lib/types";

const INITIAL_STATE: SessionState = {
  stage: "LEARNER",
  profile: {},
};

const getSessionsStorageKey = (userId?: string | null) =>
  `counsellor_sessions_${userId || "guest"}`;
const getActiveSessionStorageKey = (userId?: string | null) =>
  `counsellor_active_session_${userId || "guest"}`;
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const SLASH_COMMANDS = [
  { cmd: "/roadmap", desc: "Generate a 12-month visual career roadmap" },
  { cmd: "/skillgap", desc: "Analyze missing skills for a target role or degree" },
  { cmd: "/scholarships", desc: "Find matching scholarships & education loans" },
  { cmd: "/exams", desc: "Map entrance exams & 12-month prep timeline" },
];

const STARTER_PROMPTS = [
  {
    title: "College & UG Degrees",
    prompt:
      "I just finished 12th grade and want help comparing undergraduate degrees, fees, eligibility, and career outcomes.",
  },
  {
    title: "Master's & MBA",
    prompt:
      "I'm a graduate considering an MBA, MS, or specialized master's. Help me evaluate ROI, entrance exams, and fit.",
  },
  {
    title: "Career Switch & Growth",
    prompt:
      "I'm working and want to transition into a better-fitting role. Help me assess my profile and build a 12-month roadmap.",
  },
  {
    title: "Strengths Check-in",
    prompt:
      "Start with my interactive Interest, Aptitude & Personality psychometric assessment.",
  },
];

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

interface SpeechRecognitionResultEvent {
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [index: number]: { transcript: string };
    };
  };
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

async function executeMcpToolCall(
  toolName: string,
  args: Record<string, unknown>
): Promise<{ latencyMs: number; result: string }> {
  const start = performance.now();
  try {
    const res = await fetch("/api/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: { name: toolName, arguments: args },
      }),
    });
    const data = await res.json();
    const latencyMs = Math.round(performance.now() - start);
    const result = data?.result?.content?.[0]?.text || JSON.stringify(data, null, 2);
    return { latencyMs, result };
  } catch {
    return {
      latencyMs: Math.round(performance.now() - start),
      result: "Failed to invoke MCP tool.",
    };
  }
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
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    const isImage = file.type.startsWith("image/");
    const kind: ChatAttachment["kind"] = isPdf ? "pdf" : isImage ? "image" : "text";
    const mimeType =
      file.type || (isPdf ? "application/pdf" : isImage ? "image/png" : "text/plain");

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
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [typedPlaceholder, setTypedPlaceholder] = useState("");

  const [apiKey, setApiKey] = useState("");
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [tempKey, setTempKey] = useState("");
  const [activeModal, setActiveModal] = useState<
    "profile" | "mcp" | "plugins" | "progress" | "humanSupport" | "login" | null
  >(null);
  const [authUser, setAuthUser] = useState<{
    id: string;
    name: string;
    email?: string;
    role: "USER" | "ADMIN";
    provider: "credentials" | "gmail" | "guest";
  } | null>(null);
  const authUserIdRef = useRef<string | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [cookieConsentAccepted, setCookieConsentAccepted] = useState(true);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const [profileTab, setProfileTab] = useState<
    "details" | "howItWorks" | "guardrails" | "privacy"
  >("details");
  const [mcpTools, setMcpTools] = useState<Array<{ name: string; description: string }>>([]);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpRunningTool, setMcpRunningTool] = useState<string | null>(null);
  const [mcpTestOutput, setMcpTestOutput] = useState<{
    tool: string;
    latencyMs: number;
    result: string;
  } | null>(null);
  const [enabledPlugins, setEnabledPlugins] = useState<Record<string, boolean>>({
    webSearch: true,
    docAnalyzer: true,
    careerSkills: true,
    roadmapVisualizer: true,
  });
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [readNotifIds, setReadNotifIds] = useState<string[]>([]);
  const [satisfactionScore, setSatisfactionScore] = useState<number | null>(null);
  const [reviewRequested, setReviewRequested] = useState(false);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const speechSegmentsRef = useRef<SpokenSegment[]>([]);
  const speechIndexRef = useRef<number>(0);
  const speechTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speechSessionRef = useRef<number>(0);
  const composerMenuRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const sessionStateRef = useRef<SessionState>(INITIAL_STATE);
  const activeSessionIdRef = useRef<string>("");

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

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

  // Smooth typewriter animation for empty chatbox placeholder
  useEffect(() => {
    if (input || isListening) return;
    const targetText = "Ask anything to Counsellor Agent";
    let index = 0;
    let deleting = false;
    let timeoutId: ReturnType<typeof setTimeout>;

    const tick = () => {
      if (!deleting) {
        index++;
        setTypedPlaceholder(targetText.slice(0, index));
        if (index >= targetText.length) {
          deleting = true;
          timeoutId = setTimeout(tick, 2200);
          return;
        }
        timeoutId = setTimeout(tick, 55);
      } else {
        index--;
        setTypedPlaceholder(targetText.slice(0, index));
        if (index <= 0) {
          deleting = false;
          timeoutId = setTimeout(tick, 500);
          return;
        }
        timeoutId = setTimeout(tick, 28);
      }
    };

    timeoutId = setTimeout(tick, 250);
    return () => clearTimeout(timeoutId);
  }, [input, isListening]);

  // Close user menu & notifications popover on outside click
  useEffect(() => {
    if (!notificationsOpen && !userMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (notificationsRef.current && !notificationsRef.current.contains(e.target as Node)) {
        setNotificationsOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [notificationsOpen, userMenuOpen]);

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

      // Check cookie consent & restore authenticated session (Firebase Google Redirect or cc_session cookie)
      const hasConsent = document.cookie.includes("cc_consent=accepted");
      setCookieConsentAccepted(hasConsent);

      let resolvedUserId: string | null = null;
      try {
        const fbResult = await consumeFirebaseRedirectResult();
        const fbUser = fbResult?.user;
        if (fbUser?.email) {
          const syncRes = await fetch("/api/auth", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              mode: "gmail",
              email: fbUser.email,
              name: fbUser.displayName || undefined,
            }),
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

      const sessionsKey = getSessionsStorageKey(resolvedUserId);
      const activeKey = getActiveSessionStorageKey(resolvedUserId);
      const savedActiveId = localStorage.getItem(activeKey) || "";
      let loadedSessions: SavedSession[] = [];

      try {
        const raw = localStorage.getItem(sessionsKey);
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
            localStorage.setItem(sessionsKey, JSON.stringify(cloudSessions));
          } catch {
            // Ignore storage quota errors
          }
        }
      }

      if (!active) return;

      // Restore the user's active chat unless they explicitly started a new chat
      if (savedActiveId) {
        const match = loadedSessions.find((s) => s.id === savedActiveId);
        if (match) {
          activeSessionIdRef.current = match.id;
          setActiveSessionId(match.id);
          messagesRef.current = match.messages;
          setMessages(match.messages);
          sessionStateRef.current = match.sessionState;
          setSessionState(match.sessionState);
          return;
        }
      }

      const freshId = createSessionId();
      activeSessionIdRef.current = freshId;
      setActiveSessionId(freshId);
    });
    return () => {
      active = false;
      recognitionRef.current?.stop();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  const persistSessions = (next: SavedSession[]) => {
    setSessions(next);
    try {
      localStorage.setItem(getSessionsStorageKey(authUserIdRef.current), JSON.stringify(next));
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
      localStorage.setItem(getActiveSessionStorageKey(authUserIdRef.current), currentId);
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
        localStorage.setItem(getSessionsStorageKey(authUserIdRef.current), JSON.stringify(next));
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

  const stopSpeaking = () => {
    speechSessionRef.current += 1;
    if (speechTimerRef.current) {
      clearTimeout(speechTimerRef.current);
      speechTimerRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    utteranceRef.current = null;
    speechSegmentsRef.current = [];
    speechIndexRef.current = 0;
    setSpeakingId(null);
  };

  const playSegmentAt = (id: string, index: number, sessionToken: number) => {
    if (speechSessionRef.current !== sessionToken) return;
    const segments = speechSegmentsRef.current;
    if (index >= segments.length) {
      stopSpeaking();
      return;
    }

    const seg = segments[index];
    speechIndexRef.current = index;

    const utterance = new SpeechSynthesisUtterance(seg.text);
    const voices = getBestHumanFemaleVoices();
    if (voices[0]) {
      utterance.voice = voices[0];
    }

    utterance.rate = seg.kind === "heading" ? 0.92 : 0.97;
    utterance.pitch = seg.kind === "heading" ? 1.05 : 1.03;

    utterance.onend = () => {
      if (speechSessionRef.current !== sessionToken) return;
      utteranceRef.current = null;
      speechTimerRef.current = setTimeout(() => {
        playSegmentAt(id, index + 1, sessionToken);
      }, seg.pauseAfterMs);
    };

    utterance.onerror = () => {
      if (speechSessionRef.current !== sessionToken) return;
      utteranceRef.current = null;
      stopSpeaking();
    };

    utteranceRef.current = utterance;
    window.speechSynthesis.speak(utterance);
    window.speechSynthesis.resume();
  };

  const speakText = (id: string, text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setErrorBanner("Text-to-speech is not supported in this browser.");
      return;
    }

    if (speakingId === id) {
      stopSpeaking();
      return;
    }

    stopSpeaking();
    const segments = buildSpokenSegments(text);
    if (segments.length === 0) return;

    const sessionToken = speechSessionRef.current + 1;
    speechSessionRef.current = sessionToken;
    speechSegmentsRef.current = segments;
    speechIndexRef.current = 0;
    setSpeakingId(id);

    playSegmentAt(id, 0, sessionToken);
  };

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
    recognition.lang = "en-US";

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
    setAttachments([]);
    setQueuedPrompts([]);
    setErrorBanner(null);
    setInput("");
    try {
      localStorage.removeItem(getActiveSessionStorageKey(authUserIdRef.current));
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
    const target = sessions.find((s) => s.id === id);
    if (!target) return;
    activeSessionIdRef.current = target.id;
    setActiveSessionId(target.id);
    messagesRef.current = target.messages;
    setMessages(target.messages);
    sessionStateRef.current = target.sessionState;
    setSessionState(target.sessionState);
    setAttachments([]);
    setErrorBanner(null);
    try {
      localStorage.setItem(getActiveSessionStorageKey(authUserIdRef.current), target.id);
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

  const executeSend = async (content: string, pendingAttachments: ChatAttachment[]) => {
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
    syncCurrentSession(updatedMessages, currentState);

    setIsLoading(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const timeoutId = setTimeout(
      () => controller.abort(),
      pendingAttachments.length > 0 ? 45000 : 35000
    );

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          sessionId: activeSessionIdRef.current || activeSessionId || "default",
          messages: updatedMessages.map((m) => ({
            role: m.role,
            content: m.content,
            attachments: m.attachments,
          })),
          sessionState: currentState,
          apiKey: apiKey || undefined,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setErrorBanner(data.message || "Something went wrong. Please try again.");
        return;
      }

      const nextState: SessionState = data.sessionState || currentState;
      if (data.sessionState) {
        sessionStateRef.current = data.sessionState;
        setSessionState(data.sessionState);
      }

      const assistantMeta = createMessageMeta("a");
      const assistantMsg: ChatMessage = {
        id: assistantMeta.id,
        role: "assistant",
        content: data.reply,
        timestamp: assistantMeta.timestamp,
        toolUsed: data.toolsUsed,
        showPsychometricWidget: Boolean(data.showPsychometricWidget),
        shortlistedPreview: data.shortlistedPreview,
        actionPlanData: data.actionPlanData,
        careerVisualData: data.careerVisualData,
        reportData: data.reportData,
      };

      const finalMessages = [...updatedMessages, assistantMsg];
      messagesRef.current = finalMessages;
      setMessages(finalMessages);
      syncCurrentSession(finalMessages, nextState);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        setErrorBanner("Request stopped or timed out. Please try again.");
      } else {
        setErrorBanner("Network error while contacting the Career Counsellor Agent.");
      }
    } finally {
      clearTimeout(timeoutId);
      abortControllerRef.current = null;
      setIsLoading(false);
    }
  };

  const stopGenerating = () => {
    abortControllerRef.current?.abort();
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

  const openMcpModal = async () => {
    setActiveModal("mcp");
    setMcpLoading(true);
    try {
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      const data = await res.json();
      if (data?.result?.tools) {
        setMcpTools(data.result.tools);
      }
    } catch {
      // Ignore fetch errors
    } finally {
      setMcpLoading(false);
    }
  };

  const runMcpToolTest = async (toolName: string) => {
    setMcpRunningTool(toolName);
    const sampleArgs: Record<string, Record<string, unknown>> = {
      assess_psychometric_profile: {
        researchAndAnalysis: 5,
        creativeDesign: 4,
        quantComfort: 4,
        technicalSpatialComfort: 5,
      },
      match_courses_and_careers: {
        learnerType: sessionState.profile.learnerType || "UG_STUDENT",
        budgetInrLakhs: sessionState.profile.budgetInrLakhs || 15,
        limit: 2,
      },
      generate_12_month_roadmap: {
        learnerType: sessionState.profile.learnerType || "UG_STUDENT",
      },
      run_career_skill: {
        skillName: "scholarship_and_loan_matcher",
        targetCourseOrRole: "B.Tech",
        budgetInrLakhs: 10,
      },
    };

    const output = await executeMcpToolCall(toolName, sampleArgs[toolName] || {});
    setMcpTestOutput({ tool: toolName, ...output });
    setMcpRunningTool(null);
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
      if (fbResult?.user?.email) {
        await handleAuthSubmit("gmail", {
          email: fbResult.user.email,
          name: fbResult.user.displayName || undefined,
        });
      }
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : "Firebase Google sign-in failed.");
    } finally {
      setAuthLoading(false);
    }
  };

  const switchUserWorkspace = async (userId: string | null) => {
    authUserIdRef.current = userId;
    const sessionsKey = getSessionsStorageKey(userId);
    const activeKey = getActiveSessionStorageKey(userId);
    let nextSessions: SavedSession[] = [];

    try {
      const raw = localStorage.getItem(sessionsKey);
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
          localStorage.setItem(sessionsKey, JSON.stringify(cloudSessions));
        } catch {
          // Ignore quota errors
        }
      }
    }

    setSessions(nextSessions);
    const savedActiveId = localStorage.getItem(activeKey) || "";
    const match = savedActiveId ? nextSessions.find((s) => s.id === savedActiveId) : undefined;

    if (match) {
      activeSessionIdRef.current = match.id;
      setActiveSessionId(match.id);
      messagesRef.current = match.messages;
      setMessages(match.messages);
      sessionStateRef.current = match.sessionState;
      setSessionState(match.sessionState);
    } else {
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
      if (!active || !fbUser?.email) return;
      if (authUserIdRef.current) return;
      try {
        const syncRes = await fetch("/api/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "gmail",
            email: fbUser.email,
            name: fbUser.displayName || undefined,
          }),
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

  const handleAuthSubmit = async (
    mode: "credentials" | "gmail",
    override?: { email?: string; name?: string }
  ) => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "credentials"
            ? { mode: "credentials", email: loginEmail, password: loginPassword }
            : {
                mode: "gmail",
                email: override?.email || loginEmail || "student@gmail.com",
                name: override?.name,
              }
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
  const isSlashInput = input.startsWith("/");
  const slashMatch = isSlashInput ? input.match(/^(\/\S*)([\s\S]*)$/) : null;
  const matchingSlashCommands =
    isSlashInput && !input.includes(" ")
      ? SLASH_COMMANDS.filter((s) => s.cmd.startsWith(input.toLowerCase()))
      : [];

  const notifications = [
    ...(sessionState.report
      ? [
          {
            id: "notif-report",
            title: "Career Counselling Report Ready",
            desc: `Report ${sessionState.report.reportId} is ready to download.`,
          },
        ]
      : []),
    ...(sessionState.psychometricScores?.assessmentCompleted
      ? [
          {
            id: "notif-assess",
            title: `Assessment Completed (${sessionState.psychometricScores.topHollandCode})`,
            desc: "Your strengths profile has been applied to course matching.",
          },
        ]
      : []),
    ...(sessionState.actionPlan && sessionState.actionPlan.length > 0
      ? [
          {
            id: "notif-plan",
            title: "12-Month Action Plan Ready",
            desc: "View or download your visual Q1–Q4 roadmap flowchart.",
          },
        ]
      : []),
    ...(reviewRequested
      ? [
          {
            id: "notif-review",
            title: "Human Counsellor Review Requested",
            desc: "Your session dossier is queued for human checkpoint review.",
          },
        ]
      : []),
    {
      id: "notif-welcome",
      title: "Counsellor Workspace Active",
      desc: "Ask any question, upload a PDF/image, or run an assessment.",
    },
  ];

  const unreadCount = notifications.filter((n) => !readNotifIds.includes(n.id)).length;
  const markAllNotificationsRead = () => {
    setReadNotifIds(notifications.map((n) => n.id));
  };
  const markNotificationRead = (id: string) => {
    setReadNotifIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  return (
    <div className="flex h-screen w-full overflow-hidden bg-black text-zinc-100">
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
        onDownloadReport={() => {
          if (sessionState.report) {
            downloadCounsellingReportPDF(sessionState.report);
          }
        }}
        hasReport={Boolean(sessionState.report)}
        onOpenProfile={() => {
          setProfileTab("details");
          setActiveModal("profile");
        }}
        onOpenMcp={() => void openMcpModal()}
        onOpenPlugins={() => setActiveModal("plugins")}
        onOpenProgress={() => setActiveModal("progress")}
        onOpenHumanSupport={() => {
          setReviewRequested(false);
          setActiveModal("humanSupport");
        }}
      />

      {/* Main Chat Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full bg-black">
        {/* Minimal Top Header */}
        <header className="shrink-0 h-14 px-3 sm:px-5 flex items-center justify-between border-b border-zinc-900 bg-black/90 backdrop-blur-md z-10">
          <div className="flex items-center gap-2">
            {/* Mobile drawer toggle */}
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="md:hidden p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-900 active:scale-95 transition cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Desktop sidebar reopen + quick new chat when collapsed */}
            {!desktopSidebarOpen && (
              <div className="hidden md:flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setDesktopSidebarOpen(true)}
                  className="p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-900 active:scale-95 transition cursor-pointer"
                  title="Open sidebar"
                  aria-label="Open sidebar"
                >
                  <PanelLeftOpen className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleNewChat}
                  className="p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-900 active:scale-95 transition cursor-pointer"
                  title="New chat"
                  aria-label="New chat"
                >
                  <SquarePen className="w-4 h-4" />
                </button>
              </div>
            )}

            <span className="font-semibold text-sm sm:text-base tracking-tight text-white">
              Career Counsellor
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div ref={notificationsRef} className="relative">
              <button
                type="button"
                onClick={() => setNotificationsOpen((prev) => !prev)}
                className="relative p-2 rounded-xl border border-zinc-800 bg-zinc-950 text-zinc-300 hover:text-white hover:bg-zinc-900 active:scale-95 transition cursor-pointer"
                title="Notifications"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-400" />
                )}
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 mt-2 w-72 sm:w-80 rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl p-2 z-30">
                  <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-zinc-900 mb-1.5">
                    <span className="text-xs font-semibold text-white">
                      Notifications {unreadCount > 0 ? `(${unreadCount})` : ""}
                    </span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllNotificationsRead}
                        className="text-[11px] font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer"
                      >
                        Mark all as read
                      </button>
                    )}
                  </div>
                  <div className="space-y-1 max-h-64 overflow-y-auto">
                    {notifications.map((n) => {
                      const isRead = readNotifIds.includes(n.id);
                      return (
                        <div
                          key={n.id}
                          className={`p-2.5 rounded-xl border transition ${
                            isRead
                              ? "bg-black/40 border-zinc-900/60 opacity-65"
                              : "bg-black/90 border-zinc-800"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="text-xs font-medium text-zinc-100">{n.title}</div>
                            {!isRead && (
                              <button
                                type="button"
                                onClick={() => markNotificationRead(n.id)}
                                className="text-[10px] text-emerald-400 hover:underline shrink-0 cursor-pointer"
                              >
                                Mark read
                              </button>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-400 mt-0.5">{n.desc}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Login / User Account Button (right after Notifications) */}
            {authUser ? (
              <div ref={userMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((prev) => !prev)}
                  className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-900 text-xs font-medium text-zinc-100 transition cursor-pointer"
                >
                  <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[11px] font-semibold">
                    {authUser.name.charAt(0).toUpperCase()}
                  </span>
                  <span className="hidden sm:inline max-w-[110px] truncate">{authUser.name}</span>
                </button>

                {userMenuOpen && (
                  <div className="absolute right-0 mt-2 w-56 rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl p-1.5 z-30">
                    <div className="px-3 py-2 border-b border-zinc-900 mb-1">
                      <div className="text-xs font-semibold text-white truncate">
                        {authUser.name}
                      </div>
                      <div className="text-[11px] text-zinc-500 truncate">
                        {authUser.email || `${authUser.provider} session`}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleLogout()}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs text-zinc-300 hover:text-white hover:bg-zinc-900 transition cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign out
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
                className="px-3.5 py-1.5 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold transition cursor-pointer active:scale-95"
              >
                Login
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Chat Stream */}
        <main className="flex-1 overflow-y-auto px-5 sm:px-8 scroll-smooth">
          <div className="max-w-3xl mx-auto py-8">
            {messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center min-h-[64vh] text-center px-2">
                <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white animate-fade-up">
                  Where should we start?
                </h1>
                <p
                  className="mt-2.5 text-sm text-zinc-400 max-w-md leading-relaxed animate-fade-up"
                  style={{ animationDelay: "60ms" }}
                >
                  Share your goals or pick a topic below to begin.
                </p>

                {/* Clean clickable names — small staggered animation, no icons or arrows */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-xl mt-8">
                  {STARTER_PROMPTS.map((item, idx) => (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => sendMessage(item.prompt)}
                      style={{ animationDelay: `${110 + idx * 60}ms` }}
                      className="animate-fade-up px-5 py-3.5 rounded-2xl border border-zinc-800/90 bg-zinc-950 hover:bg-zinc-900 hover:border-zinc-700 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-white/[0.03] active:scale-[0.98] transition-all duration-200 ease-out text-sm font-medium text-zinc-200 hover:text-white cursor-pointer"
                    >
                      {item.title}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-8 pb-8">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`group flex gap-4 ${
                      msg.role === "user" ? "justify-end" : "justify-start"
                    }`}
                  >
                    {msg.role === "assistant" && (
                      <div className="w-8 h-8 rounded-full border border-zinc-800 bg-zinc-950 text-white flex items-center justify-center shrink-0 mt-0.5">
                        <Compass className="w-4 h-4" />
                      </div>
                    )}

                    <div
                      className={
                        msg.role === "user"
                          ? msg.attachments && msg.attachments.length > 0 && !msg.content
                            ? "max-w-[82%] space-y-2"
                            : "max-w-[82%] rounded-3xl bg-zinc-900 border border-zinc-800/80 px-4 py-2.5 text-sm text-zinc-100"
                          : "flex-1 min-w-0 text-[15px] text-zinc-200"
                      }
                    >
                      {msg.role === "user" ? (
                        <div className="space-y-2">
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="flex flex-wrap justify-end gap-2">
                              {msg.attachments.map((att) =>
                                att.kind === "image" && att.data ? (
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
                                onClick={() => handleCopyMessage(msg.id, msg.content)}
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
                          <div className="prose-chat">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>
                              {msg.content}
                            </ReactMarkdown>
                          </div>

                          {msg.showPsychometricWidget && (
                            <PsychometricCard
                              disabled={isLoading}
                              onSubmit={(summaryText) => sendMessage(summaryText)}
                            />
                          )}

                          {msg.actionPlanData && (
                            <RoadmapFlowchart milestones={msg.actionPlanData} />
                          )}

                          {msg.careerVisualData && (
                            <CareerVisualCard data={msg.careerVisualData} />
                          )}

                          {msg.reportData && <ReportPreviewCard report={msg.reportData} />}

                          {/* Interactive Message Actions: Copy + Read Aloud + Simplify + Visual */}
                          <div className="mt-3 pt-2 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopyMessage(msg.id, msg.content)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] text-zinc-500 hover:text-zinc-100 hover:bg-zinc-900 transition cursor-pointer"
                              title="Copy response"
                            >
                              {copiedId === msg.id ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-zinc-200" />
                                  <span className="text-zinc-200">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => speakText(msg.id, msg.content)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] transition cursor-pointer ${
                                speakingId === msg.id
                                  ? "text-white bg-zinc-800"
                                  : "text-zinc-500 hover:text-zinc-100 hover:bg-zinc-900"
                              }`}
                              title={speakingId === msg.id ? "Stop reading" : "Read aloud"}
                            >
                              {speakingId === msg.id ? (
                                <>
                                  <Square className="w-3 h-3 fill-current" />
                                  <span>Stop</span>
                                </>
                              ) : (
                                <>
                                  <Volume2 className="w-3.5 h-3.5" />
                                  <span>Read</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                sendMessage(
                                  "Explain your previous response in very simple, everyday words with a short example."
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] text-zinc-500 hover:text-zinc-100 hover:bg-zinc-900 transition cursor-pointer"
                              title="Explain in simpler terms"
                            >
                              <Sparkles className="w-3 h-3" />
                              <span>Explain simply</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                sendMessage(
                                  "Show this as a visual roadmap or clean comparison table so it is easy to understand."
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] text-zinc-500 hover:text-zinc-100 hover:bg-zinc-900 transition cursor-pointer"
                              title="Show as visual roadmap or table"
                            >
                              <ImageIcon className="w-3 h-3" />
                              <span>Visual view</span>
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                ))}

                {isLoading && (
                  <div className="flex gap-3.5 items-center">
                    <div className="w-7 h-7 rounded-full border border-zinc-800 bg-zinc-900 text-white flex items-center justify-center shrink-0">
                      <Compass className="w-4 h-4 animate-spin" />
                    </div>
                    <div className="flex items-center gap-2 py-2 text-xs text-zinc-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce" />
                      <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce [animation-delay:0.15s]" />
                      <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce [animation-delay:0.3s]" />
                      <span className="ml-1">Thinking...</span>
                      <button
                        type="button"
                        onClick={stopGenerating}
                        className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-zinc-800 bg-zinc-950 hover:bg-zinc-900 text-[11px] text-zinc-300 hover:text-white transition cursor-pointer"
                      >
                        <Square className="w-2.5 h-2.5 fill-current" />
                        Stop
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

        {/* Interactive Multimodal Composer */}
        <footer className="shrink-0 px-4 pb-4 pt-1 bg-black">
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
              accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.md"
              onChange={(e) => void handleFilesSelected(e.target.files)}
              className="hidden"
            />

            {/* Slash Command Picker */}
            {matchingSlashCommands.length > 0 && (
              <div className="mb-2 rounded-2xl border border-zinc-800 bg-zinc-950 p-1.5 shadow-xl">
                {matchingSlashCommands.map((item) => (
                  <button
                    key={item.cmd}
                    type="button"
                    onClick={() => {
                      setInput(`${item.cmd} `);
                      textareaRef.current?.focus();
                    }}
                    className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl hover:bg-zinc-900 transition text-left cursor-pointer"
                  >
                    <span className="font-mono text-xs font-semibold text-emerald-400">
                      {item.cmd}
                    </span>
                    <span className="text-[11px] text-zinc-400 truncate">{item.desc}</span>
                  </button>
                ))}
              </div>
            )}

            <div
              className={`rounded-[26px] border bg-zinc-950 px-3 py-2 shadow-lg transition-all duration-150 ${
                isDragging
                  ? "border-white ring-1 ring-white/40"
                  : "border-zinc-800 focus-within:border-zinc-600 focus-within:ring-1 focus-within:ring-zinc-700"
              }`}
            >
              {/* Queued Prompts Bar */}
              {queuedPrompts.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 px-1 pb-2 mb-1.5 border-b border-zinc-900">
                  <span className="text-[11px] font-medium text-zinc-500 mr-1">
                    Queued ({queuedPrompts.length}):
                  </span>
                  {queuedPrompts.map((q) => (
                    <span
                      key={q.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-300"
                    >
                      <span className="max-w-[180px] truncate">{q.content}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setQueuedPrompts((prev) => prev.filter((item) => item.id !== q.id))
                        }
                        className="p-0.5 rounded text-zinc-500 hover:text-white cursor-pointer"
                        aria-label="Remove queued prompt"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {/* Attached File Chips */}
              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-2 px-1 pb-2 mb-1.5 border-b border-zinc-900">
                  {attachments.map((att) => (
                    <div
                      key={att.id}
                      className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-200"
                    >
                      {att.kind === "image" ? (
                        <ImageIcon className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      )}
                      <span className="max-w-[160px] truncate">{att.name}</span>
                      <span className="text-[10px] uppercase text-zinc-500">{att.kind}</span>
                      <button
                        type="button"
                        onClick={() => removeAttachment(att.id)}
                        className="p-0.5 rounded-md text-zinc-500 hover:text-white hover:bg-zinc-800 cursor-pointer"
                        aria-label={`Remove ${att.name}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-end gap-1.5">
                <div ref={composerMenuRef} className="relative shrink-0">
                  {composerMenuOpen && (
                    <div className="absolute bottom-full left-0 mb-3 w-56 rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl p-1.5 z-20">
                      <button
                        type="button"
                        onClick={() => {
                          setComposerMenuOpen(false);
                          fileInputRef.current?.click();
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-zinc-200 hover:bg-zinc-900 transition cursor-pointer"
                      >
                        <Paperclip className="w-4 h-4 text-zinc-400" />
                        Upload PDF, Image or File
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          sendMessage(
                            "Start with my interactive Interest, Aptitude & Personality psychometric assessment."
                          )
                        }
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-zinc-200 hover:bg-zinc-900 transition cursor-pointer"
                      >
                        <Sparkles className="w-4 h-4 text-zinc-400" />
                        Strengths Check-in
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          sendMessage("Please generate my Career Counselling Report now.")
                        }
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-zinc-200 hover:bg-zinc-900 transition cursor-pointer"
                      >
                        <FileText className="w-4 h-4 text-zinc-400" />
                        Generate Report
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setComposerMenuOpen((prev) => !prev)}
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition-all duration-150 active:scale-95 cursor-pointer ${
                      composerMenuOpen
                        ? "bg-zinc-800 text-white rotate-45"
                        : "text-zinc-400 hover:text-white hover:bg-zinc-900"
                    }`}
                    title="Actions & uploads"
                    aria-label="Actions & uploads"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>

                {/* Direct File Attach Button */}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-900 active:scale-95 transition shrink-0 cursor-pointer"
                  title="Attach PDF, image, or resume"
                  aria-label="Attach PDF, image, or resume"
                >
                  <Paperclip className="w-4 h-4" />
                </button>

                <div className="relative flex-1 flex items-center">
                  {!input && !isListening && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute left-0 text-sm text-zinc-500 select-none truncate max-w-full"
                    >
                      {typedPlaceholder}
                      <span className="inline-block w-[1.5px] h-4 bg-zinc-400 ml-0.5 align-middle animate-pulse" />
                    </span>
                  )}
                  {slashMatch && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 py-1.5 text-sm leading-5 whitespace-pre-wrap break-words overflow-hidden"
                    >
                      <span className="text-emerald-400 font-medium">{slashMatch[1]}</span>
                      <span className="text-white">{slashMatch[2]}</span>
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
                    placeholder={isListening ? "Listening... speak now" : ""}
                    className={`w-full resize-none bg-transparent text-sm leading-5 placeholder:text-zinc-500 focus:outline-none max-h-44 py-1.5 ${
                      slashMatch ? "text-transparent caret-white" : "text-white"
                    }`}
                  />
                </div>

                {/* Voice Input (Mic) */}
                <button
                  type="button"
                  onClick={toggleVoiceInput}
                  className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition active:scale-95 cursor-pointer ${
                    isListening
                      ? "bg-red-600 text-white animate-pulse"
                      : "text-zinc-400 hover:text-white hover:bg-zinc-900"
                  }`}
                  title={isListening ? "Stop voice input" : "Voice input"}
                  aria-label={isListening ? "Stop voice input" : "Voice input"}
                >
                  {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>

                {/* Send Button */}
                <button
                  type="submit"
                  disabled={!canSend}
                  className="w-8 h-8 rounded-full bg-white text-black flex items-center justify-center shrink-0 hover:bg-zinc-200 active:scale-95 transition disabled:opacity-25 cursor-pointer disabled:cursor-not-allowed"
                  aria-label="Send message"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
              </div>
            </div>
            <p className="mt-2 text-center text-[11px] text-zinc-600">
              Career Counsellor can make mistakes. Verify important academic &amp; career details.
            </p>
          </form>
        </footer>
      </div>

      {/* Profile, How It Works, Guardrails, Privacy, MCP, Progress & Human Support Modals */}
      {activeModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-3 sm:p-4"
          onClick={() => setActiveModal(null)}
        >
          <div
            className={`w-full max-h-[88dvh] overflow-y-auto bg-zinc-950 border border-zinc-800 p-4 sm:p-6 shadow-2xl animate-fade-up ${
              activeModal === "login" ? "max-w-sm rounded-3xl" : "max-w-lg rounded-2xl"
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-zinc-900">
              <div className="flex items-center gap-2.5">
                {activeModal === "profile" && <User className="w-4 h-4 text-zinc-300" />}
                {activeModal === "mcp" && <Cpu className="w-4 h-4 text-emerald-400" />}
                {activeModal === "plugins" && <Plug className="w-4 h-4 text-emerald-400" />}
                {activeModal === "progress" && <Sparkles className="w-4 h-4 text-emerald-400" />}
                {activeModal === "humanSupport" && <Headphones className="w-4 h-4 text-zinc-300" />}
                <h2 className="text-sm font-semibold text-white">
                  {activeModal === "profile" && "Profile & Settings"}
                  {activeModal === "mcp" && "MCP Server & Live Tool Runner"}
                  {activeModal === "plugins" && "Installed Plugins"}
                  {activeModal === "progress" && "Your Counselling Journey & Outputs"}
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

            {activeModal === "profile" && (
              <div className="space-y-4 text-xs">
                <div className="flex flex-wrap gap-1.5 pb-2 border-b border-zinc-900">
                  {[
                    { id: "details", label: "Profile" },
                    { id: "howItWorks", label: "How it works" },
                    { id: "guardrails", label: "Guardrails" },
                    { id: "privacy", label: "Privacy Policy" },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() =>
                        setProfileTab(
                          tab.id as "details" | "howItWorks" | "guardrails" | "privacy"
                        )
                      }
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer ${
                        profileTab === tab.id
                          ? "bg-white text-black"
                          : "bg-zinc-900 text-zinc-400 hover:text-white"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {profileTab === "details" && (
                  <div className="space-y-3">
                    {Object.keys(sessionState.profile).length === 0 ? (
                      <p className="text-zinc-400 leading-relaxed">
                        No profile details captured in this session yet. Tell the counsellor your
                        education, interests, budget, or upload a resume/marksheet to build your
                        profile automatically.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {sessionState.profile.name && (
                          <div className="p-3 rounded-xl bg-black border border-zinc-900">
                            <div className="text-zinc-500 text-[11px]">Name</div>
                            <div className="text-zinc-100 font-medium mt-0.5">
                              {sessionState.profile.name}
                            </div>
                          </div>
                        )}
                        {sessionState.profile.learnerType && (
                          <div className="p-3 rounded-xl bg-black border border-zinc-900">
                            <div className="text-zinc-500 text-[11px]">Category</div>
                            <div className="text-zinc-100 font-medium mt-0.5">
                              {sessionState.profile.learnerType.replace(/_/g, " ")}
                            </div>
                          </div>
                        )}
                        {sessionState.profile.currentEducation && (
                          <div className="p-3 rounded-xl bg-black border border-zinc-900">
                            <div className="text-zinc-500 text-[11px]">Education</div>
                            <div className="text-zinc-100 font-medium mt-0.5">
                              {sessionState.profile.currentEducation}
                            </div>
                          </div>
                        )}
                        {sessionState.profile.streamOrRole && (
                          <div className="p-3 rounded-xl bg-black border border-zinc-900">
                            <div className="text-zinc-500 text-[11px]">Stream / Role</div>
                            <div className="text-zinc-100 font-medium mt-0.5">
                              {sessionState.profile.streamOrRole}
                            </div>
                          </div>
                        )}
                        {typeof sessionState.profile.budgetInrLakhs === "number" && (
                          <div className="p-3 rounded-xl bg-black border border-zinc-900">
                            <div className="text-zinc-500 text-[11px]">Budget</div>
                            <div className="text-zinc-100 font-medium mt-0.5">
                              ₹{sessionState.profile.budgetInrLakhs} Lakhs
                            </div>
                          </div>
                        )}
                        {sessionState.psychometricScores?.topHollandCode && (
                          <div className="p-3 rounded-xl bg-black border border-zinc-900">
                            <div className="text-zinc-500 text-[11px]">Holland Code</div>
                            <div className="text-zinc-100 font-medium mt-0.5">
                              {sessionState.psychometricScores.topHollandCode}
                            </div>
                          </div>
                        )}
                        {sessionState.profile.goals && (
                          <div className="sm:col-span-2 p-3 rounded-xl bg-black border border-zinc-900">
                            <div className="text-zinc-500 text-[11px]">Goals</div>
                            <div className="text-zinc-100 font-medium mt-0.5">
                              {sessionState.profile.goals}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {sessions.length > 0 && (
                      <div className="pt-3 border-t border-zinc-900 flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            handleClearAllSessions();
                            setActiveModal(null);
                          }}
                          className="px-3.5 py-2 rounded-xl border border-red-900/60 bg-red-950/30 text-red-400 hover:bg-red-950/60 text-xs font-medium transition cursor-pointer"
                        >
                          Clear all chats
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {profileTab === "howItWorks" && (
                  <ol className="space-y-2.5 text-zinc-300 leading-relaxed">
                    <li className="p-3 rounded-xl bg-black border border-zinc-900">
                      <span className="font-semibold text-white">1. Share your background</span>
                      <p className="text-zinc-400 mt-0.5">
                        Tell us your current education, experience, budget, or upload a
                        resume/marksheet PDF or image.
                      </p>
                    </li>
                    <li className="p-3 rounded-xl bg-black border border-zinc-900">
                      <span className="font-semibold text-white">2. Strengths check-in</span>
                      <p className="text-zinc-400 mt-0.5">
                        Complete the quick interactive interest, aptitude, and work-style rating
                        card.
                      </p>
                    </li>
                    <li className="p-3 rounded-xl bg-black border border-zinc-900">
                      <span className="font-semibold text-white">3. Compare matched options</span>
                      <p className="text-zinc-400 mt-0.5">
                        Review shortlisted UG/PG courses or career paths with fees, eligibility, and
                        expected ROI.
                      </p>
                    </li>
                    <li className="p-3 rounded-xl bg-black border border-zinc-900">
                      <span className="font-semibold text-white">4. 3D Roadmap &amp; PDF</span>
                      <p className="text-zinc-400 mt-0.5">
                        Generate an interactive 12-month roadmap image and download your
                        counselling dossier as a PDF.
                      </p>
                    </li>
                  </ol>
                )}

                {profileTab === "guardrails" && (
                  <div className="space-y-2.5 text-zinc-300 leading-relaxed">
                    <div className="p-3 rounded-xl bg-black border border-zinc-900">
                      <div className="font-semibold text-white">Zero Guesswork</div>
                      <p className="text-zinc-400 mt-1">
                        Recommendations are grounded in your stated inputs, assessment scores, and
                        verified course/career data—never fabricated.
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-black border border-zinc-900">
                      <div className="font-semibold text-white">No Outcome Guarantees</div>
                      <p className="text-zinc-400 mt-1">
                        No promise of college admission, job placement, or exact compensation is
                        implied. Salary and outlook figures reflect historical market ranges.
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-black border border-zinc-900">
                      <div className="font-semibold text-white">Indicative Psychometrics</div>
                      <p className="text-zinc-400 mt-1">
                        Strengths and aptitude ratings are indicative guidance tools, not licensed
                        clinical instruments.
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-black border border-zinc-900">
                      <div className="font-semibold text-white">Human Counsellor Checkpoint</div>
                      <p className="text-zinc-400 mt-1">
                        We recommend reviewing major commitments with a human counsellor before
                        final enrollment.
                      </p>
                    </div>
                  </div>
                )}

                {profileTab === "privacy" && (
                  <div className="space-y-2.5 text-zinc-300 leading-relaxed">
                    <div className="p-3 rounded-xl bg-black border border-zinc-900">
                      <div className="font-semibold text-white">Data Collection &amp; Purpose</div>
                      <p className="text-zinc-400 mt-1">
                        Your messages, profile details, and uploaded documents are used solely to
                        generate your personalised career counselling guidance.
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-black border border-zinc-900">
                      <div className="font-semibold text-white">Storage &amp; Control</div>
                      <p className="text-zinc-400 mt-1">
                        Chat history is stored locally in your browser (and in your configured
                        Supabase workspace if enabled). You can delete or clear chats anytime.
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-black border border-zinc-900">
                      <div className="font-semibold text-white">Third-Party Processing</div>
                      <p className="text-zinc-400 mt-1">
                        Messages and attachments are sent securely to Google Gemini solely to
                        generate responses during your active session.
                      </p>
                    </div>
                    <div className="pt-2 border-t border-zinc-900 text-[11px] text-zinc-500 text-center">
                      © 2026 Career Counsellor. All rights reserved.
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeModal === "progress" && (
              <JourneyPanel
                sessionState={sessionState}
                satisfactionScore={satisfactionScore}
                onRateSatisfaction={setSatisfactionScore}
                onTriggerStep={(prompt) => {
                  setActiveModal(null);
                  void sendMessage(prompt);
                }}
              />
            )}

            {activeModal === "humanSupport" && (
              <div className="space-y-3 text-xs text-zinc-300 leading-relaxed">
                {reviewRequested ? (
                  <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
                    <div className="font-semibold text-white">Review Request Submitted</div>
                    <p className="mt-1 text-zinc-300">
                      Your current counselling session, psychometric profile, and shortlisted
                      options have been marked for a human counsellor checkpoint review.
                    </p>
                  </div>
                ) : (
                  <>
                    <p className="text-zinc-400">
                      Request a certified human career counsellor to review your AI-generated
                      shortlist, psychometric profile, and 12-month action plan before making a
                      final enrollment or career commitment.
                    </p>
                    <button
                      type="button"
                      onClick={() => setReviewRequested(true)}
                      className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition cursor-pointer"
                    >
                      Confirm &amp; Request Review
                    </button>
                  </>
                )}
              </div>
            )}

            {activeModal === "mcp" && (
              <div className="space-y-3 text-xs text-zinc-300 leading-relaxed">
                <div className="flex items-center justify-between p-3 rounded-xl bg-black border border-zinc-900">
                  <div>
                    <div className="font-semibold text-white">Endpoint: /api/mcp</div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      Model Context Protocol (JSON-RPC 2.0)
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[11px] font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    Connected
                  </span>
                </div>

                {mcpLoading ? (
                  <p className="text-zinc-400 py-2">Querying live MCP tools...</p>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {mcpTools.map((tool) => (
                      <div
                        key={tool.name}
                        className="flex items-start justify-between gap-3 p-3 rounded-xl bg-black border border-zinc-900"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] font-semibold text-emerald-400">
                            {tool.name}
                          </div>
                          <p className="text-zinc-400 mt-1">{tool.description}</p>
                        </div>
                        <button
                          type="button"
                          disabled={mcpRunningTool === tool.name}
                          onClick={() => void runMcpToolTest(tool.name)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-medium text-white shrink-0 transition cursor-pointer disabled:opacity-50"
                        >
                          <Play className="w-3 h-3 text-emerald-400" />
                          {mcpRunningTool === tool.name ? "Running..." : "Run"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {mcpTestOutput && (
                  <div className="p-3 rounded-xl bg-black border border-emerald-500/30">
                    <div className="flex items-center justify-between text-[11px] mb-1.5">
                      <span className="font-mono text-emerald-400">
                        Result: {mcpTestOutput.tool}
                      </span>
                      <span className="text-zinc-500">{mcpTestOutput.latencyMs}ms</span>
                    </div>
                    <pre className="text-[11px] font-mono text-zinc-300 max-h-32 overflow-y-auto whitespace-pre-wrap">
                      {mcpTestOutput.result}
                    </pre>
                  </div>
                )}
              </div>
            )}

            {activeModal === "plugins" && (
              <div className="space-y-2.5 text-xs text-zinc-300 leading-relaxed">
                {[
                  {
                    key: "webSearch",
                    name: "Google Search Grounding",
                    version: "v1.2",
                    tag: "Live Evidence",
                    desc: "Queries live college rankings, NIRF data, cutoffs, and cited sources.",
                  },
                  {
                    key: "docAnalyzer",
                    name: "Multimodal Document Analyzer",
                    version: "v2.0",
                    tag: "PDF & Image",
                    desc: "Parses uploaded resume PDFs, marksheets, and transcripts automatically.",
                  },
                  {
                    key: "careerSkills",
                    name: "Career Skills Engine",
                    version: "v1.4",
                    tag: "Slash Tools",
                    desc: "Powers /skillgap, /scholarships, and /exams tool invocations.",
                  },
                  {
                    key: "roadmapVisualizer",
                    name: "Visual Roadmap Builder",
                    version: "v1.0",
                    tag: "PNG Export",
                    desc: "Renders interactive Q1–Q4 roadmaps and exports PNG infographics.",
                  },
                ].map((plugin) => {
                  const active = enabledPlugins[plugin.key] ?? true;
                  return (
                    <div
                      key={plugin.key}
                      className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-black border border-zinc-900"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-white">{plugin.name}</span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-zinc-900 text-zinc-400">
                            {plugin.version}
                          </span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-500/10 text-emerald-400">
                            {plugin.tag}
                          </span>
                        </div>
                        <p className="text-zinc-400 mt-1">{plugin.desc}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setEnabledPlugins((prev) => ({ ...prev, [plugin.key]: !active }))
                        }
                        className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                          active ? "bg-emerald-600" : "bg-zinc-800"
                        }`}
                        aria-label={`Toggle ${plugin.name}`}
                      >
                        <div
                          className={`w-5 h-5 rounded-full bg-white transition-transform ${
                            active ? "translate-x-5" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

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
                    placeholder="Password"
                    className="w-full rounded-full border border-zinc-700 bg-black px-4 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-zinc-500"
                  />
                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full py-2.5 rounded-full bg-white text-black text-sm font-semibold hover:bg-zinc-200 transition cursor-pointer disabled:opacity-50"
                  >
                    {authLoading ? "Signing in..." : "Continue"}
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Cookie Consent Banner */}
      {!cookieConsentAccepted && (
        <div className="fixed bottom-4 right-4 z-40 max-w-sm rounded-2xl border border-zinc-800 bg-zinc-950 p-3.5 shadow-2xl flex items-center justify-between gap-3">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4">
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
    </div>
  );
}
