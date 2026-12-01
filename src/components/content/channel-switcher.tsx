"use client";

import { BotIcon, FeatherIcon, type LucideIcon, MonitorPlayIcon } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";

import {
  CONTENT_PROJECTS,
  type ContentProject,
  type ContentProjectConfig,
  PROJECTS,
  SOCIAL_CHANNEL_COOKIE,
} from "@/lib/content";
import { cn } from "@/lib/utils";

const ICONS: Partial<Record<ContentProject, LucideIcon>> = {
  robotti: BotIcon,
  scrittore: FeatherIcon,
};

/** Icon of a channel; channels without one of their own are YouTube channels. */
export function channelIcon(project: ContentProject): LucideIcon {
  return ICONS[project] ?? MonitorPlayIcon;
}

/**
 * Picks the social channel shown, keeping the tab (Calendario or Da fare),
 * and remembers it so that `/social` opens it next time.
 */
export function ChannelSwitcher({
  project,
  current,
}: {
  project: ContentProjectConfig;
  current: "calendar" | "todo";
}) {
  useEffect(() => {
    document.cookie = `${SOCIAL_CHANNEL_COOKIE}=${project.value}; path=/; max-age=31536000; samesite=lax`;
  }, [project.value]);

  return (
    <nav aria-label="Canali social" className="-mx-1 flex flex-wrap gap-1">
      {CONTENT_PROJECTS.map((value) => {
        const channel = PROJECTS[value];
        const Icon = channelIcon(value);
        const active = value === project.value;
        return (
          <Link
            key={value}
            href={current === "todo" ? `${channel.path}/da-fare` : channel.path}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium ring-1 transition-colors",
              active
                ? "bg-primary text-primary-foreground ring-primary"
                : "text-muted-foreground ring-border hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-4" />
            {channel.label}
          </Link>
        );
      })}
    </nav>
  );
}
