"use client";

import React, { useState } from "react";
import {
  BarChart3,
  FlaskConical,
  Headphones,
  MessageSquare,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  SquarePen,
  Settings2,
  Zap,
  Sparkles,
  Trash2,
  User,
  X,
} from "lucide-react";
import { ChatMessage, SessionState } from "@/lib/types";
import { BrandLogo } from "@/components/brand/BrandLogo";

export interface SavedSession {
  id: string;
  title: string;
  updatedAt: string;
  pinned?: boolean;
  messages: ChatMessage[];
  sessionState: SessionState;
}

interface SidebarProps {
  desktopOpen: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onToggleDesktop: () => void;
  sessions: SavedSession[];
  activeSessionId: string;
  onSelectSession: (id: string) => void;
  onPinSession: (id: string, e: React.MouseEvent) => void;
  onRenameSession: (id: string, newTitle: string) => void;
  onDeleteSession: (id: string, e: React.MouseEvent) => void;
  onNewChat: () => void;
  onQuickPrompt: (prompt: string) => void;
  onOpenProfile: () => void;
  onOpenLab: () => void;
  onOpenFollowUps: () => void;
  followUpCount?: number;
  onOpenPlugins: () => void;
  onOpenProgress: () => void;
  onOpenHumanSupport: () => void;
}

