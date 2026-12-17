import { EmbedBuilder, type Client } from "discord.js";
import { ANILIST } from "../config";
import { fetchAnimeListActivities, resolveUserId } from "./anilistClient";
import { logErrorToDiscord } from "../utils/errorLogger";
import type { AniListListActivity } from "./types";


export type ActivityKind = "episode" | "completed" | "planning" | "dropped" | "paused" | "rewatching";

export interface ActivityKindConfig {
  color: number;
  describe(activity: AniListListActivity): string;
}

const STATUS_KIND_MATCHERS: Array<[ActivityKind, RegExp]> = [
  ["planning", /plans to watch/i],
  ["rewatching", /rewatch/i],
  ["completed", /completed/i],
  ["dropped", /dropped/i],
  ["paused", /paused/i],
  ["episode", /episode/i],
];

const STATUS_KIND_CONFIG: Record<ActivityKind, ActivityKindConfig> = {
  episode: {
    color: 0x02a9ff,
    describe: (activity) => `Watched ${formatEpisodeProgress(activity.progress, activity.media?.episodes ?? null)}`,
  },
  completed: {
    color: 0x4caf50,
    describe: (activity) => (activity.media?.episodes ? `Completed ${activity.media.episodes} eps` : "Completed"),
  },
  planning: {
    color: 0x9c59d1,
    describe: () => "Plan to Watch",
  },
  dropped: {
    color: 0xe74c3c,
    describe: () => "Dropped",
  },
  paused: {
    color: 0xf1c40f,
    describe: () => "Paused",
  },
  rewatching: {
    color: 0x02a9ff,
    describe: () => "Rewatching",
  },
};

export interface AniListWatcherOptions {
  username: string;
  channelId: string;
  intervalMs: number;
}

function classifyStatus(status: string): ActivityKind | null {
  const match = STATUS_KIND_MATCHERS.find(([, pattern]) => pattern.test(status));
  return match ? match[0] : null;
}

function formatEpisodeProgress(progress: string | null, totalEpisodes: number | null): string {
  const totalSuffix = totalEpisodes ? ` / ${totalEpisodes}` : "";
  const rangeMatch = progress?.match(/(\d+)\s*-\s*(\d+)/);
  if (rangeMatch) {
    return `episodes ${rangeMatch[1]} - ${rangeMatch[2]}${totalSuffix}`;
  }

  const singleMatch = progress?.match(/(\d+)\s*$/);
  const episode = singleMatch?.[1] ?? "?";
  return `episode ${episode}${totalSuffix}`;
}

function resolveMediaTitle(activity: AniListListActivity): string {
  const title = activity.media?.title;
  return title?.userPreferred ?? title?.romaji ?? title?.english ?? "Unknown anime";
}

function buildActivityEmbed(activity: AniListListActivity, username: string, kind: ActivityKind): EmbedBuilder {
  const media = activity.media;
  const config = STATUS_KIND_CONFIG[kind];

  return new EmbedBuilder()
    .setColor(config.color)
    .setAuthor({ name: username, iconURL: ANILIST.AVATAR_URL, url: `https://anilist.co/user/${encodeURIComponent(username)}` })
    .setTitle(resolveMediaTitle(activity))
    .setURL(media?.siteUrl ?? "https://anilist.co")
    .setThumbnail(media?.coverImage.extraLarge ?? null)
    .setImage(media?.bannerImage ?? null)
    .addFields(
      { name: "Status", value: config.describe(activity), inline: true },
      { name: "Date", value: `<t:${activity.createdAt}:R>`, inline: true },
    );
}

interface WatcherState {
  userId: number | null;
  lastSeenId: number | null;
}

async function checkForNewActivities(client: Client, options: AniListWatcherOptions, state: WatcherState): Promise<void> {
  if (state.userId === null) {
    state.userId = await resolveUserId(options.username);
    console.log(`[anilist] Resolved user "${options.username}" to id ${state.userId}`);
  }

  const activities = await fetchAnimeListActivities(state.userId, 25);
  const sortedAscending = [...activities].sort((a, b) => a.id - b.id);
  const newestActivity = sortedAscending.at(-1);
  if (!newestActivity) return;

  if (state.lastSeenId === null) {
    state.lastSeenId = newestActivity.id;
    return;
  }

  const seenId = state.lastSeenId;
  const newActivities = sortedAscending.filter((activity) => activity.id > seenId);
  if (newActivities.length === 0) return;

  const channel = await client.channels.fetch(options.channelId).catch(() => null);
  if (!channel || !channel.isSendable()) return;

  for (const activity of newActivities) {
    const kind = classifyStatus(activity.status);
    if (kind && activity.media) {
      await channel.send({ embeds: [buildActivityEmbed(activity, options.username, kind)] });
    }
  }

  state.lastSeenId = newestActivity.id;
}

export function startAniListWatcher(client: Client, options: AniListWatcherOptions): void {
  if (!options.channelId) {
    console.warn("[anilist] No channel ID configured, watcher will not start.");
    return;
  }

  const state: WatcherState = { userId: null, lastSeenId: null };
  let isPolling = false;

  async function poll(): Promise<void> {
    if (isPolling) return;
    isPolling = true;

    try {
      await checkForNewActivities(client, options, state);
    } catch (err) {
      await logErrorToDiscord("anilist watcher", err);
    } finally {
      isPolling = false;
    }
  }

  void poll();
  setInterval(poll, options.intervalMs);
}
