import React from 'react';
import {
  FileText,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Send,
  Settings,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import type { NavSection } from '../types';
import { getInitials } from '../lib/format';

interface SidebarProps {
  activeSection: NavSection;
  onSelect: (section: NavSection) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  unreadTotal: number;
  businessName?: string;
  userEmail?: string;
  onSignOut?: () => void;
}

const NAV_GROUPS: Array<{
  title: string;
  items: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }>;
}> = [
  {
    title: 'Workspace',
    items: [
      { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
      { id: 'inbox', label: 'Inbox', icon: MessageSquare },
      { id: 'sender', label: 'Campaigns', icon: Send },
      { id: 'templates', label: 'Templates', icon: FileText },
      { id: 'contacts', label: 'Contacts', icon: Users },
    ],
  },
  {
    title: 'Manage',
    items: [
      { id: 'accounts', label: 'Channels', icon: Smartphone },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

export function Sidebar({
  activeSection,
  onSelect,
  mobileOpen,
  onCloseMobile,
  unreadTotal,
  businessName,
  userEmail,
  onSignOut,
}: SidebarProps) {
  const workspaceName = businessName?.trim() || 'WhatsApp CRM';
  const displayUser = businessName?.trim() || userEmail?.split('@')[0] || 'Account';

  const handleSelect = (section: NavSection) => {
    onSelect(section);
    onCloseMobile();
  };

  const navContent = (
    <div className="flex flex-col h-full bg-white border-r border-[#E2E8F0]">
      {/* Brand + Workspace Header */}
      <div className="flex items-center justify-between h-15 px-4 border-b border-[#E2E8F0] shrink-0">
        <button
          type="button"
          onClick={() => handleSelect('dashboard')}
          className="flex items-center gap-2.5 cursor-pointer text-left min-w-0"
        >
          <span className="w-8 h-8 rounded-lg bg-[#059669] flex items-center justify-center shrink-0">
            <MessageSquare className="w-4 h-4 text-white" />
          </span>
          <div className="min-w-0">
            <span className="block text-[14px] font-semibold tracking-tight text-[#0F172A] truncate">
              {workspaceName}
            </span>
          </div>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-lg text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Grouped Navigation */}
      <nav
        className="flex-1 px-3 py-4 space-y-5 overflow-y-auto crm-scroll"
        aria-label="Main navigation"
      >
        {NAV_GROUPS.map((group) => (
          <div key={group.title} className="space-y-0.5">
            <div className="px-2.5 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
              {group.title}
            </div>
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelect(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-[13.5px] font-medium transition-colors cursor-pointer whitespace-nowrap min-h-[38px] ${
                    isActive
                      ? 'bg-[#ECFDF5] text-[#059669]'
                      : 'text-[#64748B] hover:bg-slate-100/80 hover:text-[#0F172A]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-[17px] h-[17px] shrink-0 ${
                        isActive ? 'text-[#059669]' : 'text-[#64748B]'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.id === 'inbox' && unreadTotal > 0 && (
                    <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#059669] text-white text-[11px] font-semibold flex items-center justify-center tabular-nums shrink-0">
                      {unreadTotal > 99 ? '99+' : unreadTotal}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Bottom Profile Card */}
      <div className="p-3 border-t border-[#E2E8F0] shrink-0">
        <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-slate-200/80 text-[#0F172A] text-xs font-semibold flex items-center justify-center shrink-0">
              {getInitials(displayUser)}
            </span>
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-[#0F172A] truncate">
                {displayUser}
              </div>
              {userEmail && (
                <div className="text-[11px] text-[#64748B] truncate">{userEmail}</div>
              )}
            </div>
          </div>
          {onSignOut && (
            <button
              type="button"
              onClick={() => {
                onCloseMobile();
                onSignOut();
              }}
              title="Sign out"
              aria-label="Sign out"
              className="p-1.5 rounded-md text-[#64748B] hover:bg-white hover:text-red-600 transition-colors cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[240px] shrink-0 h-full">{navContent}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-[260px] max-w-[82vw] h-full shadow-xl z-10">
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
}