export default function Sidebar({
  desktopOpen,
  mobileOpen,
  onCloseMobile,
  onToggleDesktop,
  sessions,
  activeSessionId,
  onSelectSession,
  onPinSession,
  onRenameSession,
  onDeleteSession,
  onNewChat,
  onQuickPrompt,
  onOpenProfile,
  onOpenLab,
  onOpenFollowUps,
  followUpCount = 0,
  onOpenProgress,
  onOpenHumanSupport,
  onOpenPlugins,
}: SidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");

  const pinnedSessions = sessions.filter((s) => s.pinned);
  const recentSessions = sessions.filter((s) => !s.pinned);

  const commitRename = (id: string) => {
    const trimmed = editingTitle.trim();
    if (trimmed) {
      onRenameSession(id, trimmed);
    }
    setEditingId(null);
  };

  const renderSessionRow = (session: SavedSession) => {
    const isActive = session.id === activeSessionId;
    const isEditing = editingId === session.id;
    return (
      <div
        key={session.id}
        onClick={() => {
          if (isEditing) return;
          onSelectSession(session.id);
          onCloseMobile();
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (isEditing) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelectSession(session.id);
            onCloseMobile();
          }
        }}
        className={`group flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl text-[13px] transition-all duration-150 cursor-pointer ${
          isActive
            ? "bg-zinc-800/80 text-white"
            : "text-zinc-300 hover:text-zinc-100 hover:bg-zinc-900"
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <MessageSquare className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          {isEditing ? (
            <input
              type="text"
              autoFocus
              value={editingTitle}
              onChange={(e) => setEditingTitle(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onBlur={() => commitRename(session.id)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitRename(session.id);
                } else if (e.key === "Escape") {
                  setEditingId(null);
                }
              }}
              className="w-full bg-black border border-zinc-700 rounded-md px-1.5 py-0.5 text-xs text-white focus:outline-none focus:border-zinc-500"
            />
          ) : (
            <span className="truncate">{session.title}</span>
          )}
        </div>

        {!isEditing && (
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setEditingId(session.id);
                setEditingTitle(session.title);
              }}
              className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-zinc-500 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
              title="Rename chat"
              aria-label="Rename chat"
            >
              <Pencil className="w-3 h-3" />
            </button>

            <button
              type="button"
              onClick={(e) => onPinSession(session.id, e)}
              className={`p-1 rounded-md transition cursor-pointer ${
                session.pinned
                  ? "text-amber-400 hover:bg-zinc-800 opacity-100"
                  : "text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 opacity-0 group-hover:opacity-100"
              }`}
              title={session.pinned ? "Unpin chat" : "Pin chat"}
              aria-label={session.pinned ? "Unpin chat" : "Pin chat"}
            >
              {session.pinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
            </button>

            <button
              type="button"
              onClick={(e) => onDeleteSession(session.id, e)}
              className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-zinc-500 hover:text-red-400 hover:bg-zinc-800 transition cursor-pointer"
              title="Delete chat"
              aria-label="Delete chat"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/75 backdrop-blur-xs md:hidden transition-opacity"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed md:static inset-y-0 left-0 z-40 flex flex-col bg-zinc-950 border-r border-zinc-800/70 transition-all duration-200 ease-out shrink-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"
        } ${
          desktopOpen
            ? "w-[250px]"
            : "w-[250px] md:w-0 md:overflow-hidden md:border-r-0"
        }`}
      >
        <div className="flex flex-col h-full w-[250px]">
          {/* Sidebar Header */}
          <div className="h-14 px-3 flex items-center justify-between shrink-0">
            <div className="px-1.5 py-1.5">
              <BrandLogo />
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onToggleDesktop}
                className="hidden md:flex p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900 transition cursor-pointer"
                title="Close sidebar"
                aria-label="Close sidebar"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onCloseMobile}
                className="md:hidden p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900 transition cursor-pointer"
                aria-label="Close menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* New Chat */}
          <div className="px-2.5 pb-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onNewChat();
                onCloseMobile();
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium text-zinc-100 hover:bg-zinc-900 transition cursor-pointer"
            >
              <SquarePen className="w-[18px] h-[18px] shrink-0" />
              New chat
            </button>
          </div>

          {/* Scrollable Navigation + History */}
          <div className="flex-1 overflow-y-auto px-2.5 space-y-4 pb-3">
            {/* Primary navigation */}
            <nav className="space-y-0.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  onQuickPrompt("/assess");
                  onCloseMobile();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-zinc-300 hover:text-zinc-100 hover:bg-zinc-900 transition text-left cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-zinc-400 shrink-0" />
                <span>Take the assessment</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenProgress();
                  onCloseMobile();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-zinc-300 hover:text-zinc-100 hover:bg-zinc-900 transition text-left cursor-pointer"
              >
                <BarChart3 className="w-4 h-4 text-zinc-400 shrink-0" />
                <span>Journey</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenLab();
                  onCloseMobile();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-zinc-300 hover:text-zinc-100 hover:bg-zinc-900 transition text-left cursor-pointer"
              >
                <FlaskConical className="w-4 h-4 text-zinc-400 shrink-0" />
                <span>Scenario Lab</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenFollowUps();
                  onCloseMobile();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-zinc-300 hover:text-zinc-100 hover:bg-zinc-900 transition text-left cursor-pointer"
              >
                <Zap className="w-4 h-4 text-zinc-400 shrink-0" />
                <span className="flex-1">Follow-ups</span>
                {followUpCount > 0 && <span className="text-[11px] tabular-nums text-zinc-500">{followUpCount} on</span>}
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenPlugins();
                  onCloseMobile();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm text-zinc-300 hover:text-zinc-100 hover:bg-zinc-900 transition text-left cursor-pointer"
              >
                <Settings2 className="w-4 h-4 text-zinc-400 shrink-0" />
                <span>Settings</span>
              </button>
            </nav>

            {/* Pinned Chats */}
            {pinnedSessions.length > 0 && (
              <div>
                <div className="px-2.5 mb-1 text-[11px] font-medium text-zinc-500">
                  Pinned
                </div>
                <div className="space-y-0.5">{pinnedSessions.map(renderSessionRow)}</div>
              </div>
            )}

            {/* Recent Chats */}
            <div>
              <div className="px-2.5 mb-1 text-[11px] font-medium text-zinc-500">
                Recent
              </div>
              {recentSessions.length === 0 && pinnedSessions.length === 0 ? (
                <p className="px-2.5 py-1 text-xs text-zinc-600">No chats yet</p>
              ) : (
                <div className="space-y-0.5">{recentSessions.map(renderSessionRow)}</div>
              )}
            </div>
          </div>

          {/* Bottom: Profile + Small Human Support underneath */}
          <div className="p-2.5 border-t border-zinc-900 shrink-0 space-y-0.5">
            <button
              type="button"
              onClick={() => {
                onOpenProfile();
                onCloseMobile();
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-zinc-200 hover:text-white hover:bg-zinc-900 transition cursor-pointer"
            >
              <User className="w-4 h-4 text-zinc-400 shrink-0" />
              <span>Profile</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenHumanSupport();
                onCloseMobile();
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 rounded-xl text-[11px] text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900/70 transition cursor-pointer"
            >
              <Headphones className="w-3 h-3 shrink-0" />
              <span>Counsellor review</span>
            </button>

            <div className="pt-1.5 px-3 text-[10px] text-zinc-600">
              © 2026 Career Counsellor · WAECS (WAE Consultancy Services)
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
